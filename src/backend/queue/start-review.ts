import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { ExecutionAlreadyExists, SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { parseUploadedKeys, reportIdFromKey, reportKey, requireEnv } from "../../libs";
import { ReportStatus } from "../../types";

// Read at startup, so a badly configured function fails before it takes a message.
const TABLE_NAME = requireEnv("TABLE_NAME");
const WORKFLOW_ARN = requireEnv("WORKFLOW_ARN");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());
const workflows = new SFNClient();

/**
 * Moves the report to `UPLOADED`. Safe to repeat, because SQS can deliver a message twice.
 *
 * @param {string} reportId - The report's id.
 * @throws {Error} If the report does not exist, or DynamoDB fails.
 */
const markUploaded = async (reportId: string): Promise<void> => {
  try {
    await client.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: reportKey(reportId),
        UpdateExpression: "SET #status = :uploaded",
        ConditionExpression: "#status = :awaitingUpload",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":uploaded": ReportStatus.Uploaded,
          ":awaitingUpload": ReportStatus.AwaitingUpload,
        },
        ReturnValuesOnConditionCheckFailure: "ALL_OLD",
      }),
    );
  } catch (err) {
    // The report exists but moved on: a repeated message, which must not set it back. The review
    // may still have to start, if an earlier attempt failed right after this update.
    if (err instanceof ConditionalCheckFailedException && err.Item) return;

    throw err;
  }
};

/**
 * Starts the review of a report, at most once.
 *
 * @param {string} reportId - The report's id, which also names the execution.
 * @throws {Error} If the report does not exist, or an AWS call fails.
 */
const startReview = async (reportId: string): Promise<void> => {
  await markUploaded(reportId);

  try {
    await workflows.send(
      // The name makes this safe to repeat: a report has at most one execution.
      new StartExecutionCommand({
        stateMachineArn: WORKFLOW_ARN,
        name: reportId,
        input: JSON.stringify({ reportId }),
      }),
    );
  } catch (err) {
    if (!(err instanceof ExecutionAlreadyExists)) throw err;
  }
};

/**
 * Handles one message, and returns it as a failure if it has to be delivered again.
 *
 * @param {SQSRecord} record - The queue message, with an S3 event as its body.
 * @returns {Promise<readonly SQSBatchItemFailure[]>} The message's id if it failed, or else an
 *   empty list.
 */
const processMessage = async ({ body, messageId }: SQSRecord): Promise<readonly SQSBatchItemFailure[]> => {
  try {
    await Promise.all(parseUploadedKeys(body).map((key) => startReview(reportIdFromKey(key))));

    return [];
  } catch (err) {
    // Reported instead of thrown, so only this message is retried and not the whole batch.
    console.error("upload message failed", { messageId, err });

    return [{ itemIdentifier: messageId }];
  }
};

/**
 * Starts a review for every CSV that S3 announces through the queue.
 *
 * @param {Pick<SQSEvent, "Records">} event - The batch of queue messages.
 * @returns {Promise<SQSBatchResponse>} The messages that SQS has to deliver again.
 */
export const handler = async (event: Pick<SQSEvent, "Records">): Promise<SQSBatchResponse> => {
  const failures = await Promise.all(event.Records.map(processMessage));

  return { batchItemFailures: failures.flat() };
};

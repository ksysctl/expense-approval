import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { ExecutionAlreadyExists, SFNClient, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import {
  LocalHandler,
  parseUploadedKeys,
  reportIdFromKey,
  reportKey,
  requireEnv,
  type LogFields,
  type Logger,
} from "../../libs";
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
 * @param {Logger} logger - A logger that knows the report.
 * @throws {Error} If the report does not exist, or an AWS call fails.
 */
const startReview = async (reportId: string, logger: Logger): Promise<void> => {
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
    logger.info("review started");
  } catch (err) {
    if (!(err instanceof ExecutionAlreadyExists)) throw err;

    logger.info("review already started");
  }
};

/**
 * Starts a review, and logs the failure here, where the report is known.
 *
 * @param {string} reportId - The report's id.
 * @param {Logger} logger - A logger that knows the report.
 * @returns {Promise<boolean>} Whether the review runs. If not, the message must be delivered again.
 */
const tryStartReview = async (reportId: string, logger: Logger): Promise<boolean> => {
  try {
    await startReview(reportId, logger);

    return true;
  } catch (err) {
    logger.error("review did not start", err);

    return false;
  }
};

/**
 * Handles one message, and returns it as a failure if it has to be delivered again. It does not
 * throw, so only this message is retried and not the whole batch.
 *
 * @param {SQSRecord} record - The queue message, with an S3 event as its body.
 * @param {Logger} logger - A logger that knows the message.
 * @returns {Promise<readonly SQSBatchItemFailure[]>} The message's id if it failed, or else an
 *   empty list.
 */
const processMessage = async (
  { body, messageId }: SQSRecord,
  logger: Logger,
): Promise<readonly SQSBatchItemFailure[]> => {
  try {
    const reportIds = parseUploadedKeys(body).map(reportIdFromKey);
    const started = await Promise.all(
      reportIds.map((reportId) => tryStartReview(reportId, logger.with({ reportId }))),
    );

    return started.every(Boolean) ? [] : [{ itemIdentifier: messageId }];
  } catch (err) {
    logger.error("upload message cannot be read", err);

    return [{ itemIdentifier: messageId }];
  }
};

type StartReviewEvent = Pick<SQSEvent, "Records">;

/** Starts a review for every CSV that S3 announces through the queue. */
class StartReview extends LocalHandler<StartReviewEvent, SQSBatchResponse> {
  /**
   * None: a batch has several messages, so each gets a logger of its own.
   *
   * @returns {LogFields} No identifiers.
   */
  protected readonly readIds = (): LogFields => ({});

  /**
   * Handles the batch.
   *
   * @param {StartReviewEvent} event - The batch of queue messages.
   * @param {Logger} logger - The logger of this invocation.
   * @returns {Promise<SQSBatchResponse>} The messages that SQS has to deliver again.
   */
  protected async run({ Records }: StartReviewEvent, logger: Logger): Promise<SQSBatchResponse> {
    const failures = await Promise.all(
      Records.map((record) =>
        processMessage(
          record,
          logger.with({
            messageId: record.messageId,
            attempt: Number(record.attributes.ApproximateReceiveCount),
          }),
        ),
      ),
    );

    return { batchItemFailures: failures.flat() };
  }
}

export const handler = new StartReview().handle;

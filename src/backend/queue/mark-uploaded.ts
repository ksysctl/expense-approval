import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import type { SQSBatchItemFailure, SQSBatchResponse, SQSEvent, SQSRecord } from "aws-lambda";
import { parseUploadedKeys, reportIdFromKey, reportKey, requireEnv } from "../../libs";
import { ReportStatus } from "../../types";

// Read at startup, so a badly configured function fails before it takes a message.
const TABLE_NAME = requireEnv("TABLE_NAME");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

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
    // The report exists but moved on: a repeated message, which must not set it back.
    if (err instanceof ConditionalCheckFailedException && err.Item) return;
    throw err;
  }
};

const processMessage = async ({ body, messageId }: SQSRecord): Promise<readonly SQSBatchItemFailure[]> => {
  try {
    await Promise.all(parseUploadedKeys(body).map((key) => markUploaded(reportIdFromKey(key))));
    return [];
  } catch (err) {
    // Reported instead of thrown, so only this message is retried and not the whole batch.
    console.error("upload message failed", { messageId, err });
    return [{ itemIdentifier: messageId }];
  }
};

export const handler = async (event: Pick<SQSEvent, "Records">): Promise<SQSBatchResponse> => {
  const failures = await Promise.all(event.Records.map(processMessage));
  return { batchItemFailures: failures.flat() };
};

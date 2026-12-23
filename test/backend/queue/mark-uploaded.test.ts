import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { SQSRecord } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/queue/mark-uploaded";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  process.env.TABLE_NAME = "reports";
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const message = (messageId: string, body: string): SQSRecord => ({
  messageId,
  body,
  receiptHandle: "",
  attributes: {
    ApproximateReceiveCount: "1",
    SentTimestamp: "0",
    SenderId: "",
    ApproximateFirstReceiveTimestamp: "0",
  },
  messageAttributes: {},
  md5OfBody: "",
  eventSource: "aws:sqs",
  eventSourceARN: "",
  awsRegion: "us-east-1",
});

const upload = (reportId: string): SQSRecord =>
  message(reportId, JSON.stringify({ Records: [{ s3: { object: { key: `${reportId}.csv` } } }] }));

const conditionFailed = (Item?: ConditionalCheckFailedException["Item"]): ConditionalCheckFailedException =>
  new ConditionalCheckFailedException({ message: "condition failed", $metadata: {}, Item });

describe("mark-uploaded handler", () => {
  beforeEach(() => {
    send.mockImplementation(async () => ({}));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    send.mockReset();
  });

  test("marks the report, only if it still waits for its CSV", async () => {
    expect(await handler({ Records: [upload("42")] })).toEqual({ batchItemFailures: [] });

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      TableName: "reports",
      Key: { pk: "REPORT#42", sk: "META" },
      ConditionExpression: "#status = :awaitingUpload",
      ExpressionAttributeValues: { ":awaitingUpload": "AWAITING_UPLOAD", ":uploaded": "UPLOADED" },
    });
  });

  test("ignores a repeated message", async () => {
    send.mockImplementation(async () => {
      throw conditionFailed({ status: { S: "UPLOADED" } });
    });
    expect(await handler({ Records: [upload("42")] })).toEqual({ batchItemFailures: [] });
  });

  test.each([
    { name: "the report does not exist", error: conditionFailed() },
    { name: "the database fails", error: new Error("table is down") },
  ])("retries when $name", async ({ error }) => {
    send.mockImplementation(async () => {
      throw error;
    });
    expect(await handler({ Records: [upload("42")] })).toEqual({ batchItemFailures: [{ itemIdentifier: "42" }] });
  });

  test("retries only the failed message of a batch", async () => {
    const result = await handler({ Records: [upload("1"), message("bad", "{"), upload("2")] });

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: "bad" }] });
    expect(send).toHaveBeenCalledTimes(2);
  });
});

import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { ExecutionAlreadyExists, SFNClient } from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import type { SQSRecord } from "aws-lambda";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/queue/start-review";
import { CONTEXT, readLogs } from "../logs";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, {
    TABLE_NAME: "reports",
    WORKFLOW_ARN: "workflow-arn",
    AWS_REGION: "us-east-1",
  });
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");
const startExecution = vi.spyOn(SFNClient.prototype, "send");

/**
 * A queue message. The handler only reads its id and body; the type needs the rest.
 *
 * @param {string} messageId - The id that a failure is reported with.
 * @param {string} body - The content of the message.
 * @returns {SQSRecord} The record for the handler's event.
 */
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

/**
 * The message that S3 sends for a report's CSV, with the report's id as its own.
 *
 * @param {string} reportId - The report's id.
 * @returns {SQSRecord} The record for the handler's event.
 */
const upload = (reportId: string): SQSRecord =>
  message(reportId, JSON.stringify({ Records: [{ s3: { object: { key: `${reportId}.csv` } } }] }));

/**
 * DynamoDB's refusal. It has the current item only if the report exists.
 *
 * @param {ConditionalCheckFailedException["Item"]} [Item] - The item as DynamoDB has it, if it
 *   exists.
 * @returns {ConditionalCheckFailedException} The error for the mock to throw.
 */
const conditionFailed = (Item?: ConditionalCheckFailedException["Item"]): ConditionalCheckFailedException =>
  new ConditionalCheckFailedException({ message: "condition failed", $metadata: {}, Item });

describe("start-review handler", () => {
  beforeEach(() => {
    send.mockImplementation(async () => ({}));
    startExecution.mockImplementation(async () => ({}));
    vi.clearAllMocks();
  });

  afterEach(() => {
    send.mockReset();
    startExecution.mockReset();
  });

  test("marks the report, only if it still waits for its CSV", async () => {
    expect(await handler({ Records: [upload("42")] }, CONTEXT)).toEqual({ batchItemFailures: [] });

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      TableName: "reports",
      Key: { pk: "REPORT#42", sk: "META" },
      ConditionExpression: "#status = :awaitingUpload",
      ExpressionAttributeValues: { ":awaitingUpload": "AWAITING_UPLOAD", ":uploaded": "UPLOADED" },
    });
  });

  test("starts one review per report, named after it", async () => {
    await handler({ Records: [upload("42")] }, CONTEXT);

    expect(startExecution).toHaveBeenCalledOnce();
    expect(startExecution.mock.calls[0]?.[0].input).toEqual({
      stateMachineArn: "workflow-arn",
      name: "42",
      input: '{"reportId":"42"}',
    });
  });

  test("starts the review of a marked report, in case an earlier attempt failed in between", async () => {
    send.mockImplementation(async () => {
      throw conditionFailed({ status: { S: "UPLOADED" } });
    });
    await handler({ Records: [upload("42")] }, CONTEXT);
    expect(startExecution).toHaveBeenCalledOnce();
  });

  test("retries when the review does not start", async () => {
    startExecution.mockImplementation(async () => {
      throw new Error("throttled");
    });
    expect(await handler({ Records: [upload("42")] }, CONTEXT)).toEqual({ batchItemFailures: [{ itemIdentifier: "42" }] });
  });

  test("ignores a repeated message", async () => {
    startExecution.mockImplementation(async () => {
      throw new ExecutionAlreadyExists({ message: "already exists", $metadata: {} });
    });
    send.mockImplementation(async () => {
      throw conditionFailed({ status: { S: "UPLOADED" } });
    });
    expect(await handler({ Records: [upload("42")] }, CONTEXT)).toEqual({ batchItemFailures: [] });
  });

  test.each([
    { name: "the report does not exist", error: conditionFailed() },
    { name: "the database fails", error: new Error("table is down") },
  ])("retries when $name", async ({ error }) => {
    send.mockImplementation(async () => {
      throw error;
    });
    expect(await handler({ Records: [upload("42")] }, CONTEXT)).toEqual({ batchItemFailures: [{ itemIdentifier: "42" }] });
    expect(startExecution).not.toHaveBeenCalled();
  });

  test("logs a failure once, with the message, the attempt and the report", async () => {
    startExecution.mockImplementation(async () => {
      throw new Error("throttled");
    });
    await handler({ Records: [upload("42")] }, CONTEXT);

    expect(readLogs()).toMatchObject([
      {
        level: "error",
        message: "review did not start",
        requestId: "request-1",
        messageId: "42",
        attempt: 1,
        reportId: "42",
        error: { message: "throttled" },
      },
    ]);
  });

  test("retries only the failed message of a batch", async () => {
    const result = await handler({ Records: [upload("1"), message("bad", "{"), upload("2")] }, CONTEXT);

    expect(result).toEqual({ batchItemFailures: [{ itemIdentifier: "bad" }] });
    expect(send).toHaveBeenCalledTimes(2);
  });
});

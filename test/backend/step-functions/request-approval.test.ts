import { DynamoDBDocumentClient, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/step-functions/request-approval";
import { CONTEXT, readLogs } from "../logs";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { TABLE_NAME: "reports", AWS_REGION: "us-east-1" });
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

describe("request-approval handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    send.mockImplementation(async () => ({}));
  });

  test("makes the report pending and saves the token together, in an item of its own", async () => {
    await handler({ reportId: "42", taskToken: "secret-token" }, CONTEXT);
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      TransactItems: [
        {
          Update: {
            Key: { pk: "REPORT#42", sk: "META" },
            UpdateExpression: "SET #status = :pending",
            ConditionExpression: "#status IN (:uploaded, :pending)",
            ExpressionAttributeValues: { ":uploaded": "UPLOADED", ":pending": "PENDING" },
          },
        },
        { Put: { Item: { pk: "REPORT#42", sk: "APPROVAL", taskToken: "secret-token" } } },
      ],
    });
    expect(readLogs()).toMatchObject([{ message: "waiting for a manager", reportId: "42" }]);
    expect(JSON.stringify(readLogs())).not.toContain("secret-token");
  });

  test("uses a new request token for the task token of a new attempt", async () => {
    await handler({ reportId: "42", taskToken: "first" }, CONTEXT);
    await handler({ reportId: "42", taskToken: "first" }, CONTEXT);
    await handler({ reportId: "42", taskToken: "second" }, CONTEXT);

    const [first, repeated, second] = send.mock.calls.map(([command]) =>
      command instanceof TransactWriteCommand ? command.input.ClientRequestToken : undefined,
    );
    expect(first).toHaveLength(36);
    expect(repeated).toBe(first);
    expect(second).not.toBe(first);
  });

  test("fails if the report already has a final status, and does not log that it waits", async () => {
    send.mockImplementation(async () => {
      throw new Error("condition failed");
    });
    await expect(handler({
      reportId: "42",
      taskToken: "late",
    }, CONTEXT)).rejects.toThrow("condition failed");
    expect(readLogs()).not.toContainEqual(expect.objectContaining({ message: "waiting for a manager" }));
  });
});

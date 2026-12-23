import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/step-functions/request-approval";
import { CONTEXT, readLogs } from "../logs";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { TABLE_NAME: "reports", AWS_REGION: "us-east-1" });
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

describe("request-approval handler", () => {
  test("keeps the token in an item of its own, away from the report that the API returns", async () => {
    send.mockImplementation(async () => ({}));
    await handler({ reportId: "42", taskToken: "secret-token" }, CONTEXT);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: "reports",
      Item: { pk: "REPORT#42", sk: "APPROVAL", taskToken: "secret-token" },
    });
    expect(readLogs()).toMatchObject([{ message: "waiting for a manager", reportId: "42" }]);
    expect(JSON.stringify(readLogs())).not.toContain("secret-token");
  });
});

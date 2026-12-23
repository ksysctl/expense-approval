import { DynamoDBDocumentClient, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/step-functions/save-decision";
import { ReportStatus, type Decision } from "../../../src/types";
import { CONTEXT } from "../logs";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { TABLE_NAME: "reports", AWS_REGION: "us-east-1" });
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const REPORT_ID = "9b2f7c1e-0d0a-4c57-9d0e-6a3f0f3c1a11";
const decision: Decision = {
  status: ReportStatus.Rejected,
  by: "luis",
  at: "2026-12-23T10:00:00.000Z",
  comment: "no",
};

describe("save-decision handler", () => {
  beforeEach(() => {
    send.mockReset();
    send.mockImplementation(async () => ({}));
  });

  test("changes the status, adds history and removes the token together", async () => {
    await handler({ reportId: REPORT_ID, decision }, CONTEXT);

    const pk = `REPORT#${REPORT_ID}`;
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      TransactItems: [
        {
          Update: {
            Key: { pk, sk: "META" },
            ConditionExpression: "#status = :pending",
            ExpressionAttributeValues: { ":status": "REJECTED", ":pending": "PENDING" },
          },
        },
        { Put: { Item: { pk, sk: `HISTORY#${decision.at}`, ...decision } } },
        { Delete: { Key: { pk, sk: "APPROVAL" } } },
      ],
    });
  });

  test("repeats with the same request token, which is not the one save-result uses", async () => {
    await handler({ reportId: REPORT_ID, decision }, CONTEXT);
    await handler({ reportId: REPORT_ID, decision }, CONTEXT);

    const tokens = send.mock.calls.map(([command]) =>
      command instanceof TransactWriteCommand ? command.input.ClientRequestToken : undefined,
    );
    expect(tokens[0]).toHaveLength(36);
    expect(tokens[1]).toBe(tokens[0]);
    expect(tokens[0]).not.toBe(REPORT_ID);
  });
});

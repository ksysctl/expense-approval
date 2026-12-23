import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/step-functions/save-result";
import { ReportStatus, type Expense } from "../../../src/types";
import { CONTEXT } from "../logs";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  process.env.TABLE_NAME = "reports";
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const expense: Expense = {
  line: 2,
  date: "2026-12-01",
  category: "taxi",
  description: "Airport",
  amountCents: 2550,
};

describe("save-result handler", () => {
  beforeEach(() => {
    send.mockImplementation(async () => ({}));
  });

  afterEach(() => {
    send.mockReset();
  });

  test("saves the total and the expenses together, once", async () => {
    await handler({
      reportId: "42",
      status: ReportStatus.Approved,
      summary: { kind: "valid", expenses: [expense], totalCents: 2550 },
    }, CONTEXT);

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      ClientRequestToken: "42",
      TransactItems: [
        {
          Update: {
            Key: { pk: "REPORT#42", sk: "META" },
            ConditionExpression: "#status = :uploaded",
            ExpressionAttributeNames: { "#detail": "totalCents" },
            ExpressionAttributeValues: {
              ":status": "APPROVED",
              ":detail": 2550,
              ":uploaded": "UPLOADED",
            },
          },
        },
        { Put: { Item: { pk: "REPORT#42", sk: "EXPENSE#000002", ...expense } } },
      ],
    });
  });

  test("saves only the errors of a rejected report", async () => {
    await handler({
      reportId: "42",
      status: ReportStatus.Rejected,
      summary: { kind: "invalid", errors: ["line 2: category is empty"] },
    }, CONTEXT);

    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      TransactItems: [
        {
          Update: {
            ExpressionAttributeNames: { "#detail": "errors" },
            ExpressionAttributeValues: {
              ":status": "REJECTED",
              ":detail": ["line 2: category is empty"],
            },
          },
        },
      ],
    });
    expect(send.mock.calls[0]?.[0].input).toHaveProperty("TransactItems.length", 1);
  });
});

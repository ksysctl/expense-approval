import { SFNClient, TaskTimedOut } from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/api/decide-report";
import { DECISION_STATUSES } from "../../../src/types";
import { CONTEXT, readLogs } from "../logs";
import { signedInAs } from "./signed-in-as";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { TABLE_NAME: "reports", AWS_REGION: "us-east-1" });
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");
const resume = vi.spyOn(SFNClient.prototype, "send");

const EVENT = {
  pathParameters: { id: "42" },
  body: '{"decision":"APPROVED","manager":"somebody-else"}',
  isBase64Encoded: false,
  ...signedInAs("luis", "managers"),
};

type StoredItems = Readonly<Record<string, object>>;

/**
 * Fakes the table: each item is found by its `sk`.
 *
 * @param {StoredItems} items - The items by their `sk`.
 */
const storeItems = (items: StoredItems): void => {
  send.mockImplementation(async (command) => ({
    Item: command instanceof GetCommand ? items[String(command.input.Key?.sk)] : undefined,
  }));
};

describe("decide-report handler", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storeItems({
      META: { id: "42", employee: "ana", status: "PENDING" },
      APPROVAL: { taskToken: "token" },
    });
    resume.mockImplementation(async () => ({}));
  });

  afterEach(() => {
    send.mockReset();
    resume.mockReset();
  });

  test.each(DECISION_STATUSES)("resumes the workflow with %s, and does not return the token", async (decision) => {
    const result = await handler({ ...EVENT, body: JSON.stringify({ decision }) }, CONTEXT);

    expect(result.statusCode).toBe(202);
    expect(result.body).not.toContain("token");
    expect(resume.mock.calls[0]?.[0].input).toEqual({
      taskToken: "token",
      output: expect.stringContaining(`"status":"${decision}","by":"luis"`),
    });
  });

  test("logs who decided what on which report, without the token", async () => {
    await handler(EVENT, CONTEXT);

    const ids = {
      requestId: "request-1",
      apiRequestId: "api-request-1",
      user: "luis",
      reportId: "42",
    };
    expect(readLogs()).toMatchObject([
      { ...ids, message: "decision sent to the workflow", decision: "APPROVED" },
      { ...ids, message: "request answered", status: 202 },
    ]);
    expect(JSON.stringify(readLogs())).not.toContain("token");
  });

  test.each<{ readonly name: string; readonly items: StoredItems; readonly statusCode: number }>([
    { name: "an unknown report", items: {}, statusCode: 404 },
    {
      name: "a report without a token",
      items: { META: { id: "42", status: "PENDING" } },
      statusCode: 409,
    },
    ...["UPLOADED", "APPROVED", "REJECTED", "FAILED"].map((status) => ({
      name: `a report that is ${status} and still has a token`,
      items: {
        META: { id: "42", status },
        APPROVAL: { taskToken: "token" },
      },
      statusCode: 409,
    })),
  ])("refuses $name with $statusCode", async ({ items, statusCode }) => {
    storeItems(items);
    expect((await handler(EVENT, CONTEXT)).statusCode).toBe(statusCode);
    expect(resume).not.toHaveBeenCalled();
  });

  test.each([
    { name: "an employee", user: signedInAs("ana") },
    { name: "a manager's own report", user: signedInAs("ana", "managers") },
  ])("refuses $name with 403", async ({ user }) => {
    expect((await handler({ ...EVENT, ...user }, CONTEXT)).statusCode).toBe(403);
    expect(resume).not.toHaveBeenCalled();
  });

  test("refuses a comment that is too long with 400, before it resumes the workflow", async () => {
    const body = JSON.stringify({ decision: "APPROVED", comment: "a".repeat(1001) });
    expect((await handler({ ...EVENT, body }, CONTEXT)).statusCode).toBe(400);
    expect(resume).not.toHaveBeenCalled();
  });

  test("refuses with 409 when another decision came first", async () => {
    resume.mockImplementation(async () => {
      throw new TaskTimedOut({ message: "closed", $metadata: {} });
    });
    expect((await handler(EVENT, CONTEXT)).statusCode).toBe(409);
  });

  test("lets other workflow errors through, so they become a 500", async () => {
    resume.mockImplementation(async () => {
      throw new Error("throttled");
    });
    await expect(handler(EVENT, CONTEXT)).rejects.toThrow("throttled");
  });
});

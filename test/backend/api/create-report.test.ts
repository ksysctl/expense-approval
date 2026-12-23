import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/api/create-report";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  process.env.TABLE_NAME = "reports";
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const VALID_BODY = JSON.stringify({ employee: " ana ", title: "Trip" });

describe("create-report handler", () => {
  beforeEach(() => {
    send.mockImplementation(async () => ({}));
  });

  afterEach(() => {
    send.mockReset();
  });

  test("saves the report and returns it without table keys", async () => {
    const result = await handler({ body: VALID_BODY, isBase64Encoded: false });

    expect(result.statusCode).toBe(201);
    const report: unknown = JSON.parse(result.body ?? "");
    expect(report).toEqual({
      id: expect.any(String),
      employee: "ana",
      title: "Trip",
      status: "AWAITING_UPLOAD",
      createdAt: expect.any(String),
    });

    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(PutCommand);
    expect(command?.input).toEqual({
      TableName: "reports",
      Item: expect.objectContaining({ pk: expect.stringContaining("REPORT#"), sk: "META", employee: "ana" }),
    });
  });

  test("accepts a base64 body, as API Gateway sends for some content types", async () => {
    const body = Buffer.from(VALID_BODY).toString("base64");
    expect((await handler({ body, isBase64Encoded: true })).statusCode).toBe(201);
  });

  test("rejects an invalid report and saves nothing", async () => {
    const result = await handler({ body: '{"title":"Trip"}', isBase64Encoded: false });

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body ?? "")).toEqual({ error: '"employee" must be a non-empty string' });
    expect(send).not.toHaveBeenCalled();
  });

  test("lets database errors through, so they become a 500", async () => {
    send.mockImplementation(async () => {
      throw new Error("table is down");
    });
    await expect(handler({ body: VALID_BODY, isBase64Encoded: false })).rejects.toThrow("table is down");
  });
});

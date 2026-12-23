import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { afterEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/api/view-report";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { TABLE_NAME: "reports", AWS_REGION: "us-east-1" });
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const EVENT = { pathParameters: { id: "42" } };

describe("view-report handler", () => {
  afterEach(() => {
    send.mockReset();
  });

  test("returns the report", async () => {
    send.mockImplementation(async () => ({ Items: [{ pk: "REPORT#42", sk: "META", id: "42" }] }));
    const result = await handler(EVENT);

    expect(result).toMatchObject({ statusCode: 200, body: '{"id":"42","expenses":[],"history":[]}' });
    expect(send.mock.calls[0]?.[0].input).toMatchObject({ ExpressionAttributeValues: { ":pk": "REPORT#42" } });
  });

  test("answers 404 for an unknown report", async () => {
    send.mockImplementation(async () => ({ Items: [] }));
    expect((await handler(EVENT)).statusCode).toBe(404);
  });
});

import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { handler } from "../src/handlers/create-report";

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

beforeEach(() => {
  vi.stubEnv("TABLE_NAME", "reports");
  send.mockImplementation(async () => ({}));
});
afterEach(() => {
  vi.unstubAllEnvs();
  send.mockReset();
});

const VALID_BODY = JSON.stringify({ employee: " ana ", title: "Trip" });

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

test.each([
  { name: "no body", body: undefined, error: "body must be valid JSON" },
  { name: "broken JSON", body: "{", error: "body must be valid JSON" },
  { name: "not an object", body: "null", error: "body must be a JSON object" },
  { name: "no employee", body: '{"title":"Trip"}', error: '"employee" must be a non-empty string' },
  { name: "blank title", body: '{"employee":"ana","title":" "}', error: '"title" must be a non-empty string' },
])("rejects $name and saves nothing", async ({ body, error }) => {
  const result = await handler({ body, isBase64Encoded: false });

  expect(result.statusCode).toBe(400);
  expect(JSON.parse(result.body ?? "")).toEqual({ error });
  expect(send).not.toHaveBeenCalled();
});

test("lets database errors through, so they become a 500", async () => {
  send.mockImplementation(async () => {
    throw new Error("table is down");
  });
  await expect(handler({ body: VALID_BODY, isBase64Encoded: false })).rejects.toThrow("table is down");
});

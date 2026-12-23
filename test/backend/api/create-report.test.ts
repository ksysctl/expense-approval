import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { afterEach, assert, beforeEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/api/create-report";
import { isRecord } from "../../../src/types";
import { CONTEXT } from "../logs";
import { signedInAs } from "./signed-in-as";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, {
    TABLE_NAME: "reports",
    UPLOADS_BUCKET: "uploads",
    AWS_REGION: "us-east-1",
    AWS_ACCESS_KEY_ID: "test",
    AWS_SECRET_ACCESS_KEY: "test",
  });
  delete process.env.AWS_ENDPOINT_URL;
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const VALID_BODY = JSON.stringify({ employee: "somebody-else", title: " Trip " });

describe("create-report handler", () => {
  beforeEach(() => {
    send.mockImplementation(async () => ({}));
  });

  afterEach(() => {
    send.mockReset();
  });

  test("saves the report under the signed-in name, and returns it without table keys", async () => {
    const result = await handler({
      body: VALID_BODY,
      isBase64Encoded: false,
      ...signedInAs("ana"),
    }, CONTEXT);

    expect(result.statusCode).toBe(201);
    const report: unknown = JSON.parse(result.body ?? "");
    expect(report).toEqual({
      id: expect.any(String),
      employee: "ana",
      title: "Trip",
      status: "AWAITING_UPLOAD",
      createdAt: expect.any(String),
      uploadUrl: expect.any(String),
    });

    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(PutCommand);
    expect(command?.input).toEqual({
      TableName: "reports",
      Item: expect.objectContaining({
        pk: expect.stringContaining("REPORT#"),
        sk: "META",
        employee: "ana",
      }),
    });
  });

  test("returns a link that uploads only this report's CSV, for 15 minutes", async () => {
    const result = await handler({
      body: VALID_BODY,
      isBase64Encoded: false,
      ...signedInAs("ana"),
    }, CONTEXT);

    const report: unknown = JSON.parse(result.body ?? "");
    assert(isRecord(report) && typeof report.uploadUrl === "string");
    const url = new URL(report.uploadUrl);
    expect(url.origin + url.pathname).toBe(`https://uploads.s3.us-east-1.amazonaws.com/${String(report.id)}.csv`);
    expect(url.searchParams.get("x-id")).toBe("PutObject");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    // A signed checksum would be that of an empty body, and S3 would reject every CSV.
    expect([...url.searchParams.keys()].join()).not.toContain("checksum");
  });

  test("returns a link that S3 accepts only with the header that forbids replacing the CSV", async () => {
    const result = await handler({
      body: VALID_BODY,
      isBase64Encoded: false,
      ...signedInAs("ana"),
    }, CONTEXT);

    const report: unknown = JSON.parse(result.body ?? "");
    assert(isRecord(report) && typeof report.uploadUrl === "string");
    const { searchParams } = new URL(report.uploadUrl);
    expect(searchParams.get("X-Amz-SignedHeaders")).toBe("host;if-none-match");
    // In the query, S3 would ignore it.
    expect(searchParams.has("if-none-match")).toBe(false);
  });

  test("does not save the link, which is a credential", async () => {
    await handler({ body: VALID_BODY, isBase64Encoded: false, ...signedInAs("ana") }, CONTEXT);
    expect(send.mock.calls[0]?.[0].input).not.toHaveProperty("Item.uploadUrl");
  });

  test("accepts a base64 body, as API Gateway sends for some content types", async () => {
    const body = Buffer.from(VALID_BODY).toString("base64");
    expect((await handler({
      body,
      isBase64Encoded: true,
      ...signedInAs("ana"),
    }, CONTEXT)).statusCode).toBe(201);
  });

  test("rejects an invalid report and saves nothing", async () => {
    const result = await handler({
      body: '{"employee":"ana"}',
      isBase64Encoded: false,
      ...signedInAs("ana"),
    }, CONTEXT);

    expect(result.statusCode).toBe(400);
    expect(JSON.parse(result.body ?? "")).toEqual({ error: '"title" must be a non-empty string' });
    expect(send).not.toHaveBeenCalled();
  });

  test("lets database errors through, so they become a 500", async () => {
    send.mockImplementation(async () => {
      throw new Error("table is down");
    });
    await expect(handler({
      body: VALID_BODY,
      isBase64Encoded: false,
      ...signedInAs("ana"),
    }, CONTEXT)).rejects.toThrow("table is down");
  });
});

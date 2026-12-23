import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { afterEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/api/list-reports";
import { CONTEXT } from "../logs";
import { signedInAs } from "./signed-in-as";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { TABLE_NAME: "reports", AWS_REGION: "us-east-1" });
});

const MANAGER = signedInAs("luis", "managers");

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

describe("list-reports handler", () => {
  afterEach(() => {
    send.mockReset();
  });

  test("reads the reports of a status from the index, without their keys", async () => {
    send.mockImplementation(async () => ({ Items: [{ pk: "REPORT#42", sk: "META", id: "42" }] }));
    const result = await handler({
      queryStringParameters: { status: "PENDING" },
      ...MANAGER,
    }, CONTEXT);

    expect(result).toMatchObject({ statusCode: 200, body: '{"reports":[{"id":"42"}]}' });
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      IndexName: "by-status",
      ExpressionAttributeValues: { ":status": "PENDING" },
      Limit: 100,
    });
  });

  test("returns a cursor that gets the next page of the same status only", async () => {
    const LastEvaluatedKey = {
      pk: "REPORT#3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f",
      sk: "META",
      status: "PENDING",
      createdAt: "2026-12-23T10:00:00.000Z",
    };
    send.mockImplementationOnce(async () => ({ Items: [], LastEvaluatedKey }));
    send.mockImplementationOnce(async () => ({ Items: [] }));
    const first = await handler({
      queryStringParameters: { status: "PENDING" },
      ...MANAGER,
    }, CONTEXT);
    const { nextCursor: cursor } = JSON.parse(first.body ?? "");
    const next = await handler({
      queryStringParameters: { status: "PENDING", cursor },
      ...MANAGER,
    }, CONTEXT);

    expect(next).toMatchObject({ statusCode: 200, body: '{"reports":[]}' });
    expect(send.mock.calls[1]?.[0].input).toMatchObject({ ExclusiveStartKey: LastEvaluatedKey });

    const other = await handler({
      queryStringParameters: { status: "APPROVED", cursor },
      ...MANAGER,
    }, CONTEXT);
    expect(other.statusCode).toBe(400);
    expect(send).toHaveBeenCalledTimes(2);
  });

  test("refuses an employee with 403", async () => {
    const result = await handler({
      queryStringParameters: { status: "PENDING" },
      ...signedInAs("ana"),
    }, CONTEXT);
    expect(result.statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  test.each([undefined, {}, { status: "NOPE" }, {
    status: "PENDING",
    cursor: "broken",
  }])("rejects the query %o", async (queryStringParameters) => {
    expect((await handler({ queryStringParameters, ...MANAGER }, CONTEXT)).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
});

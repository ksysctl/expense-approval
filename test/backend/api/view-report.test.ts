import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { afterEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/api/view-report";
import { CONTEXT } from "../logs";
import { signedInAs } from "./signed-in-as";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { TABLE_NAME: "reports", AWS_REGION: "us-east-1" });
});

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const EVENT = {
  pathParameters: { id: "42" },
  ...signedInAs("ana"),
};
const REPORT = { pk: "REPORT#42", sk: "META", id: "42", employee: "ana" };

describe("view-report handler", () => {
  afterEach(() => {
    send.mockReset();
  });

  test.each([
    { name: "its employee", user: signedInAs("ana") },
    { name: "a manager", user: signedInAs("luis", "managers") },
  ])("returns the report to $name", async ({ user }) => {
    send.mockImplementation(async () => ({ Items: [REPORT] }));
    const result = await handler({ ...EVENT, ...user }, CONTEXT);

    expect(result).toMatchObject({
      statusCode: 200,
      body: '{"id":"42","employee":"ana","expenses":[],"history":[]}',
    });
    expect(send.mock.calls[0]?.[0].input).toMatchObject({ ExpressionAttributeValues: { ":pk": "REPORT#42" } });
  });

  test("answers another employee as if the report did not exist", async () => {
    send.mockImplementation(async () => ({ Items: [REPORT] }));
    const others = await handler({ ...EVENT, ...signedInAs("eva") }, CONTEXT);
    send.mockImplementation(async () => ({ Items: [] }));
    expect(others).toEqual(await handler({ ...EVENT, ...signedInAs("eva") }, CONTEXT));
  });

  test("answers 404 for an unknown report", async () => {
    send.mockImplementation(async () => ({ Items: [] }));
    expect((await handler(EVENT, CONTEXT)).statusCode).toBe(404);
  });
});

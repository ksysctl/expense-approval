import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { reportKey, Table } from "../../src/libs";

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const table = new Table("reports");
const key = reportKey("42");
const item = { ...key, title: "Trip" };
const update = {
  UpdateExpression: "SET title = :title",
  ExpressionAttributeValues: { ":title": "Trip" },
};
const query = {
  KeyConditionExpression: "pk = :pk",
  ExpressionAttributeValues: { ":pk": key.pk },
};

describe("Table", () => {
  beforeEach(() => {
    send.mockReset();
    send.mockImplementation(async () => ({}));
  });

  test.each([
    {
      name: "get",
      run: () => table.get(key),
      command: GetCommand,
      input: { Key: key, ConsistentRead: true },
    },
    { name: "query", run: () => table.query(query), command: QueryCommand, input: query },
    { name: "put", run: () => table.put(item), command: PutCommand, input: { Item: item } },
    {
      name: "update",
      run: () => table.update(key, update),
      command: UpdateCommand,
      input: { Key: key, ...update },
    },
    { name: "delete", run: () => table.delete(key), command: DeleteCommand, input: { Key: key } },
  ])("$name sends one command to its table", async ({ run, command, input }) => {
    await run();

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(command);
    expect(send.mock.calls[0]?.[0].input).toEqual({ TableName: "reports", ...input });
  });

  test("get returns the item, or undefined if there is none", async () => {
    expect(await table.get(key)).toBeUndefined();
    send.mockImplementation(async () => ({ Item: item }));
    expect(await table.get(key)).toEqual(item);
  });

  test("query returns the items, and where the next page starts", async () => {
    expect(await table.query(query)).toEqual({ items: [] });
    send.mockImplementation(async () => ({ Items: [item], LastEvaluatedKey: key }));
    expect(await table.query(query)).toEqual({ items: [item], lastKey: key });
  });

  test("transact sends all writes together, in order", async () => {
    await table.transact("token", [
      { kind: "update", key, update },
      { kind: "put", item },
      { kind: "delete", key },
    ]);

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(TransactWriteCommand);
    expect(send.mock.calls[0]?.[0].input).toEqual({
      ClientRequestToken: "token",
      TransactItems: [
        { Update: { TableName: "reports", Key: key, ...update } },
        { Put: { TableName: "reports", Item: item } },
        { Delete: { TableName: "reports", Key: key } },
      ],
    });
  });

  test("lets errors through", async () => {
    send.mockImplementation(async () => {
      throw new Error("table is down");
    });
    await expect(table.put(item)).rejects.toThrow("table is down");
  });
});

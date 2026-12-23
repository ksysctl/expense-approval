import assert from "node:assert/strict";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { isRecord, reportKey } from "../src/libs";
import { StackOutput } from "../src/stack";
import { HttpStatus } from "../src/types";
import { apiUrl, readOutput } from "./outputs";

const postReport = (body: object): Promise<Response> =>
  fetch(`${apiUrl()}/reports`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const created = await postReport({ employee: "ana", title: "Trip to Lima" });
const report: unknown = await created.json();
assert.equal(created.status, HttpStatus.Created, JSON.stringify(report));
assert(isRecord(report) && typeof report.id === "string", "the response has no report id");
console.log("ok: POST /reports created", report.id);

const table = DynamoDBDocumentClient.from(new DynamoDBClient());
const { Item }: { readonly Item?: Readonly<Record<string, unknown>> } = await table.send(
  new GetCommand({
    TableName: readOutput(StackOutput.TableName),
    Key: reportKey(report.id),
    ConsistentRead: true,
  }),
);
assert(Item, "report is not in the table");
const { pk: _pk, sk: _sk, ...saved } = Item;
assert.deepEqual(saved, report);
console.log("ok: the report is in DynamoDB");

const rejected = await postReport({ title: "No employee" });
assert.equal(rejected.status, HttpStatus.BadRequest);
console.log("ok: a report without an employee is rejected");

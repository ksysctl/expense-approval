// End-to-end check against the deployed stack: create a report, then read it from the table.
import assert from "node:assert/strict";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { REPORT_SORT_KEY } from "../src/types/report";
import { apiUrl, readOutput } from "./outputs";

const HttpStatus = { Created: 201, BadRequest: 400 } as const;

const postReport = (body: object): Promise<Response> =>
  fetch(`${apiUrl()}/reports`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const created = await postReport({ employee: "ana", title: "Trip to Lima" });
const report: unknown = await created.json();
assert.equal(created.status, HttpStatus.Created, JSON.stringify(report));
assert(typeof report === "object" && report !== null && "id" in report);
console.log("ok: POST /reports created", report.id);

const table = DynamoDBDocumentClient.from(new DynamoDBClient());
const { Item } = await table.send(
  new GetCommand({
    TableName: readOutput("TableName"),
    Key: { pk: `REPORT#${String(report.id)}`, sk: REPORT_SORT_KEY },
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

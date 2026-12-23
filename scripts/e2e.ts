import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { isRecord, reportKey } from "../src/libs";
import { StackOutput } from "../src/stack";
import { HttpStatus, ReportStatus } from "../src/types";
import { apiUrl, readOutput } from "./outputs";

const postReport = (body: object): Promise<Response> =>
  fetch(`${apiUrl()}/reports`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const table = DynamoDBDocumentClient.from(new DynamoDBClient());

const POLL_ATTEMPTS = 40;
const POLL_INTERVAL_MS = 500;

const readReport = async (id: string): Promise<Readonly<Record<string, unknown>>> => {
  const { Item }: { readonly Item?: Readonly<Record<string, unknown>> } = await table.send(
    new GetCommand({ TableName: readOutput(StackOutput.TableName), Key: reportKey(id), ConsistentRead: true }),
  );
  assert(Item, "report is not in the table");
  const { pk: _pk, sk: _sk, ...report } = Item;
  return report;
};

const waitForStatus = async (id: string, status: ReportStatus, attempts = POLL_ATTEMPTS): Promise<void> => {
  const report = await readReport(id);
  if (report.status === status) return;
  assert(attempts, `report is still ${String(report.status)}, expected ${status}`);
  await setTimeout(POLL_INTERVAL_MS);
  return waitForStatus(id, status, attempts - 1);
};

const created = await postReport({ employee: "ana", title: "Trip to Lima" });
const response: unknown = await created.json();
assert.equal(created.status, HttpStatus.Created);
assert(isRecord(response), "the response is not an object");
const { uploadUrl, ...report } = response;
assert(typeof report.id === "string" && typeof uploadUrl === "string", "the response has no id or uploadUrl");
console.log("ok: POST /reports created", report.id);

assert.deepEqual(await readReport(report.id), report);
console.log("ok: the report is in DynamoDB");

const uploaded = await fetch(uploadUrl, { method: "PUT", body: "date,category,amount\n2026-12-01,taxi,25.50\n" });
assert(uploaded.ok, `upload failed with ${uploaded.status}`);
await waitForStatus(report.id, ReportStatus.Uploaded);
console.log("ok: uploading the CSV marks the report as uploaded");

const rejected = await postReport({ title: "No employee" });
assert.equal(rejected.status, HttpStatus.BadRequest);
console.log("ok: a report without an employee is rejected");

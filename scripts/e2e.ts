import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { isRecord, reportKey } from "../src/libs";
import { StackOutput } from "../src/stack";
import { EXPENSE_COLUMNS, HttpStatus, ReportStatus } from "../src/types";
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

const IN_PROGRESS: readonly ReportStatus[] = [ReportStatus.AwaitingUpload, ReportStatus.Uploaded];

const HEADER = EXPENSE_COLUMNS.join();

const readItems = async (id: string): Promise<ReadonlyArray<Readonly<Record<string, unknown>>>> => {
  const { Items = [] }: { readonly Items?: ReadonlyArray<Readonly<Record<string, unknown>>> } = await table.send(
    new QueryCommand({
      TableName: readOutput(StackOutput.TableName),
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": reportKey(id).pk },
      ConsistentRead: true,
    }),
  );
  return Items.map(({ pk: _pk, sk: _sk, ...item }) => item);
};

const waitForStatus = async (id: string, status: ReportStatus, attempts = POLL_ATTEMPTS): Promise<void> => {
  const report = (await readItems(id)).find((item) => item.id === id);
  if (report?.status === status) return;
  const canChange = IN_PROGRESS.some((inProgress) => inProgress === report?.status);
  assert(attempts && canChange, `report is ${String(report?.status)}, expected ${status}`);
  await setTimeout(POLL_INTERVAL_MS);
  return waitForStatus(id, status, attempts - 1);
};

const createReport = async (title: string): Promise<{ readonly id: string; readonly uploadUrl: string }> => {
  const created = await postReport({ employee: "ana", title });
  const response: unknown = await created.json();
  assert.equal(created.status, HttpStatus.Created);
  assert(isRecord(response), "the response is not an object");
  const { uploadUrl, ...report } = response;
  assert(typeof report.id === "string" && typeof uploadUrl === "string", "the response has no id or uploadUrl");
  assert.deepEqual(await readItems(report.id), [report]);
  return { id: report.id, uploadUrl };
};

const reviews = [
  {
    title: "Exactly the $500 limit",
    lines: ["2026-12-01,taxi,Airport,25.50", '2026-12-02,hotel,"Lima, 2 nights",474.50'],
    status: ReportStatus.Approved,
    result: { totalCents: 500_00 },
    expenses: 2,
  },
  {
    title: "One cent over the limit",
    lines: ["2026-12-02,hotel,Lima,500.01"],
    status: ReportStatus.Pending,
    result: { totalCents: 500_01 },
    expenses: 1,
  },
  {
    title: "One invalid line",
    lines: ["2026-12-01,taxi,Airport,25.50", "2026-02-30,taxi,Airport,-5"],
    status: ReportStatus.Rejected,
    result: {
      errors: ["line 3: date must be a real date like 2026-12-31", "line 3: amount must be more than 0, like 25.50"],
    },
    expenses: 0,
  },
] as const;

const checkReview = async ({ title, lines, status, result, expenses }: (typeof reviews)[number]): Promise<void> => {
  const { id, uploadUrl } = await createReport(title);
  const uploaded = await fetch(uploadUrl, { method: "PUT", body: [HEADER, ...lines].join("\n") });
  assert(uploaded.ok, `upload failed with ${uploaded.status}`);
  await waitForStatus(id, status);
  const items = await readItems(id);
  assert.partialDeepStrictEqual(items.find((item) => item.id === id), result);
  assert.equal(items.filter((item) => "amountCents" in item).length, expenses);
  console.log(`ok: ${title} -> ${status}`);
};

await Promise.all(reviews.map(checkReview));

const rejected = await postReport({ title: "No employee" });
assert.equal(rejected.status, HttpStatus.BadRequest);
console.log("ok: a report without an employee is refused");

import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { reportKey, type JsonObject } from "../src/libs";
import { StackOutput } from "../src/stack";
import { DECISION_STATUSES, EXPENSE_COLUMNS, HttpStatus, isRecord, ReportStatus, type Decision } from "../src/types";
import { apiUrl, readOutput } from "./outputs";

const post = (path: string, body: object): Promise<Response> =>
  fetch(`${apiUrl()}${path}`, {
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

const waitForStatus = async (
  id: string,
  status: ReportStatus,
  inProgress = IN_PROGRESS,
  attempts = POLL_ATTEMPTS,
): Promise<void> => {
  const report = (await readItems(id)).find((item) => item.id === id);
  if (report?.status === status) return;
  const canChange = inProgress.some((current) => current === report?.status);
  assert(attempts && canChange, `report is ${String(report?.status)}, expected ${status}`);
  await setTimeout(POLL_INTERVAL_MS);
  return waitForStatus(id, status, inProgress, attempts - 1);
};

const createReport = async (title: string): Promise<{ readonly id: string; readonly uploadUrl: string }> => {
  const created = await post("/reports", { employee: "ana", title });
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

const getJson = async (path: string): Promise<JsonObject> => {
  const response = await fetch(`${apiUrl()}${path}`);
  const body: unknown = await response.json();
  assert.equal(response.status, HttpStatus.Ok, JSON.stringify(body));
  assert(isRecord(body));
  return body;
};

const isListedAsPending = async (id: string): Promise<boolean> => {
  const { reports } = await getJson(`/reports?status=${ReportStatus.Pending}`);
  assert(Array.isArray(reports));
  return reports.some((report) => isRecord(report) && report.id === id);
};

/** The report is pending a moment before the workflow waits, so an early decision gets a 409. */
const decide = async (id: string, body: object, attempts = POLL_ATTEMPTS): Promise<void> => {
  const { status } = await post(`/reports/${id}/decision`, body);
  if (status === HttpStatus.Accepted) return;
  assert(attempts && status === HttpStatus.Conflict, `the decision got ${status}`);
  await setTimeout(POLL_INTERVAL_MS);
  return decide(id, body, attempts - 1);
};

const checkDecision = async (decision: Decision["status"]): Promise<void> => {
  const { id, uploadUrl } = await createReport(`A manager decides: ${decision}`);
  await fetch(uploadUrl, { method: "PUT", body: `${HEADER}\n2026-12-02,hotel,Lima,900` });
  await waitForStatus(id, ReportStatus.Pending);
  assert(await isListedAsPending(id), "the report is not in the list");

  await decide(id, { decision, manager: "luis", comment: "checked" });
  const { status: secondStatus } = await post(`/reports/${id}/decision`, { decision, manager: "eva" });
  assert.equal(secondStatus, HttpStatus.Conflict, "a second decision must be refused");
  await waitForStatus(id, decision, [ReportStatus.Pending]);
  assert(!(await isListedAsPending(id)), "the report is still in the list");

  const view = await getJson(`/reports/${id}`);
  assert.partialDeepStrictEqual(view, {
    status: decision,
    totalCents: 900_00,
    expenses: [{ amountCents: 900_00 }],
    history: [{ status: decision, by: "luis", comment: "checked" }],
  });
  assert(!JSON.stringify(view).includes("taskToken"), "the task token leaked");
  console.log(`ok: a manager decides -> ${decision}`);
};

const checkPage = async (): Promise<void> => {
  const pageUrl = readOutput(StackOutput.PageUrl);
  const files = await Promise.all(["/", "/main.js", "/style.css"].map((path) => fetch(`${pageUrl}${path}`)));
  files.forEach(({ url, ok }) => assert(ok, `${url} is not served`));

  const { uploadUrl } = await createReport("Page");
  const preflights = await Promise.all(
    [
      { url: `${apiUrl()}/reports`, method: "POST" },
      { url: uploadUrl, method: "PUT" },
    ].map(({ url, method }) =>
      fetch(url, {
        method: "OPTIONS",
        headers: {
          origin: pageUrl,
          "access-control-request-method": method,
          "access-control-request-headers": "content-type",
        },
      }),
    ),
  );
  // MiniStack allows every site to upload, whatever the bucket's rule says. AWS follows the rule.
  preflights.forEach(({ headers }) =>
    assert([pageUrl, "*"].includes(String(headers.get("access-control-allow-origin"))), "CORS refuses the page"),
  );
  console.log("ok: the page is served, and may call the API and upload");
};

await Promise.all([
  checkPage(),
  ...reviews.map(checkReview),
  ...DECISION_STATUSES.map(checkDecision),
]);

const { status: missingStatus } = await fetch(`${apiUrl()}/reports/no-such-report`);
assert.equal(missingStatus, HttpStatus.NotFound);
console.log("ok: an unknown report is not found");

const rejected = await post("/reports", { title: "No employee" });
assert.equal(rejected.status, HttpStatus.BadRequest);
console.log("ok: a report without an employee is refused");

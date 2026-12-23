import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { reportKey, type JsonObject } from "../src/libs";
import { StackOutput } from "../src/stack";
import { DECISION_STATUSES, EXPENSE_COLUMNS, HttpStatus, isRecord, ReportStatus, type Decision } from "../src/types";
import { apiUrl, readOutput } from "./outputs";
import { withTestUsers, type TestUser } from "./test-users";

/** Calls a GET endpoint as this user. */
const get = (user: TestUser, path: string): Promise<Response> =>
  fetch(`${apiUrl()}${path}`, { headers: { authorization: `Bearer ${user.token}` } });

/** Calls a POST endpoint as this user, with a JSON body. */
const post = (user: TestUser, path: string, body: object): Promise<Response> =>
  fetch(`${apiUrl()}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${user.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const table = DynamoDBDocumentClient.from(new DynamoDBClient());

const POLL_ATTEMPTS = 40;
const POLL_INTERVAL_MS = 500;

const IN_PROGRESS: readonly ReportStatus[] = [ReportStatus.AwaitingUpload, ReportStatus.Uploaded];

const HEADER = EXPENSE_COLUMNS.join();

/** Reads a report's items straight from the table, to check what the API does not show. */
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

/** Polls until the report has the status. Fails early when it reached another final one. */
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

/** Creates a report, and checks that the answer and the table agree. */
const createReport = async (
  user: TestUser,
  title: string,
): Promise<{ readonly id: string; readonly uploadUrl: string }> => {
  // The name in the body must be ignored: the token says who it is.
  const created = await post(user, "/reports", { employee: "somebody-else", title });
  const response: unknown = await created.json();
  assert.equal(created.status, HttpStatus.Created);
  assert(isRecord(response), "the response is not an object");
  const { uploadUrl, ...report } = response;
  assert(typeof report.id === "string" && typeof uploadUrl === "string", "the response has no id or uploadUrl");
  assert.equal(report.employee, user.name);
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

/** Uploads one sample CSV, and checks the outcome of its automatic review. */
const checkReview = async (
  employee: TestUser,
  { title, lines, status, result, expenses }: (typeof reviews)[number],
): Promise<void> => {
  const { id, uploadUrl } = await createReport(employee, title);
  const uploaded = await fetch(uploadUrl, { method: "PUT", body: [HEADER, ...lines].join("\n") });
  assert(uploaded.ok, `upload failed with ${uploaded.status}`);
  await waitForStatus(id, status);
  const items = await readItems(id);
  assert.partialDeepStrictEqual(items.find((item) => item.id === id), result);
  assert.equal(items.filter((item) => "amountCents" in item).length, expenses);
  console.log(`ok: ${title} -> ${status}`);
};

/** Reads an endpoint that must succeed, and returns its JSON object. */
const getJson = async (user: TestUser, path: string): Promise<JsonObject> => {
  const response = await get(user, path);
  const body: unknown = await response.json();
  assert.equal(response.status, HttpStatus.Ok, JSON.stringify(body));
  assert(isRecord(body));
  return body;
};

/** Looks for the report where a manager would: in the list of pending ones. */
const isListedAsPending = async (manager: TestUser, id: string): Promise<boolean> => {
  const { reports } = await getJson(manager, `/reports?status=${ReportStatus.Pending}`);
  assert(Array.isArray(reports));
  return reports.some((report) => isRecord(report) && report.id === id);
};

/** The report is pending a moment before the workflow waits, so an early decision gets a 409. */
const decide = async (manager: TestUser, id: string, body: object, attempts = POLL_ATTEMPTS): Promise<void> => {
  const { status } = await post(manager, `/reports/${id}/decision`, body);
  if (status === HttpStatus.Accepted) return;
  assert(attempts && status === HttpStatus.Conflict, `the decision got ${status}`);
  await setTimeout(POLL_INTERVAL_MS);
  return decide(manager, id, body, attempts - 1);
};

/** Creates a report that only a manager can approve, and waits until it needs one. */
const createLargeReport = async (user: TestUser, title: string): Promise<string> => {
  const { id, uploadUrl } = await createReport(user, title);
  await fetch(uploadUrl, { method: "PUT", body: `${HEADER}\n2026-12-02,hotel,Lima,900` });
  await waitForStatus(id, ReportStatus.Pending);
  return id;
};

/** Follows a large report through a manager's decision, which must count only once. */
const checkDecision = async (
  employee: TestUser,
  manager: TestUser,
  decision: Decision["status"],
): Promise<void> => {
  const id = await createLargeReport(employee, `A manager decides: ${decision}`);
  assert(await isListedAsPending(manager, id), "the report is not in the list");

  await decide(manager, id, { decision, manager: "somebody-else", comment: "checked" });
  const { status: secondStatus } = await post(manager, `/reports/${id}/decision`, { decision });
  assert.equal(secondStatus, HttpStatus.Conflict, "a second decision must be refused");
  await waitForStatus(id, decision, [ReportStatus.Pending]);
  assert(!(await isListedAsPending(manager, id)), "the report is still in the list");

  const view = await getJson(employee, `/reports/${id}`);
  assert.partialDeepStrictEqual(view, {
    status: decision,
    totalCents: 900_00,
    expenses: [{ amountCents: 900_00 }],
    history: [{ status: decision, by: manager.name, comment: "checked" }],
  });
  assert(!JSON.stringify(view).includes("taskToken"), "the task token leaked");
  console.log(`ok: a manager decides -> ${decision}`);
};

/** Checks every rule about who may view, list and decide. */
const checkAccess = async (employee: TestUser, other: TestUser, manager: TestUser): Promise<void> => {
  const [id, ownId] = await Promise.all([
    createLargeReport(employee, "Access"),
    createLargeReport(manager, "A manager's own report"),
  ]);
  const decision = { decision: ReportStatus.Approved };
  const nobody: TestUser = { ...employee, token: "not-a-token" };
  const checks = [
    { name: "no valid sign-in", response: get(nobody, `/reports/${id}`), status: HttpStatus.Unauthorized },
    { name: "no header at all", response: fetch(`${apiUrl()}/reports/${id}`), status: HttpStatus.Unauthorized },
    { name: "their own report", response: get(employee, `/reports/${id}`), status: HttpStatus.Ok },
    { name: "another person's report", response: get(other, `/reports/${id}`), status: HttpStatus.NotFound },
    { name: "a manager views it", response: get(manager, `/reports/${id}`), status: HttpStatus.Ok },
    { name: "an employee lists", response: get(employee, "/reports?status=PENDING"), status: HttpStatus.Forbidden },
    {
      name: "an employee decides",
      response: post(employee, `/reports/${id}/decision`, decision),
      status: HttpStatus.Forbidden,
    },
    {
      name: "a manager decides on their own report",
      response: post(manager, `/reports/${ownId}/decision`, decision),
      status: HttpStatus.Forbidden,
    },
  ];
  await Promise.all(
    checks.map(async ({ name, response, status }) => assert.equal((await response).status, status, name)),
  );
  console.log("ok: everyone can do only what their role allows");
};

/** Checks that the page is served, and that CORS lets it call the API and upload. */
const checkPage = async (employee: TestUser): Promise<void> => {
  const pageUrl = readOutput(StackOutput.PageUrl);
  const files = await Promise.all(["/", "/main.js", "/style.css"].map((path) => fetch(`${pageUrl}${path}`)));
  files.forEach(({ url, ok }) => assert(ok, `${url} is not served`));

  const { uploadUrl } = await createReport(employee, "Page");
  const preflights = await Promise.all(
    [
      { url: `${apiUrl()}/reports`, method: "POST", header: "authorization,content-type" },
      { url: uploadUrl, method: "PUT", header: "content-type" },
    ].map(({ url, method, header }) =>
      fetch(url, {
        method: "OPTIONS",
        headers: {
          origin: pageUrl,
          "access-control-request-method": method,
          "access-control-request-headers": header,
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

/** Checks that the caller's mistakes get a clear status instead of a 500. */
const checkBadRequests = async (employee: TestUser): Promise<void> => {
  const { status: missingStatus } = await get(employee, "/reports/no-such-report");
  assert.equal(missingStatus, HttpStatus.NotFound);
  console.log("ok: an unknown report is not found");

  const { status: untitledStatus } = await post(employee, "/reports", {});
  assert.equal(untitledStatus, HttpStatus.BadRequest);
  console.log("ok: a report without a title is refused");
};

const run = Date.now();
await withTestUsers(
  [
    { name: `e2e-employee-${run}`, isManager: false },
    { name: `e2e-other-${run}`, isManager: false },
    { name: `e2e-manager-${run}`, isManager: true },
  ],
  async ([employee, other, manager]) => {
    assert(employee && other && manager);
    await Promise.all([
      checkPage(employee),
      checkBadRequests(employee),
      checkAccess(employee, other, manager),
      ...reviews.map((review) => checkReview(employee, review)),
      ...DECISION_STATUSES.map((decision) => checkDecision(employee, manager, decision)),
    ]);
  },
);

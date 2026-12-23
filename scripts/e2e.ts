import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { CloudWatchLogsClient, FilterLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import {
  DescribeExecutionCommand,
  ExecutionStatus,
  SendTaskFailureCommand,
  SFNClient,
  TaskDoesNotExist,
  TaskTimedOut,
} from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { createS3Client, reportKey, ReportStore, uploadKey, type JsonObject } from "../src/libs";
import { StackOutput } from "../src/stack";
import { DECISION_STATUSES, EXPENSE_COLUMNS, HttpStatus, isRecord, ReportStatus, type Decision } from "../src/types";
import { apiUrl, readOutput } from "./outputs";
import { withTestUsers, type TestUser } from "./test-users";

/**
 * Calls a GET endpoint as this user.
 *
 * @param {TestUser} user - The signed-in user who sends the request.
 * @param {string} path - The endpoint's path, with its query.
 * @returns {Promise<Response>} The response, whatever its status.
 */
const get = (user: TestUser, path: string): Promise<Response> =>
  fetch(`${apiUrl()}${path}`, { headers: { authorization: `Bearer ${user.token}` } });

/**
 * Calls a POST endpoint as this user, with a JSON body.
 *
 * @param {TestUser} user - The signed-in user who sends the request.
 * @param {string} path - The endpoint's path.
 * @param {object} body - Sent as JSON.
 * @returns {Promise<Response>} The response, whatever its status.
 */
const post = (user: TestUser, path: string, body: object): Promise<Response> =>
  fetch(`${apiUrl()}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${user.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/**
 * Uploads a CSV the way the page does, with the header that forbids replacing an earlier one.
 *
 * @param {string} uploadUrl - The presigned URL of the report.
 * @param {string} csv - The content of the file.
 * @returns {Promise<Response>} The response of S3, whatever its status.
 */
const uploadCsv = (uploadUrl: string, csv: string): Promise<Response> =>
  fetch(uploadUrl, {
    method: "PUT",
    headers: { "if-none-match": "*" },
    body: csv,
  });

const s3 = createS3Client();
const logs = new CloudWatchLogsClient();
const table = DynamoDBDocumentClient.from(new DynamoDBClient());
const reports = new ReportStore(readOutput(StackOutput.TableName));
const workflows = new SFNClient();

const POLL_ATTEMPTS = 40;
const POLL_INTERVAL_MS = 500;
const INDEX_DEADLINE_MS = 20_000;

const IN_PROGRESS: readonly ReportStatus[] = [ReportStatus.AwaitingUpload, ReportStatus.Uploaded];

const HEADER = EXPENSE_COLUMNS.join();

/**
 * Reads a report's items straight from the table, to check what the API does not show.
 *
 * @param {string} id - The report's id.
 * @returns {Promise<ReadonlyArray<Readonly<Record<string, unknown>>>>} The report, its expenses and
 *   history, without their table keys.
 */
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

/**
 * Polls until the report has the status. Fails early when it reached another final one.
 *
 * @param {string} id - The report's id.
 * @param {ReportStatus} status - The status to wait for.
 * @param {readonly ReportStatus[]} [inProgress=IN_PROGRESS] - The statuses from which it can still
 *   get there.
 * @param {number} [attempts=POLL_ATTEMPTS] - How many more times to look.
 * @returns {Promise<void>} Settles when the report has the status, or the check fails.
 */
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

/**
 * Creates a report, and checks that the answer and the table agree.
 *
 * @param {TestUser} user - Who creates it.
 * @param {string} title - The report's title.
 * @returns {Promise<{ readonly id: string; readonly uploadUrl: string }>} The report's id, and the
 *   URL to upload its CSV to.
 */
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
  {
    title: "A file over 100 KB",
    lines: ["x".repeat(100_000)],
    status: ReportStatus.Rejected,
    result: { errors: ["the file is larger than 100000 bytes"] },
    expenses: 0,
  },
  {
    title: "One very long description",
    lines: [`2026-12-02,hotel,${"a".repeat(99_000)},501`],
    status: ReportStatus.Pending,
    result: { totalCents: 501_00 },
    expenses: 1,
  },
  {
    title: "99 lines with every problem",
    lines: Array.from({ length: 99 }, () => '" "," "," "," "'),
    status: ReportStatus.Rejected,
    result: {},
    expenses: 0,
  },
] as const;

/**
 * Uploads one sample CSV, and checks the outcome of its automatic review.
 *
 * @param {TestUser} employee - Who uploads the CSV.
 * @param {(typeof reviews)[number]} review - The CSV's lines, and what has to come out of them.
 */
const checkReview = async (
  employee: TestUser,
  { title, lines, status, result, expenses }: (typeof reviews)[number],
): Promise<void> => {
  const { id, uploadUrl } = await createReport(employee, title);
  const uploaded = await uploadCsv(uploadUrl, [HEADER, ...lines].join("\n"));
  assert(uploaded.ok, `upload failed with ${uploaded.status}`);
  await waitForStatus(id, status);
  const items = await readItems(id);
  assert.partialDeepStrictEqual(items.find((item) => item.id === id), result);
  assert.equal(items.filter((item) => "amountCents" in item).length, expenses);
  console.log(`ok: ${title} -> ${status}`);
};

/**
 * Uploads a second CSV before and after the review. The first one must stay, and decide the result.
 *
 * @param {TestUser} employee - Who uploads the CSVs.
 */
const checkFirstUploadStays = async (employee: TestUser): Promise<void> => {
  const { id, uploadUrl } = await createReport(employee, "Two uploads");
  const first = `${HEADER}\n2026-12-01,taxi,Airport,25.50`;
  const second = `${HEADER}\n2026-12-01,taxi,Airport,499`;
  assert((await uploadCsv(uploadUrl, first)).ok, "the first upload failed");
  assert.equal((await uploadCsv(uploadUrl, second)).status, HttpStatus.PreconditionFailed);
  await waitForStatus(id, ReportStatus.Approved);
  assert.equal((await uploadCsv(uploadUrl, second)).status, HttpStatus.PreconditionFailed);

  const { Body } = await s3.send(
    new GetObjectCommand({ Bucket: readOutput(StackOutput.UploadsBucket), Key: uploadKey(id) }),
  );
  assert.equal(await Body?.transformToString(), first, "the stored CSV is not the reviewed one");
  assert.partialDeepStrictEqual((await readItems(id)).find((item) => item.id === id), { totalCents: 25_50 });
  console.log("ok: a second upload is refused, before and after the review");
};

/**
 * Reads an endpoint that must succeed, and returns its JSON object.
 *
 * @param {TestUser} user - The signed-in user who sends the request.
 * @param {string} path - The endpoint's path, with its query.
 * @returns {Promise<JsonObject>} The body of the answer.
 */
const getJson = async (user: TestUser, path: string): Promise<JsonObject> => {
  const response = await get(user, path);
  const body: unknown = await response.json();
  assert.equal(response.status, HttpStatus.Ok, JSON.stringify(body));
  assert(isRecord(body));

  return body;
};

/**
 * Looks for the report where a manager would: in the list of pending ones, page after page.
 *
 * @param {TestUser} manager - Who reads the list.
 * @param {string} id - The id of the report to look for.
 * @param {string} [cursor] - Where to start. Without it, on the first page.
 * @returns {Promise<boolean>} Whether the report is in the list.
 */
const isListedAsPending = async (manager: TestUser, id: string, cursor?: string): Promise<boolean> => {
  const query = new URLSearchParams({ status: ReportStatus.Pending, ...(cursor && { cursor }) });
  const { reports, nextCursor } = await getJson(manager, `/reports?${query}`);
  assert(Array.isArray(reports));

  if (reports.some((report) => isRecord(report) && report.id === id)) return true;
  if (nextCursor === undefined) return false;

  assert(typeof nextCursor === "string", "the cursor is not text");

  return isListedAsPending(manager, id, nextCursor);
};

/**
 * Polls until the list has the report, or no longer has it. The index follows the table with a delay.
 *
 * @param {TestUser} manager - Who reads the list.
 * @param {string} id - The report's id.
 * @param {boolean} expected - Whether the report has to be in the list.
 * @param {number} [deadline=Date.now() + INDEX_DEADLINE_MS] - When to give up.
 * @returns {Promise<void>} Settles when the list is as expected, or the check fails.
 */
const waitForListed = async (
  manager: TestUser,
  id: string,
  expected: boolean,
  deadline = Date.now() + INDEX_DEADLINE_MS,
): Promise<void> => {
  if ((await isListedAsPending(manager, id)) === expected) return;

  assert(Date.now() < deadline, `the report is ${expected ? "not" : "still"} in the list`);
  await setTimeout(POLL_INTERVAL_MS);

  return waitForListed(manager, id, expected, deadline);
};

/**
 * Creates a report that only a manager can approve, and waits until it needs one.
 *
 * @param {TestUser} user - Who creates it.
 * @param {string} title - The report's title.
 * @returns {Promise<string>} The report's id.
 */
const createLargeReport = async (user: TestUser, title: string): Promise<string> => {
  const { id, uploadUrl } = await createReport(user, title);
  await uploadCsv(uploadUrl, `${HEADER}\n2026-12-02,hotel,Lima,900`);
  await waitForStatus(id, ReportStatus.Pending);

  return id;
};

/**
 * Follows a large report through a manager's decision, which must count only once.
 *
 * @param {TestUser} employee - Who creates the report.
 * @param {TestUser} manager - Who decides on it.
 * @param {Decision["status"]} decision - What the manager decides.
 */
const checkDecision = async (
  employee: TestUser,
  manager: TestUser,
  decision: Decision["status"],
): Promise<void> => {
  const id = await createLargeReport(employee, `A manager decides: ${decision}`);
  await waitForListed(manager, id, true);

  const tooLong = { decision, comment: "a".repeat(1001) };
  const { status: tooLongStatus } = await post(manager, `/reports/${id}/decision`, tooLong);
  assert.equal(tooLongStatus, HttpStatus.BadRequest, "a comment that is too long must be refused");
  // No retry: a pending report must be ready for a decision.
  const { status: firstStatus } = await post(manager, `/reports/${id}/decision`, {
    decision,
    manager: "somebody-else",
    comment: "checked",
  });
  assert.equal(firstStatus, HttpStatus.Accepted);
  const { status: secondStatus } = await post(manager, `/reports/${id}/decision`, { decision });
  assert.equal(secondStatus, HttpStatus.Conflict, "a second decision must be refused");
  await waitForStatus(id, decision, [ReportStatus.Pending]);
  await waitForListed(manager, id, false);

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

/**
 * Reads the token that the workflow of a pending report waits for.
 *
 * @param {string} id - The report's id.
 * @returns {Promise<string | undefined>} The token, or `undefined` if there is none.
 */
const readTaskToken = async (id: string): Promise<string | undefined> => {
  const approval = (await readItems(id)).find((item) => "taskToken" in item);

  return typeof approval?.taskToken === "string" ? approval.taskToken : undefined;
};

/**
 * Makes the waiting step fail, unless it does not wait at this moment.
 *
 * @param {string} taskToken - The token of the attempt that must fail.
 */
const failWait = async (taskToken: string): Promise<void> => {
  try {
    await workflows.send(new SendTaskFailureCommand({ taskToken, error: "EndToEndCheck" }));
  } catch (err) {
    // The attempt failed before, and the next one did not start yet.
    if (!(err instanceof TaskDoesNotExist || err instanceof TaskTimedOut)) throw err;
  }
};

/**
 * Makes every attempt of the waiting step fail, until the workflow has no retries left and ends.
 *
 * @param {string} id - The report's id, which is also the execution's name.
 * @param {string} taskToken - The token of the last known attempt. AWS makes a new one for each,
 *   and MiniStack repeats the first.
 * @param {number} [attempts=POLL_ATTEMPTS] - How many more times to try.
 * @returns {Promise<ExecutionStatus | undefined>} How the workflow ended.
 */
const failUntilEnd = async (
  id: string,
  taskToken: string,
  attempts = POLL_ATTEMPTS,
): Promise<ExecutionStatus | undefined> => {
  const { status } = await workflows.send(
    new DescribeExecutionCommand({
      executionArn: `${readOutput(StackOutput.Workflow).replace(":stateMachine:", ":execution:")}:${id}`,
    }),
  );

  if (status !== ExecutionStatus.RUNNING) return status;

  assert(attempts, "the workflow did not end after its step failed");
  const current = (await readTaskToken(id)) ?? taskToken;
  await failWait(current);
  await setTimeout(POLL_INTERVAL_MS);

  return failUntilEnd(id, current, attempts - 1);
};

/**
 * Checks that a failure after the token was saved leaves a failed report that nobody can decide on.
 *
 * @param {TestUser} employee - Who creates the report.
 * @param {TestUser} manager - Who tries to decide on it.
 */
const checkFailedWait = async (employee: TestUser, manager: TestUser): Promise<void> => {
  const id = await createLargeReport(employee, "The wait fails");
  const taskToken = await readTaskToken(id);
  assert(taskToken, "a pending report must have a token");
  assert.equal(await failUntilEnd(id, taskToken), ExecutionStatus.FAILED);
  const items = await readItems(id);
  assert.equal(items.find((item) => item.id === id)?.status, ReportStatus.Failed);
  assert(!items.some((item) => "taskToken" in item), "the failed report still has a token");
  const { status } = await post(manager, `/reports/${id}/decision`, { decision: ReportStatus.Approved });
  assert.equal(status, HttpStatus.Conflict, "a failed report must refuse a decision");
  console.log("ok: a failed wait leaves a failed report without a token");
};

/**
 * Checks that a failure keeps an outcome that was saved before it. The outcome is written straight to
 * the table, like a step whose answer got lost.
 *
 * @param {TestUser} employee - Who creates the report.
 */
const checkSavedOutcome = async (employee: TestUser): Promise<void> => {
  const id = await createLargeReport(employee, "The outcome was saved");
  const taskToken = await readTaskToken(id);
  assert(taskToken, "a pending report must have a token");
  await reports.saveDecision(id, {
    status: ReportStatus.Approved,
    by: "e2e",
    at: new Date().toISOString(),
  });
  assert.equal(await failUntilEnd(id, taskToken), ExecutionStatus.SUCCEEDED);
  const items = await readItems(id);
  assert.equal(items.find((item) => item.id === id)?.status, ReportStatus.Approved);
  assert(!items.some((item) => "taskToken" in item), "the saved outcome has a token again");
  console.log("ok: a failure does not overwrite a saved outcome");
};

/**
 * Follows a report near the size limits to its final status, with the longest comment.
 *
 * @param {TestUser} employee - Who creates the report.
 * @param {TestUser} manager - Who approves it.
 */
const checkLargestReport = async (employee: TestUser, manager: TestUser): Promise<void> => {
  // The file has 87 KB, and its rows 194 KB as JSON: the limits are 100 and 200.
  const description = `Lima ${"é\u0001a\n".repeat(170)}`;
  const comment = "é".repeat(1000);
  const lines = Array.from({ length: 99 }, () => `2026-12-02,hotel,"${description}",10`);
  const { id, uploadUrl } = await createReport(employee, "Near the size limits");
  const uploaded = await uploadCsv(uploadUrl, [HEADER, ...lines].join("\n"));
  assert(uploaded.ok, `upload failed with ${uploaded.status}`);
  await waitForStatus(id, ReportStatus.Pending);
  const { status } = await post(manager, `/reports/${id}/decision`, {
    decision: ReportStatus.Approved,
    comment,
  });
  assert.equal(status, HttpStatus.Accepted);
  await waitForStatus(id, ReportStatus.Approved, [ReportStatus.Pending]);

  const { expenses, ...view } = await getJson(employee, `/reports/${id}`);
  assert.partialDeepStrictEqual(view, {
    status: ReportStatus.Approved,
    totalCents: 990_00,
    history: [{ status: ReportStatus.Approved, by: manager.name, comment }],
  });
  assert(Array.isArray(expenses));
  assert.equal(expenses.length, lines.length);
  assert(expenses.every((expense) => isRecord(expense) && expense.description === description));
  console.log("ok: a report near the size limits is approved, with the longest comment");
};

/**
 * Checks every rule about who may view, list and decide.
 *
 * @param {TestUser} employee - The owner of the report.
 * @param {TestUser} other - An employee who must not see it.
 * @param {TestUser} manager - A manager, who also has a report of their own.
 */
const checkAccess = async (employee: TestUser, other: TestUser, manager: TestUser): Promise<void> => {
  const [id, ownId] = await Promise.all([
    createLargeReport(employee, "Access"),
    createLargeReport(manager, "A manager's own report"),
  ]);
  const decision = { decision: ReportStatus.Approved };
  const nobody: TestUser = { ...employee, token: "not-a-token" };
  const checks = [
    {
      name: "no valid sign-in",
      response: get(nobody, `/reports/${id}`),
      status: HttpStatus.Unauthorized,
    },
    {
      name: "no header at all",
      response: fetch(`${apiUrl()}/reports/${id}`),
      status: HttpStatus.Unauthorized,
    },
    { name: "their own report", response: get(employee, `/reports/${id}`), status: HttpStatus.Ok },
    {
      name: "another person's report",
      response: get(other, `/reports/${id}`),
      status: HttpStatus.NotFound,
    },
    { name: "a manager views it", response: get(manager, `/reports/${id}`), status: HttpStatus.Ok },
    {
      name: "an employee lists",
      response: get(employee, "/reports?status=PENDING"),
      status: HttpStatus.Forbidden,
    },
    {
      name: "a manager lists with a broken cursor",
      response: get(manager, "/reports?status=PENDING&cursor=broken"),
      status: HttpStatus.BadRequest,
    },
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

/**
 * Checks that the page is served, and that CORS lets it call the API and upload.
 *
 * @param {TestUser} employee - Who creates the report whose upload is checked.
 */
const checkPage = async (employee: TestUser): Promise<void> => {
  const pageUrl = readOutput(StackOutput.PageUrl);
  const files = await Promise.all(["/", "/main.js", "/style.css"].map((path) => fetch(`${pageUrl}${path}`)));
  files.forEach(({ url, ok }) => assert(ok, `${url} is not served`));

  const { uploadUrl } = await createReport(employee, "Page");
  const preflights = await Promise.all(
    [
      { url: `${apiUrl()}/reports`, method: "POST", header: "authorization,content-type" },
      { url: uploadUrl, method: "PUT", header: "content-type,if-none-match" },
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

/**
 * Checks that the caller's mistakes get a clear status instead of a 500.
 *
 * @param {TestUser} employee - Who sends the bad requests.
 */
const checkBadRequests = async (employee: TestUser): Promise<void> => {
  const { status: missingStatus } = await get(employee, "/reports/no-such-report");
  assert.equal(missingStatus, HttpStatus.NotFound);
  console.log("ok: an unknown report is not found");

  const { status: untitledStatus } = await post(employee, "/reports", {});
  assert.equal(untitledStatus, HttpStatus.BadRequest);
  console.log("ok: a report without a title is refused");

  const { status: longTitleStatus } = await post(employee, "/reports", { title: "a".repeat(201) });
  assert.equal(longTitleStatus, HttpStatus.BadRequest);
  console.log("ok: a report with a title that is too long is refused");
};

/**
 * Polls until CloudWatch finds these messages by the report's id. Logs arrive with a delay.
 *
 * @param {string} reportId - The report to search for.
 * @param {readonly string[]} messages - The messages that its log lines must include.
 * @param {number} [attempts=POLL_ATTEMPTS] - How many more times to look.
 * @returns {Promise<void>} Settles when all messages are there, or the check fails.
 */
const waitForLogs = async (
  reportId: string,
  messages: readonly string[],
  attempts = POLL_ATTEMPTS,
): Promise<void> => {
  const { events = [] } = await logs.send(
    new FilterLogEventsCommand({
      logGroupName: readOutput(StackOutput.LogGroup),
      // Not a JSON pattern such as { $.reportId = "..." }: MiniStack ignores those.
      filterPattern: `"${reportId}"`,
    }),
  );
  const missing = messages.filter(
    (text) => !events.some(({ message }) => message?.includes(`"message":"${text}"`)),
  );

  if (!missing.length) return;

  assert(attempts, `the logs of the report miss: ${missing.join(", ")}`);
  await setTimeout(POLL_INTERVAL_MS);

  return waitForLogs(reportId, messages, attempts - 1);
};

/**
 * Checks that one search in the logs follows a report from the API to the end of its review.
 *
 * @param {TestUser} employee - Who creates the report.
 */
const checkLogs = async (employee: TestUser): Promise<void> => {
  const id = await createLargeReport(employee, "Logs");
  await waitForLogs(id, [
    "report created",
    "review started",
    "csv parsed",
    "result saved",
    "waiting for a manager",
  ]);
  console.log("ok: the logs follow a report by its id");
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
      checkFirstUploadStays(employee),
      checkLogs(employee),
      checkAccess(employee, other, manager),
      checkFailedWait(employee, manager),
      checkSavedOutcome(employee),
      checkLargestReport(employee, manager),
      ...reviews.map((review) => checkReview(employee, review)),
      ...DECISION_STATUSES.map((decision) => checkDecision(employee, manager, decision)),
    ]);
  },
);

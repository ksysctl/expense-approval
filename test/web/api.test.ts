import { afterEach, describe, expect, test, vi } from "vitest";
import { ReportStatus } from "../../src/types";
import { createReportsClient } from "../../src/web/api";

const fetchMock = vi.spyOn(globalThis, "fetch");
const onRefusedToken = vi.fn();
const client = createReportsClient({
  apiUrl: "https://api",
  readToken: () => "token",
  onRefusedToken,
});

const SUMMARY = {
  id: "42",
  employee: "ana",
  title: "Trip",
  createdAt: "2026-12-23T00:00:00.000Z",
  status: "PENDING",
  totalCents: 90_000,
};
const VIEW = { ...SUMMARY, expenses: [], history: [] };
const EXPENSE = {
  date: "2026-12-01",
  category: "taxi",
  description: "Airport",
  amountCents: 90_000,
};
const DECISION = { status: "APPROVED", by: "luis", at: "2026-12-23T10:00:00.000Z" };

/**
 * Fakes the server's next answer.
 *
 * @param {unknown} body - Sent as JSON.
 * @param {number} [status=200] - The HTTP status.
 */
const answer = (body: unknown, status = 200): void => {
  fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status }));
};

describe("reports client", () => {
  afterEach(() => {
    fetchMock.mockReset();
    onRefusedToken.mockReset();
  });

  test("submit creates the report, uploads the CSV and returns the id", async () => {
    answer({ id: "42", uploadUrl: "https://upload" }, 201);
    fetchMock.mockImplementationOnce(async () => new Response());
    const csv = new Blob(["date"]);

    expect(await client.submit({ title: "Trip" }, csv)).toBe("42");
    expect(fetchMock).toHaveBeenLastCalledWith("https://upload", {
      method: "PUT",
      headers: { "if-none-match": "*" },
      body: csv,
    });
  });

  test("submit succeeds when the browser repeated an upload that was already stored", async () => {
    answer({ id: "42", uploadUrl: "https://upload" }, 201);
    fetchMock.mockImplementationOnce(async () => new Response("", { status: 412 }));
    expect(await client.submit({ title: "Trip" }, new Blob())).toBe("42");
  });

  test("submit fails when the upload is refused", async () => {
    answer({ id: "42", uploadUrl: "https://upload" }, 201);
    fetchMock.mockImplementationOnce(async () => new Response("", { status: 403 }));
    await expect(client.submit({ title: "Trip" }, new Blob())).rejects.toThrow("could not be uploaded");
  });

  test("view returns the report, and keeps its id inside the path", async () => {
    answer(VIEW);
    expect(await client.view("4/2")).toEqual(VIEW);
    expect(fetchMock).toHaveBeenCalledWith("https://api/reports/4%2F2", { headers: { authorization: "Bearer token" } });
  });

  test("view returns the expenses and the history", async () => {
    const view = {
      ...VIEW,
      expenses: [{ ...EXPENSE, line: 2 }],
      history: [DECISION, { ...DECISION, comment: "ok" }],
    };
    answer(view);
    expect(await client.view("42")).toEqual(view);
  });

  test("listPending returns a page, and asks for the next one with its cursor", async () => {
    answer({ reports: [SUMMARY], nextCursor: "a&b" });
    expect(await client.listPending()).toEqual({ reports: [SUMMARY], nextCursor: "a&b" });
    expect(fetchMock).toHaveBeenLastCalledWith("https://api/reports?status=PENDING", expect.anything());

    answer({ reports: [] });
    expect(await client.listPending("a&b")).toEqual({ reports: [] });
    expect(fetchMock).toHaveBeenLastCalledWith("https://api/reports?status=PENDING&cursor=a%26b", expect.anything());
  });

  test("listPending refuses a cursor that is not text", async () => {
    answer({ reports: [], nextCursor: 5 });
    await expect(client.listPending()).rejects.toThrow("unexpected answer");
  });

  test("decide sends the manager's decision", async () => {
    answer({ id: "42" }, 202);
    await client.decide("42", { status: ReportStatus.Rejected, comment: "no" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api/reports/42/decision",
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: "Bearer token" }),
        body: '{"decision":"REJECTED","comment":"no"}',
      }),
    );
  });

  test("reports a refused token, so the person can sign in again", async () => {
    answer({ message: "Unauthorized" }, 401);
    await expect(client.view("42")).rejects.toThrow("Your sign-in has expired");
    expect(onRefusedToken).toHaveBeenCalledOnce();
  });

  test("says what to do when there is no answer", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(client.view("42")).rejects.toThrow("sign out and in again");
    expect(onRefusedToken).not.toHaveBeenCalled();
  });

  test("shows the server's own error message", async () => {
    answer({ error: "there is no such report" }, 404);
    await expect(client.view("42")).rejects.toThrow("there is no such report");
  });

  test.each([
    { name: "no object", body: null },
    { name: "an unknown status", body: { ...VIEW, status: "NEW" } },
    { name: "no expenses", body: SUMMARY },
    { name: "a broken expense", body: { ...VIEW, expenses: [{}] } },
    { name: "an expense without its line", body: { ...VIEW, expenses: [EXPENSE] } },
    { name: "an unknown decision", body: { ...VIEW, history: [{ ...DECISION, status: "NEW" }] } },
    {
      name: "a decision that is not final",
      body: { ...VIEW, history: [{ ...DECISION, status: "PENDING" }] },
    },
    { name: "a broken comment", body: { ...VIEW, history: [{ ...DECISION, comment: 5 }] } },
  ])("refuses an answer with $name", async ({ body }) => {
    answer(body);
    await expect(client.view("42")).rejects.toThrow("unexpected answer");
  });
});

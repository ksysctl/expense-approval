import { afterEach, describe, expect, test, vi } from "vitest";
import { ReportStatus } from "../../src/types";
import { createReportsClient } from "../../src/web/api";

const fetchMock = vi.spyOn(globalThis, "fetch");
const client = createReportsClient("https://api");

const SUMMARY = {
  id: "42",
  employee: "ana",
  title: "Trip",
  createdAt: "2026-12-23T00:00:00.000Z",
  status: "PENDING",
  totalCents: 90_000,
};
const VIEW = { ...SUMMARY, expenses: [], history: [] };

const answer = (body: unknown, status = 200): void => {
  fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status }));
};

describe("reports client", () => {
  afterEach(() => {
    fetchMock.mockReset();
  });

  test("submit creates the report, uploads the CSV and returns the id", async () => {
    answer({ id: "42", uploadUrl: "https://upload" }, 201);
    fetchMock.mockImplementationOnce(async () => new Response());
    const csv = new Blob(["date"]);

    expect(await client.submit({ employee: "ana", title: "Trip" }, csv)).toBe("42");
    expect(fetchMock).toHaveBeenLastCalledWith("https://upload", { method: "PUT", body: csv });
  });

  test("submit fails when the upload is refused", async () => {
    answer({ id: "42", uploadUrl: "https://upload" }, 201);
    fetchMock.mockImplementationOnce(async () => new Response("", { status: 403 }));
    await expect(client.submit({ employee: "ana", title: "Trip" }, new Blob())).rejects.toThrow("could not be uploaded");
  });

  test("view returns the report, and keeps its id inside the path", async () => {
    answer(VIEW);
    expect(await client.view("4/2")).toEqual(VIEW);
    expect(fetchMock).toHaveBeenCalledWith("https://api/reports/4%2F2", undefined);
  });

  test("listPending returns the reports", async () => {
    answer({ reports: [SUMMARY] });
    expect(await client.listPending()).toEqual([SUMMARY]);
  });

  test("decide sends the manager's decision", async () => {
    answer({ id: "42" }, 202);
    await client.decide("42", { status: ReportStatus.Rejected, manager: "luis", comment: "no" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api/reports/42/decision",
      expect.objectContaining({ body: '{"decision":"REJECTED","manager":"luis","comment":"no"}' }),
    );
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
  ])("refuses an answer with $name", async ({ body }) => {
    answer(body);
    await expect(client.view("42")).rejects.toThrow("unexpected answer");
  });
});

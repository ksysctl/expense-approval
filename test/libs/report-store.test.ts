import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ReportStore } from "../../src/libs";
import { ReportStatus, type Report } from "../../src/types";

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const reports = new ReportStore("reports");
const report: Report = {
  id: "42",
  employee: "ana",
  title: "Trip",
  status: ReportStatus.Pending,
  createdAt: "2026-12-23T10:00:00.000Z",
};
const reportItem = { pk: "REPORT#42", sk: "META", ...report };

// What each method writes is checked in the tests of the handlers that call it.
describe("ReportStore", () => {
  beforeEach(() => {
    send.mockReset();
    send.mockImplementation(async () => ({}));
  });

  test("create adds the table keys", async () => {
    await reports.create(report);
    expect(send.mock.calls[0]?.[0].input).toEqual({ TableName: "reports", Item: reportItem });
  });

  test("find returns the report without its keys, or undefined", async () => {
    expect(await reports.find("42")).toBeUndefined();
    send.mockImplementation(async () => ({ Item: reportItem }));
    expect(await reports.find("42")).toEqual(report);
  });

  test("findWithDetails leaves out the task token", async () => {
    const approval = { pk: "REPORT#42", sk: "APPROVAL", taskToken: "secret" };
    send.mockImplementation(async () => ({ Items: [approval, reportItem] }));
    expect(await reports.findWithDetails("42")).toEqual({ ...report, expenses: [], history: [] });
  });

  test("listByStatus returns the reports without their keys", async () => {
    send.mockImplementation(async () => ({ Items: [reportItem] }));
    expect(await reports.listByStatus(ReportStatus.Pending)).toEqual({ reports: [report] });
  });

  test.each([
    { name: "101 reports", pageSize: 100, pages: [100, 1] },
    { name: "a page that ends early at 1 MB", pageSize: 40, pages: [40, 40, 21] },
  ])("listByStatus reaches every report once: $name", async ({ pageSize, pages }) => {
    // Two reports for each time, so only the id tells where a page ended.
    const items = Array.from({ length: 101 }, (_, index) => {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
      const createdAt = new Date(Date.UTC(2026, 11, 1, 0, 0, Math.floor(index / 2))).toISOString();

      return { ...reportItem, pk: `REPORT#${id}`, id, createdAt };
    });
    send.mockImplementation(async ({ input }) => {
      const after = "ExclusiveStartKey" in input ? input.ExclusiveStartKey : undefined;
      const start = after ? items.findIndex(({ pk, createdAt }) => pk === after.pk && createdAt === after.createdAt) + 1 : 0;
      const Items = items.slice(start, start + pageSize);
      const last = Items.at(-1);

      return {
        Items,
        LastEvaluatedKey:
          last && start + pageSize < items.length
            ? { pk: last.pk, sk: last.sk, status: last.status, createdAt: last.createdAt }
            : undefined,
      };
    });

    /**
     * Reads a page and all that follow.
     *
     * @param {string} [cursor] - Where to start.
     * @returns {Promise<ReadonlyArray<readonly unknown[]>>} The ids on each page.
     */
    const readPages = async (cursor?: string): Promise<ReadonlyArray<readonly unknown[]>> => {
      const page = await reports.listByStatus(ReportStatus.Pending, cursor);
      const ids = page.reports.map(({ id }) => id);

      return page.nextCursor === undefined ? [ids] : [ids, ...(await readPages(page.nextCursor))];
    };

    const found = await readPages();
    expect(found.map(({ length }) => length)).toEqual(pages);
    expect(found.flat()).toEqual(items.map(({ id }) => id));
  });

  test("findTaskToken returns the token, or undefined if the report does not wait", async () => {
    expect(await reports.findTaskToken("42")).toBeUndefined();
    send.mockImplementation(async () => ({ Item: { taskToken: "secret" } }));
    expect(await reports.findTaskToken("42")).toBe("secret");
  });

  test("markUploaded accepts a report that moved on, but not one that does not exist", async () => {
    const refusal = { message: "condition failed", $metadata: {} };
    send.mockImplementation(async () => {
      throw new ConditionalCheckFailedException({
        ...refusal,
        Item: { status: { S: "PENDING" } },
      });
    });
    await expect(reports.markUploaded("42")).resolves.toBeUndefined();
    send.mockImplementation(async () => {
      throw new ConditionalCheckFailedException(refusal);
    });
    await expect(reports.markUploaded("42")).rejects.toThrow("condition failed");
  });
});

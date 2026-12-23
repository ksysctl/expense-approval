import { describe, expect, test } from "vitest";
import {
  approvalKey,
  expenseKey,
  historyKey,
  parseNewReport,
  reportKey,
  RequestError,
  toReportItem,
  toReportView,
} from "../../src/libs";
import { HttpStatus, ReportStatus, type Report } from "../../src/types";

describe("reports", () => {
  describe("parseNewReport", () => {
    test("trims the text and drops unknown fields", () => {
      expect(parseNewReport({
        employee: "eva",
        title: " Trip ",
        status: "APPROVED",
      }, "ana")).toEqual({ employee: "ana", title: "Trip" });
    });

    test("accepts the longest title, without counting the spaces around it", () => {
      const title = "é".repeat(200);
      expect(parseNewReport({ title: ` ${title} ` }, "ana")).toEqual({ employee: "ana", title });
    });

    test.each([
      { name: "no title", body: {}, error: '"title" must be a non-empty string' },
      { name: "a blank title", body: { title: " " }, error: '"title" must be a non-empty string' },
      {
        name: "a title that is too long",
        body: { title: "a".repeat(201) },
        error: '"title" must have at most 200 characters',
      },
    ])("rejects $name", ({ body, error }) => {
      expect(() => parseNewReport(body, "ana")).toThrow(new RequestError(HttpStatus.BadRequest, error));
    });
  });

  describe("reportKey", () => {
    test("keys a report by its id", () => {
      expect(reportKey("42")).toEqual({ pk: "REPORT#42", sk: "META" });
    });
  });

  describe("expenseKey", () => {
    test("keeps the order of the file when sorted as text", () => {
      const keys = [10, 9, 2].map((line) => expenseKey("42", line).sk);
      expect(keys.toSorted()).toEqual(["EXPENSE#000002", "EXPENSE#000009", "EXPENSE#000010"]);
      expect(expenseKey("42", 2).pk).toBe(reportKey("42").pk);
    });
  });

  describe("toReportView", () => {
    const report = { ...reportKey("42"), id: "42", employee: "ana", status: "PENDING" };

    test("groups the items, without their keys or the task token", () => {
      const items = [
        { ...approvalKey("42"), taskToken: "secret" },
        { ...expenseKey("42", 2), line: 2 },
        { ...historyKey("42", "2026-12-23"), by: "luis" },
        report,
      ];
      expect(toReportView(items)).toEqual({
        id: "42",
        employee: "ana",
        status: "PENDING",
        expenses: [{ line: 2 }],
        history: [{ by: "luis" }],
      });
    });

    test("is undefined without a report", () => {
      expect(toReportView([])).toBeUndefined();
    });
  });

  describe("toReportItem", () => {
    test("adds the table keys to the report", () => {
      const report: Report = {
        id: "42",
        employee: "ana",
        title: "Trip",
        status: ReportStatus.AwaitingUpload,
        createdAt: "2026-12-23T00:00:00.000Z",
      };
      expect(toReportItem(report)).toEqual({ ...reportKey("42"), ...report });
    });
  });
});

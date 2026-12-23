import { describe, expect, test } from "vitest";
import { expenseKey, InvalidReportError, parseNewReport, reportKey, toReportItem } from "../../src/libs";
import { ReportStatus, type Report } from "../../src/types";

describe("reports", () => {
  describe("parseNewReport", () => {
    test("trims the text and drops unknown fields", () => {
      const body = JSON.stringify({ employee: " ana ", title: "Trip", status: "APPROVED" });
      expect(parseNewReport(body)).toEqual({ employee: "ana", title: "Trip" });
    });

    test.each([
      { name: "no body", body: undefined, error: "body must be valid JSON" },
      { name: "broken JSON", body: "{", error: "body must be valid JSON" },
      { name: "not an object", body: "null", error: "body must be a JSON object" },
      { name: "no employee", body: '{"title":"Trip"}', error: '"employee" must be a non-empty string' },
      { name: "blank title", body: '{"employee":"ana","title":" "}', error: '"title" must be a non-empty string' },
    ])("rejects $name", ({ body, error }) => {
      expect(() => parseNewReport(body)).toThrow(new InvalidReportError(error));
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

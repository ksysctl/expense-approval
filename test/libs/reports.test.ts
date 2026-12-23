import { describe, expect, test } from "vitest";
import { InvalidReportError, parseNewReport, toReportItem } from "../../src/libs/reports";
import { ReportStatus, type Report } from "../../src/types/report";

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

test("keys the table item by the report's id", () => {
  const report: Report = {
    id: "42",
    employee: "ana",
    title: "Trip",
    status: ReportStatus.AwaitingUpload,
    createdAt: "2026-12-23T00:00:00.000Z",
  };
  expect(toReportItem(report)).toEqual({ pk: "REPORT#42", sk: "META", ...report });
});

import { REPORT_SORT_KEY, type NewReport, type Report, type ReportItem } from "../types/report";

export class InvalidReportError extends Error {
  override readonly name = "InvalidReportError";
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

function requireText(source: Readonly<Record<string, unknown>>, field: keyof NewReport): string {
  const value = source[field];
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new InvalidReportError(`"${field}" must be a non-empty string`);
  return text;
}

export function parseNewReport(body: string | undefined): NewReport {
  const parsed = parseJson(body ?? "");
  if (!isRecord(parsed)) throw new InvalidReportError("body must be a JSON object");
  return { employee: requireText(parsed, "employee"), title: requireText(parsed, "title") };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new InvalidReportError("body must be valid JSON", { cause: err });
  }
}

export function toReportItem(report: Report): ReportItem {
  return { pk: `REPORT#${report.id}`, sk: REPORT_SORT_KEY, ...report };
}

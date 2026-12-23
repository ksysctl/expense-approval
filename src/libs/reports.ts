import {
  EXPENSE_SK_PREFIX,
  REPORT_PK_PREFIX,
  REPORT_SORT_KEY,
  type NewReport,
  type Report,
  type ReportItem,
} from "../types";
import { isRecord } from "./guards";

export class InvalidReportError extends Error {
  override readonly name = "InvalidReportError";
}

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new InvalidReportError("body must be valid JSON", { cause: err });
  }
};

const requireText = (source: Readonly<Record<string, unknown>>, field: keyof NewReport): string => {
  const value = source[field];
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new InvalidReportError(`"${field}" must be a non-empty string`);
  return text;
};

export const parseNewReport = (body: string | undefined): NewReport => {
  const parsed = parseJson(body ?? "");
  if (!isRecord(parsed)) throw new InvalidReportError("body must be a JSON object");
  return { employee: requireText(parsed, "employee"), title: requireText(parsed, "title") };
};

export const reportKey = (id: string): Pick<ReportItem, "pk" | "sk"> => ({
  pk: `${REPORT_PK_PREFIX}${id}`,
  sk: REPORT_SORT_KEY,
});

const LINE_DIGITS = 6;

/** Padded, so DynamoDB returns the expenses in the order of the file. */
export const expenseKey = (reportId: string, line: number): { readonly pk: string; readonly sk: string } => ({
  pk: reportKey(reportId).pk,
  sk: `${EXPENSE_SK_PREFIX}${String(line).padStart(LINE_DIGITS, "0")}`,
});

export const toReportItem = (report: Report): ReportItem => ({ ...reportKey(report.id), ...report });

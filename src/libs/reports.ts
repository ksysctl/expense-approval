import {
  APPROVAL_SORT_KEY,
  EXPENSE_SK_PREFIX,
  HISTORY_SK_PREFIX,
  REPORT_PK_PREFIX,
  REPORT_SORT_KEY,
  type NewReport,
  type Report,
  type ReportItem,
} from "../types";
import { requireText, type JsonObject } from "./http";

export interface ItemKey {
  readonly pk: ReportItem["pk"];
  readonly sk: string;
}

const LINE_DIGITS = 6;

export const parseNewReport = (body: JsonObject, employee: string): NewReport => ({
  employee,
  title: requireText(body, "title"),
});

export const reportKey = (id: string): Pick<ReportItem, "pk" | "sk"> => ({
  pk: `${REPORT_PK_PREFIX}${id}`,
  sk: REPORT_SORT_KEY,
});

/** Padded, so DynamoDB returns the expenses in the order of the file. */
export const expenseKey = (reportId: string, line: number): ItemKey => ({
  pk: reportKey(reportId).pk,
  sk: `${EXPENSE_SK_PREFIX}${String(line).padStart(LINE_DIGITS, "0")}`,
});

/** The item exists only while the report waits for a manager. */
export const approvalKey = (reportId: string): ItemKey => ({ pk: reportKey(reportId).pk, sk: APPROVAL_SORT_KEY });

export const historyKey = (reportId: string, at: string): ItemKey => ({
  pk: reportKey(reportId).pk,
  sk: `${HISTORY_SK_PREFIX}${at}`,
});

export const toReportItem = (report: Report): ReportItem => ({ ...reportKey(report.id), ...report });

export const withoutKeys = ({ pk: _pk, sk: _sk, ...item }: JsonObject): JsonObject => item;

/** Only known items: the approval item holds a token that must not leave the backend. */
export const toReportView = (items: readonly JsonObject[]): (JsonObject & Pick<Report, "employee">) | undefined => {
  const report = items.find(({ sk }) => sk === REPORT_SORT_KEY);
  const withPrefix = (prefix: string): readonly JsonObject[] =>
    items.filter(({ sk }) => String(sk).startsWith(prefix)).map(withoutKeys);
  return (
    report && {
      ...withoutKeys(report),
      employee: String(report.employee),
      expenses: withPrefix(EXPENSE_SK_PREFIX),
      history: withPrefix(HISTORY_SK_PREFIX),
    }
  );
};

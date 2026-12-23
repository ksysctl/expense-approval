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

/** The primary key of any item in the table. */
export interface ItemKey {
  readonly pk: ReportItem["pk"];
  readonly sk: string;
}

const LINE_DIGITS = 6;

/** Validates a new report. The employee comes from the token, never from the body. */
export const parseNewReport = (body: JsonObject, employee: string): NewReport => ({
  employee,
  title: requireText(body, "title"),
});

/** The key of the report itself. Its `pk` is shared by all items of the report. */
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

/** The key of a history entry. The time in it keeps the history in order. */
export const historyKey = (reportId: string, at: string): ItemKey => ({
  pk: reportKey(reportId).pk,
  sk: `${HISTORY_SK_PREFIX}${at}`,
});

/** Adds the table keys to a report. */
export const toReportItem = (report: Report): ReportItem => ({ ...reportKey(report.id), ...report });

/** Removes the table keys, which callers of the API have no use for. */
export const withoutKeys = ({ pk: _pk, sk: _sk, ...item }: JsonObject): JsonObject => item;

/** Only known items: the approval item holds a token that must not leave the backend. */
export const toReportView = (items: readonly JsonObject[]): (JsonObject & Pick<Report, "employee">) | undefined => {
  const report = items.find(({ sk }) => sk === REPORT_SORT_KEY);
  /** The items of one kind, such as expenses, told apart by the start of `sk`. */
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

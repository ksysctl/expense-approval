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

// Keeps the item far below the 400 KB of DynamoDB, also after the review adds its errors.
const MAX_TITLE_LENGTH = 200;

/**
 * Validates a new report. The employee comes from the token, never from the body.
 *
 * @param {JsonObject} body - The request body.
 * @param {string} employee - The username from the token.
 * @returns {NewReport} The checked report.
 * @throws {RequestError} A 400 if there is no title, or it is too long.
 */
export const parseNewReport = (body: JsonObject, employee: string): NewReport => ({
  employee,
  title: requireText(body, "title", MAX_TITLE_LENGTH),
});

/**
 * The key of the report itself. Its `pk` is shared by all items of the report.
 *
 * @param {string} id - The report's id.
 * @returns {Pick<ReportItem, "pk" | "sk">} The key.
 */
export const reportKey = (id: string): Pick<ReportItem, "pk" | "sk"> => ({
  pk: `${REPORT_PK_PREFIX}${id}`,
  sk: REPORT_SORT_KEY,
});

/**
 * The reverse of the `pk` that `reportKey` makes.
 *
 * @param {string} pk - The `pk` of any item of the report.
 * @returns {string} The report's id.
 */
export const reportIdFromPk = (pk: string): string => pk.slice(REPORT_PK_PREFIX.length);

/**
 * Padded, so DynamoDB returns the expenses in the order of the file.
 *
 * @param {string} reportId - The report's id.
 * @param {number} line - The expense's line in the CSV.
 * @returns {ItemKey} The key.
 */
export const expenseKey = (reportId: string, line: number): ItemKey => ({
  pk: reportKey(reportId).pk,
  sk: `${EXPENSE_SK_PREFIX}${String(line).padStart(LINE_DIGITS, "0")}`,
});

/**
 * The item exists only while the report waits for a manager.
 *
 * @param {string} reportId - The report's id.
 * @returns {ItemKey} The key.
 */
export const approvalKey = (reportId: string): ItemKey => ({
  pk: reportKey(reportId).pk,
  sk: APPROVAL_SORT_KEY,
});

/**
 * The key of a history entry. The time in it keeps the history in order.
 *
 * @param {string} reportId - The report's id.
 * @param {string} at - When it happened, as an ISO time.
 * @returns {ItemKey} The key.
 */
export const historyKey = (reportId: string, at: string): ItemKey => ({
  pk: reportKey(reportId).pk,
  sk: `${HISTORY_SK_PREFIX}${at}`,
});

/**
 * Adds the table keys to a report.
 *
 * @param {Report} report - The report to save.
 * @returns {ReportItem} The item for the table.
 */
export const toReportItem = (report: Report): ReportItem => ({
  ...reportKey(report.id),
  ...report,
});

/**
 * Removes the table keys, which callers of the API have no use for.
 *
 * @param {JsonObject} item - An item from the table.
 * @returns {JsonObject} The item without `pk` and `sk`.
 */
export const withoutKeys = ({ pk: _pk, sk: _sk, ...item }: JsonObject): JsonObject => item;

/**
 * Only known items: the approval item holds a token that must not leave the backend.
 *
 * @param {readonly JsonObject[]} items - All items of one report.
 * @returns {(JsonObject & Pick<Report, "employee">) | undefined} The report with its expenses and
 *   history, or `undefined` if there is no report.
 */
export const toReportView = (items: readonly JsonObject[]): (JsonObject & Pick<Report, "employee">) | undefined => {
  const report = items.find(({ sk }) => sk === REPORT_SORT_KEY);
  /**
   * The items of one kind, such as expenses, told apart by the start of `sk`.
   *
   * @param {string} prefix - How `sk` starts for that kind.
   * @returns {readonly JsonObject[]} The matching items, without their keys.
   */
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

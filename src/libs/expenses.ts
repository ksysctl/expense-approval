import { CsvError, parse } from "csv-parse/sync";
import {
  EXPENSE_COLUMNS,
  type ExpenseCheck,
  type ExpenseRow,
  type InvalidInput,
  type ParsedCsv,
  type ReviewSummary,
} from "../types";

// A result is saved in one DynamoDB transaction, which holds 100 items: the report and these.
export const MAX_EXPENSES = 99;

// The rows travel through the workflow as JSON, and Step Functions allows 256 KiB for its whole state.
// This leaves room for what the checks add to each row, and for the 32 KB cause of a failed step.
// The size of the file says too little: a control character takes 1 byte there, and 6 in JSON.
const MAX_REVIEW_BYTES = 200_000;

// Some messages of the CSV parser quote a whole field, which can be as long as the file.
const MAX_CSV_ERROR_LENGTH = 500;

const CENTS_PER_DOLLAR = 100;
const ISO_DATE_LENGTH = "YYYY-MM-DD".length;

// Dollars with up to 7 digits, and optionally 1 or 2 decimals. No sign, currency or thousands
// separator. Matches "25", "25.5" and "25.50"; rejects "-1", "$25", "1,000" and "1.234".
// https://regex101.com/?flavor=javascript&regex=%5E%5Cd%7B1%2C7%7D%28%5C.%5Cd%7B1%2C2%7D%29%3F%24&flags=gm&testString=25%0A25.5%0A25.50%0A-1%0A%2425%0A1%2C000%0A1.234
const AMOUNT_PATTERN = /^\d{1,7}(\.\d{1,2})?$/;

/**
 * Builds the result for input that breaks the rules.
 *
 * @param {...string} errors - What to tell the employee, one text for each problem.
 * @returns {InvalidInput} The `invalid` variant that all the checks share.
 */
const invalid = (...errors: readonly string[]): InvalidInput => ({ kind: "invalid", errors });

/**
 * Each record starts with its line number in the file, for the error messages.
 *
 * @param {string} text - The content of the CSV file.
 * @returns {ReadonlyArray<readonly string[]>} The records with the header first, each one with its
 *   line number and fields.
 * @throws {CsvError} If the text is not a CSV.
 */
const readRecords = (text: string): ReadonlyArray<readonly string[]> =>
  parse(text, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    on_record: (fields, { lines }) => [String(lines), ...fields],
  });

/**
 * Names the fields of a record. A missing field becomes empty text, which the checks reject.
 *
 * @param {readonly string[]} record - The line number, and the fields in the order of the header.
 * @returns {ExpenseRow} The row, not checked yet.
 */
const toRow = (record: readonly string[]): ExpenseRow => {
  const [line, date = "", category = "", description = "", amount = ""] = record;

  return { line: Number(line), date, category, description, amount };
};

/**
 * Reads the CSV and checks its shape. `checkExpense` checks the values of each line.
 *
 * @param {string} text - The content of the CSV file.
 * @returns {ParsedCsv} The rows, or the first problem with the file.
 * @throws {Error} Only for failures that are not the file's fault.
 */
export const parseExpenseCsv = (text: string): ParsedCsv => {
  try {
    const [header, ...records] = readRecords(text);

    if (header?.slice(1).join() !== EXPENSE_COLUMNS.join()) {
      return invalid(`the first line must be "${EXPENSE_COLUMNS.join()}"`);
    }
    if (!records.length) return invalid("the file has no expenses");
    if (records.length > MAX_EXPENSES) {
      return invalid(`the file has ${records.length} expenses, and the limit is ${MAX_EXPENSES}`);
    }

    const rows = records.map(toRow);
    const bytes = Buffer.byteLength(JSON.stringify(rows));

    if (bytes > MAX_REVIEW_BYTES) {
      return invalid(`the expenses take ${bytes} bytes as JSON, and the limit is ${MAX_REVIEW_BYTES}`);
    }

    return { kind: "valid", rows };
  } catch (err) {
    // The employee's mistake, not ours: a retry would fail in the same way.
    if (err instanceof CsvError) return invalid(err.message.slice(0, MAX_CSV_ERROR_LENGTH));

    throw err;
  }
};

/**
 * Accepts only real calendar dates written as `YYYY-MM-DD`.
 *
 * @param {string} text - The date to check.
 * @returns {boolean} Whether that day exists.
 */
const isDate = (text: string): boolean => {
  const date = new Date(`${text}T00:00:00Z`);

  // Comparing back rejects days that do not exist, which Date may move to the next month.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, ISO_DATE_LENGTH) === text;
};

/**
 * Converts dollars to whole cents.
 *
 * @param {string} amount - Dollars as the employee wrote them, such as `25.50`.
 * @returns {number} The cents, or 0 for bad text, because 0 is never a valid amount.
 */
const toCents = (amount: string): number =>
  AMOUNT_PATTERN.test(amount) ? Math.round(Number(amount) * CENTS_PER_DOLLAR) : 0;

/**
 * Checks one line against every rule, so the employee sees all its problems together.
 *
 * @param {ExpenseRow} row - One line of the CSV.
 * @returns {ExpenseCheck} The expense in cents, or every problem of the line.
 */
export const checkExpense = ({ amount, ...row }: ExpenseRow): ExpenseCheck => {
  const amountCents = toCents(amount);
  const rules: ReadonlyArray<readonly [passed: boolean, error: string]> = [
    [isDate(row.date), "date must be a real date like 2026-12-31"],
    // The parser keeps the spaces inside quotes, so a blank field can still have some.
    [Boolean(row.category.trim()), "category is empty"],
    [Boolean(row.description.trim()), "description is empty"],
    [amountCents > 0, "amount must be more than 0, like 25.50"],
  ];
  const errors = rules.filter(([passed]) => !passed).map(([, error]) => `line ${row.line}: ${error}`);

  if (errors.length) return invalid(...errors);

  return {
    kind: "valid",
    expense: { ...row, amountCents },
  };
};

/**
 * One invalid line rejects the whole report, so its employee gets every error at once.
 *
 * @param {readonly ExpenseCheck[]} checks - The checks of all lines, in the order of the file.
 * @returns {ReviewSummary} The expenses with their total, or every error.
 */
export const summarizeChecks = (checks: readonly ExpenseCheck[]): ReviewSummary => {
  const errors = checks.flatMap((check) => (check.kind === "invalid" ? check.errors : []));

  if (errors.length) return invalid(...errors);

  const expenses = checks.flatMap((check) => (check.kind === "valid" ? [check.expense] : []));

  return {
    kind: "valid",
    expenses,
    totalCents: expenses.reduce((total, { amountCents }) => total + amountCents, 0),
  };
};

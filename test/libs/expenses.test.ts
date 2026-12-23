import { describe, expect, test } from "vitest";
import { checkExpense, MAX_EXPENSES, parseExpenseCsv, summarizeChecks } from "../../src/libs";
import type { Expense, ExpenseRow } from "../../src/types";

const HEADER = "date,category,description,amount";
const LINE = "2026-12-01,taxi,Airport,25.50";
const row: ExpenseRow = {
  line: 2,
  date: "2026-12-01",
  category: "taxi",
  description: "Airport",
  amount: "25.50",
};
const expense: Expense = {
  line: 2,
  date: "2026-12-01",
  category: "taxi",
  description: "Airport",
  amountCents: 2550,
};

describe("expenses", () => {
  describe("parseExpenseCsv", () => {
    test.each([
      { name: "a plain line", csv: `${HEADER}\n${LINE}`, rows: [row] },
      { name: "a file saved by Excel", csv: `\uFEFF${HEADER}\r\n${LINE}\r\n`, rows: [row] },
      {
        name: "a quoted comma",
        csv: `${HEADER}\n2026-12-01,taxi,"Airport, Lima",25.50`,
        rows: [{ ...row, description: "Airport, Lima" }],
      },
      {
        name: "line numbers after an empty line",
        csv: `${HEADER}\n\n${LINE}`,
        rows: [{ ...row, line: 3 }],
      },
    ])("reads $name", ({ csv, rows }) => {
      expect(parseExpenseCsv(csv)).toEqual({ kind: "valid", rows });
    });

    test.each([
      { name: "an empty file", csv: "", error: `the first line must be "${HEADER}"` },
      { name: "another header", csv: `date,amount\n${LINE}`, error: "Invalid Record Length" },
      { name: "a missing header", csv: LINE, error: `the first line must be "${HEADER}"` },
      { name: "a file with only the header", csv: HEADER, error: "the file has no expenses" },
      {
        name: "a line with a missing column",
        csv: `${HEADER}\n2026-12-01,taxi,25.50`,
        error: "on line 2",
      },
      {
        name: "too many expenses",
        csv: [HEADER, ...Array.from({ length: MAX_EXPENSES + 1 }, () => LINE)].join("\n"),
        error: "the file has 100 expenses, and the limit is 99",
      },
    ])("rejects $name", ({ csv, error }) => {
      expect(parseExpenseCsv(csv)).toEqual({
        kind: "invalid",
        errors: [expect.stringContaining(error)],
      });
    });
  });

  describe("checkExpense", () => {
    test.each([
      { amount: "25.50", amountCents: 2550 },
      { amount: "25", amountCents: 2500 },
      { amount: "0.01", amountCents: 1 },
      // 1.15 * 100 is 114.99999999999999 in floating point.
      { amount: "1.15", amountCents: 115 },
    ])("reads $amount as $amountCents cents", ({ amount, amountCents }) => {
      expect(checkExpense({ ...row, amount })).toEqual({
        kind: "valid",
        expense: { ...expense, amountCents },
      });
    });

    test.each([
      { change: { date: "2026-02-30" }, error: "date" },
      { change: { date: "01/12/2026" }, error: "date" },
      { change: { date: "" }, error: "date" },
      { change: { category: "" }, error: "category" },
      { change: { description: "" }, error: "description" },
      { change: { category: "   " }, error: "category" },
      { change: { description: "   " }, error: "description" },
      { change: { amount: "0" }, error: "amount" },
      { change: { amount: "-5" }, error: "amount" },
      { change: { amount: "1,000" }, error: "amount" },
      { change: { amount: "1.234" }, error: "amount" },
    ])("rejects $change", ({ change, error }) => {
      expect(checkExpense({ ...row, ...change })).toEqual({
        kind: "invalid",
        errors: [expect.stringContaining(`line 2: ${error}`)],
      });
    });
  });

  describe("size of the workflow's state", () => {
    const MAX_CSV_BYTES = 100_000;
    const STATE_LIMIT = 256 * 1024;
    // The cause of an error has up to 32,768 characters, and a failed step adds it to the state.
    const ERROR_CAUSE = 32 * 1024;

    /**
     * Fills a CSV up to the largest file that `parse-report` accepts.
     *
     * @param {string} text - What to repeat in the descriptions.
     * @param {number} count - How many expenses.
     * @param {string} [amount="25.50"] - The amount of each expense.
     * @returns {string} The CSV, less than one `text` per expense below the limit.
     */
    const fillCsv = (text: string, count: number, amount = "25.50"): string => {
      const overhead = `\n2026-12-01,taxi,"x",${amount}`.length;
      const room = Math.floor((MAX_CSV_BYTES - HEADER.length) / count) - overhead;
      const description = `x${text.repeat(Math.floor(room / Buffer.byteLength(text)))}`;

      return [HEADER, ...Array.from({ length: count }, () => `2026-12-01,taxi,"${description}",${amount}`)].join("\n");
    };

    /**
     * Runs the steps as the workflow does.
     *
     * @param {string} csv - The content of the file.
     * @returns {{ readonly kind: string; readonly largest: number }} The outcome, and the bytes of
     *   the largest state on the way.
     */
    const review = (csv: string): { readonly kind: string; readonly largest: number } => {
      const parsed = parseExpenseCsv(csv);
      const checks = parsed.kind === "valid" ? parsed.rows.map(checkExpense) : [parsed];
      const summary = summarizeChecks(checks);
      const sizes = [parsed, checks, summary].map((result) =>
        Buffer.byteLength(JSON.stringify({ reportId: crypto.randomUUID(), review: result })),
      );

      return { kind: summary.kind, largest: Math.max(...sizes) };
    };

    test.each([
      { name: "one long description", csv: fillCsv("a", 1), kind: "valid" },
      { name: "99 expenses", csv: fillCsv("a", 99), kind: "valid" },
      { name: "99 expenses with accents", csv: fillCsv("é", 99), kind: "valid" },
      { name: "99 expenses with emoji", csv: fillCsv("🧾", 99), kind: "valid" },
      { name: "99 expenses with escaped quotes", csv: fillCsv('""', 99), kind: "valid" },
      { name: "99 expenses with line breaks", csv: fillCsv("a\n", 99), kind: "valid" },
      { name: "control characters", csv: fillCsv("\u0001", 1), kind: "invalid" },
      {
        name: "control characters just below the limit",
        csv: fillCsv("aaaa\u0001", 1),
        kind: "valid",
      },
      { name: "99 bad amounts", csv: fillCsv("a", 99, "-1"), kind: "invalid" },
      {
        name: "99 lines with every problem",
        csv: [HEADER, ...Array.from({ length: 99 }, () => '" "," "," "," "')].join("\n"),
        kind: "invalid",
      },
      {
        name: "a parser error that quotes a long field",
        csv: `${HEADER}\n2026-12-01,taxi,${"\u0001".repeat(90_000)}"x",1`,
        kind: "invalid",
      },
    ])("fits with $name", ({ csv, kind }) => {
      expect(Buffer.byteLength(csv)).toBeLessThanOrEqual(MAX_CSV_BYTES);
      const { kind: outcome, largest } = review(csv);
      expect(outcome).toBe(kind);
      expect(largest).toBeLessThan(STATE_LIMIT - ERROR_CAUSE);
    });

    test("says why a file with many control characters is refused", () => {
      expect(parseExpenseCsv(fillCsv("\u0001", 1))).toEqual({
        kind: "invalid",
        errors: [expect.stringContaining("bytes as JSON, and the limit is 200000")],
      });
    });

    test("cuts a parser error that quotes a long field", () => {
      const parsed = parseExpenseCsv(`${HEADER}\n2026-12-01,taxi,${"a".repeat(90_000)}"x",1`);
      expect(parsed).toEqual({
        kind: "invalid",
        errors: [expect.stringContaining("Invalid Opening Quote")],
      });
      expect(JSON.stringify(parsed).length).toBeLessThan(1000);
    });
  });

  describe("summarizeChecks", () => {
    test("adds up valid expenses", () => {
      const checks = [
        { kind: "valid", expense },
        { kind: "valid", expense: { ...expense, line: 3 } },
      ] as const;
      expect(summarizeChecks(checks)).toEqual({
        kind: "valid",
        expenses: [expense, { ...expense, line: 3 }],
        totalCents: 5100,
      });
    });

    test("one invalid line rejects the report, with every error", () => {
      const checks = [
        { kind: "invalid", errors: ["a", "b"] },
        { kind: "valid", expense },
        { kind: "invalid", errors: ["c"] },
      ] as const;
      expect(summarizeChecks(checks)).toEqual({ kind: "invalid", errors: ["a", "b", "c"] });
    });
  });
});

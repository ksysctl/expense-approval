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

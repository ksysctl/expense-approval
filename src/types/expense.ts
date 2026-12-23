export const EXPENSE_COLUMNS = ["date", "category", "description", "amount"] as const;
export type ExpenseColumn = (typeof EXPENSE_COLUMNS)[number];

/** One line of the CSV, not checked yet. */
export interface ExpenseRow extends Readonly<Record<ExpenseColumn, string>> {
  readonly line: number;
}

/** A checked expense, as it is saved. */
export interface Expense extends Omit<ExpenseRow, "amount"> {
  /** Cents, because sums of decimal amounts are not exact in floating point. */
  readonly amountCents: number;
}

/** Input that breaks the rules: the variant that all the results below share. */
export interface InvalidInput {
  readonly kind: "invalid";
  /** What to tell the employee, one text for each problem. */
  readonly errors: readonly string[];
}

export type ExpenseCheck =
  | { readonly kind: "valid"; readonly expense: Expense }
  | InvalidInput;

export type ParsedCsv =
  | { readonly kind: "valid"; readonly rows: readonly ExpenseRow[] }
  | InvalidInput;

export type ReviewSummary =
  | { readonly kind: "valid"; readonly expenses: readonly Expense[]; readonly totalCents: number }
  | InvalidInput;

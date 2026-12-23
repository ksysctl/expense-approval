import { checkExpense, LocalHandler, type LogFields } from "../../libs";
import type { ExpenseCheck, ExpenseRow } from "../../types";

/** One line of the CSV, and the report it belongs to. The id is only for the logs. */
export interface CheckExpenseInput {
  readonly reportId: string;
  readonly row: ExpenseRow;
}

/** Workflow step: checks one expense. The Map state runs it for every line. */
class CheckExpense extends LocalHandler<CheckExpenseInput, ExpenseCheck> {
  /**
   * The report and the line in the CSV.
   *
   * @param {CheckExpenseInput} input - The step's input.
   * @returns {LogFields} The identifiers for the logs.
   */
  protected readonly readIds = ({ reportId, row }: CheckExpenseInput): LogFields => ({
    reportId,
    line: row.line,
  });

  /**
   * Checks the line.
   *
   * @param {CheckExpenseInput} input - The line of the CSV.
   * @returns {Promise<ExpenseCheck>} The expense in cents, or what is wrong with the line.
   */
  protected async run({ row }: CheckExpenseInput): Promise<ExpenseCheck> {
    return checkExpense(row);
  }
}

export const handler = new CheckExpense().handle;

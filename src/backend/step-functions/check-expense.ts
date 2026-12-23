import { checkExpense } from "../../libs";
import type { ExpenseCheck, ExpenseRow } from "../../types";

/**
 * Workflow step: checks one expense. The Map state runs it for every line.
 *
 * @param {ExpenseRow} row - One line of the CSV.
 * @returns {Promise<ExpenseCheck>} The expense in cents, or what is wrong with the line.
 */
export const handler = async (row: ExpenseRow): Promise<ExpenseCheck> => checkExpense(row);

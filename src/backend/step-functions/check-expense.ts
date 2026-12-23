import { checkExpense } from "../../libs";
import type { ExpenseCheck, ExpenseRow } from "../../types";

/** Workflow step: checks one expense. The Map state runs it for every line. */
export const handler = async (row: ExpenseRow): Promise<ExpenseCheck> => checkExpense(row);

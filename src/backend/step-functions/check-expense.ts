import { checkExpense } from "../../libs";
import type { ExpenseCheck, ExpenseRow } from "../../types";

export const handler = async (row: ExpenseRow): Promise<ExpenseCheck> => checkExpense(row);

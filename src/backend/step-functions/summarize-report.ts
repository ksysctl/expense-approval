import { summarizeChecks } from "../../libs";
import type { ExpenseCheck, ReviewSummary } from "../../types";

export const handler = async ({ checks }: { readonly checks: readonly ExpenseCheck[] }): Promise<ReviewSummary> =>
  summarizeChecks(checks);

import { summarizeChecks } from "../../libs";
import type { ExpenseCheck, ReviewSummary } from "../../types";

/** Workflow step: joins the checks of all lines into one result. */
export const handler = async ({ checks }: { readonly checks: readonly ExpenseCheck[] }): Promise<ReviewSummary> =>
  summarizeChecks(checks);

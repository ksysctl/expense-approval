import { summarizeChecks } from "../../libs";
import type { ExpenseCheck, ReviewSummary } from "../../types";

/**
 * Workflow step: joins the checks of all lines into one result.
 *
 * @param {{ readonly checks: readonly ExpenseCheck[] }} input - The checks of all lines.
 * @returns {Promise<ReviewSummary>} The expenses with their total, or every error.
 */
export const handler = async ({ checks }: { readonly checks: readonly ExpenseCheck[] }): Promise<ReviewSummary> =>
  summarizeChecks(checks);

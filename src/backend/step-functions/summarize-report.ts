import { LocalHandler, readStepIds, summarizeChecks } from "../../libs";
import type { ExpenseCheck, ReviewSummary } from "../../types";

/** The checks of all lines, and the report they belong to. The id is only for the logs. */
export interface SummarizeReportInput {
  readonly reportId: string;
  readonly checks: readonly ExpenseCheck[];
}

/** Workflow step: joins the checks of all lines into one result. */
class SummarizeReport extends LocalHandler<SummarizeReportInput, ReviewSummary> {
  protected readonly readIds = readStepIds;

  /**
   * Joins the checks.
   *
   * @param {SummarizeReportInput} input - The checks of all lines.
   * @returns {Promise<ReviewSummary>} The expenses with their total, or every error.
   */
  protected async run({ checks }: SummarizeReportInput): Promise<ReviewSummary> {
    return summarizeChecks(checks);
  }
}

export const handler = new SummarizeReport().handle;

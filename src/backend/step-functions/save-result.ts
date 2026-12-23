import { LocalHandler, readStepIds, ReportStore, requireEnv, type Logger } from "../../libs";
import type { ReportStatus, ReviewSummary } from "../../types";

/** What the workflow sends after the automatic checks. */
export interface SaveResultInput {
  readonly reportId: string;
  readonly status: ReportStatus;
  readonly summary: ReviewSummary;
}

// Read at startup, so a badly configured function fails before it takes a report.
const reports = new ReportStore(requireEnv("TABLE_NAME"));

/** Workflow step: saves the status with the expenses or the errors, all or nothing. */
class SaveResult extends LocalHandler<SaveResultInput, void> {
  protected readonly readIds = readStepIds;

  /**
   * Saves the result.
   *
   * @param {SaveResultInput} input - The report's id, its new status, and the result of the checks.
   * @param {Logger} logger - The logger of this invocation.
   */
  protected async run({ reportId, status, summary }: SaveResultInput, logger: Logger): Promise<void> {
    await reports.saveResult(reportId, status, summary);
    logger.info("result saved", {
      status,
      expenses: summary.kind === "valid" ? summary.expenses.length : 0,
    });
  }
}

export const handler = new SaveResult().handle;

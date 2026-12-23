import { LocalHandler, readStepIds, ReportStore, requireEnv, type Logger } from "../../libs";
import type { Decision } from "../../types";

/** What the workflow sends after a manager decided, or after the time limit. */
export interface SaveDecisionInput {
  readonly reportId: string;
  readonly decision: Decision;
}

// Read at startup, so a badly configured function fails before it takes a report.
const reports = new ReportStore(requireEnv("TABLE_NAME"));

/** Workflow step: saves the decision in the report and its history, and drops the used task token. */
class SaveDecision extends LocalHandler<SaveDecisionInput, void> {
  protected readonly readIds = readStepIds;

  /**
   * Saves the decision.
   *
   * @param {SaveDecisionInput} input - The report's id, and the decision to save.
   * @param {Logger} logger - The logger of this invocation.
   */
  protected async run({ reportId, decision }: SaveDecisionInput, logger: Logger): Promise<void> {
    await reports.saveDecision(reportId, decision);
    logger.info("decision saved", { status: decision.status, by: decision.by });
  }
}

export const handler = new SaveDecision().handle;

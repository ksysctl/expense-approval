import { LocalHandler, readStepIds, ReportStore, requireEnv, type Logger } from "../../libs";

/** What the workflow sends when it starts to wait for a manager. */
export interface RequestApprovalInput {
  readonly reportId: string;
  readonly taskToken: string;
}

// Read at startup, so a badly configured function fails before it takes a report.
const reports = new ReportStore(requireEnv("TABLE_NAME"));

/** The workflow waits until somebody sends this token back with a decision. */
class RequestApproval extends LocalHandler<RequestApprovalInput, void> {
  protected readonly readIds = readStepIds;

  /**
   * Saves the token.
   *
   * @param {RequestApprovalInput} input - The report's id, and the token that resumes the workflow.
   * @param {Logger} logger - The logger of this invocation.
   */
  protected async run({ reportId, taskToken }: RequestApprovalInput, logger: Logger): Promise<void> {
    await reports.saveTaskToken(reportId, taskToken);
    logger.info("waiting for a manager");
  }
}

export const handler = new RequestApproval().handle;

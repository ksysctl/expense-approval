import { ReportStatus } from "./report";

export const DECISION_STATUSES = [ReportStatus.Approved, ReportStatus.Rejected] as const;

/** The answer to a pending report. The history keeps it. */
export interface Decision {
  readonly status: (typeof DECISION_STATUSES)[number];
  /** The manager's username, or the workflow when nobody decided in time. */
  readonly by: string;
  readonly at: string;
  readonly comment?: string;
}

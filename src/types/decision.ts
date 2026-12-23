import { ReportStatus } from "./report";

export const DECISION_STATUSES = [ReportStatus.Approved, ReportStatus.Rejected] as const;

export interface Decision {
  readonly status: (typeof DECISION_STATUSES)[number];
  /** The manager's name as they gave it: nothing verifies it until the API has a login. */
  readonly by: string;
  readonly at: string;
  readonly comment?: string;
}

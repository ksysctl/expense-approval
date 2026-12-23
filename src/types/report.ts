export const ReportStatus = {
  AwaitingUpload: "AWAITING_UPLOAD",
  Uploaded: "UPLOADED",
  /** Waits for a manager. */
  Pending: "PENDING",
  Approved: "APPROVED",
  Rejected: "REJECTED",
  /** The review itself broke, which says nothing about the expenses. */
  Failed: "FAILED",
} as const;
export type ReportStatus = (typeof ReportStatus)[keyof typeof ReportStatus];

export const REPORT_PK_PREFIX = "REPORT#";
export const REPORT_SORT_KEY = "META";
export const EXPENSE_SK_PREFIX = "EXPENSE#";
export const HISTORY_SK_PREFIX = "HISTORY#";
export const APPROVAL_SORT_KEY = "APPROVAL";
export const STATUS_INDEX = "by-status";

/** What is known about a report before it is saved. */
export interface NewReport {
  readonly employee: string;
  readonly title: string;
}

/** A saved report, without the results of its review. */
export interface Report extends NewReport {
  readonly id: string;
  readonly status: ReportStatus;
  readonly createdAt: string;
}

/** Table item: every item of one report shares its `pk`; `sk` tells them apart. */
export interface ReportItem extends Report {
  readonly pk: `${typeof REPORT_PK_PREFIX}${string}`;
  readonly sk: typeof REPORT_SORT_KEY;
}

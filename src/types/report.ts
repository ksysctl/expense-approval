export const ReportStatus = { AwaitingUpload: "AWAITING_UPLOAD" } as const;
export type ReportStatus = (typeof ReportStatus)[keyof typeof ReportStatus];

export const REPORT_SORT_KEY = "META";

export interface NewReport {
  readonly employee: string;
  readonly title: string;
}

export interface Report extends NewReport {
  readonly id: string;
  readonly status: ReportStatus;
  readonly createdAt: string;
}

/** Table item: every item of one report shares its `pk`; `sk` tells them apart. */
export interface ReportItem extends Report {
  readonly pk: `REPORT#${string}`;
  readonly sk: typeof REPORT_SORT_KEY;
}

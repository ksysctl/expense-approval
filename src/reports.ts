export const ReportStatus = { AwaitingUpload: "AWAITING_UPLOAD" } as const;
export type ReportStatus = (typeof ReportStatus)[keyof typeof ReportStatus];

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

export class InvalidReportError extends Error {
  override readonly name = "InvalidReportError";
}

export const REPORT_SORT_KEY = "META";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

function requireText(source: Readonly<Record<string, unknown>>, field: keyof NewReport): string {
  const value = source[field];
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new InvalidReportError(`"${field}" must be a non-empty string`);
  return text;
}

export function parseNewReport(body: string | undefined): NewReport {
  const parsed = parseJson(body ?? "");
  if (!isRecord(parsed)) throw new InvalidReportError("body must be a JSON object");
  return { employee: requireText(parsed, "employee"), title: requireText(parsed, "title") };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new InvalidReportError("body must be valid JSON", { cause: err });
  }
}

export function toReportItem(report: Report): ReportItem {
  return { pk: `REPORT#${report.id}`, sk: REPORT_SORT_KEY, ...report };
}

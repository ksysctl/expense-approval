import { ReportStatus } from "../types";

/** How the page shows a status. The tone picks its color. */
interface StatusText {
  readonly label: string;
  readonly tone: "good" | "bad" | "wait";
}

const CENTS_PER_DOLLAR = 100;

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

export const STATUS_TEXT = {
  [ReportStatus.AwaitingUpload]: { label: "Waiting for the CSV", tone: "wait" },
  [ReportStatus.Uploaded]: { label: "Checking expenses", tone: "wait" },
  [ReportStatus.Pending]: { label: "Waiting for a manager", tone: "wait" },
  [ReportStatus.Approved]: { label: "Approved", tone: "good" },
  [ReportStatus.Rejected]: { label: "Rejected", tone: "bad" },
  [ReportStatus.Failed]: { label: "Could not be reviewed", tone: "bad" },
} as const satisfies Readonly<Record<ReportStatus, StatusText>>;

/** Shows cents as US dollars, such as `$25.50`. */
export const formatCents = (cents: number): string => dollars.format(cents / CENTS_PER_DOLLAR);

/** Shows an ISO time in the time zone of the browser. */
export const formatTime = (iso: string): string => dateTime.format(new Date(iso));

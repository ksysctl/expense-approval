import { HttpStatus, isRecord, ReportStatus, type Decision, type Expense, type NewReport, type Report } from "../types";

/** A report as the API lists it. It has a total or errors only after its review. */
export interface ReportSummary extends Report {
  readonly totalCents?: number;
  readonly errors?: readonly string[];
}

/** A report with everything the details page shows. */
export interface ReportView extends ReportSummary {
  readonly expenses: readonly Expense[];
  readonly history: readonly Decision[];
}

export type DecisionRequest = Pick<Decision, "status" | "comment">;

/** How the client reaches the API and the session. */
export interface ReportsClientOptions {
  readonly apiUrl: string;
  /** Read before every request, because the token can expire while the page is open. */
  readonly readToken: () => string | undefined;
  /** The API refused the token: it expired, or its user pool is gone. */
  readonly onRefusedToken: () => void;
}

/** The page's access to the API. Every method throws an error with a message for the person. */
export interface ReportsClient {
  /** Creates the report, uploads its CSV, and returns the report's id. */
  readonly submit: (report: Pick<NewReport, "title">, csv: Blob) => Promise<string>;
  /** Reads one report with its expenses and history. */
  readonly view: (id: string) => Promise<ReportView>;
  /** Lists the reports that wait for a manager. */
  readonly listPending: () => Promise<readonly ReportSummary[]>;
  /** Sends a manager's decision. The report's status changes a moment later. */
  readonly decide: (id: string, decision: DecisionRequest) => Promise<void>;
}

const STATUSES: readonly unknown[] = Object.values(ReportStatus);

/** Checks that the value is an object, and that all these fields are text. */
const hasTexts = (value: unknown, ...names: readonly string[]): value is Readonly<Record<string, unknown>> =>
  isRecord(value) && names.every((name) => typeof value[name] === "string");

/** Checks that the value is an array, and every item in it. */
const isListOf = <Item>(value: unknown, isItem: (item: unknown) => item is Item): value is readonly Item[] =>
  Array.isArray(value) && value.every(isItem);

/** Checks for text, in a form that `isListOf` accepts. */
const isText = (value: unknown): value is string => typeof value === "string";

/** Checks a report from the API's list. */
const isSummary = (value: unknown): value is ReportSummary =>
  hasTexts(value, "id", "employee", "title", "createdAt") &&
  STATUSES.includes(value.status) &&
  ["number", "undefined"].includes(typeof value.totalCents) &&
  (value.errors === undefined || isListOf(value.errors, isText));

/** Checks the fields of an expense that the page shows. */
const isExpense = (value: unknown): value is Expense =>
  hasTexts(value, "date", "category", "description") && typeof value.amountCents === "number";

/** Checks the fields of a decision that the page needs. */
const isDecision = (value: unknown): value is Decision => hasTexts(value, "status", "by", "at");

/** Checks a report from the API with its expenses and history. */
const isView = (value: unknown): value is ReportView =>
  isRecord(value) && isListOf(value.expenses, isExpense) && isListOf(value.history, isDecision) && isSummary(value);

/** The error for an answer without the expected shape. */
const unexpected = (): Error => new Error("The server sent an unexpected answer.");

/** Fetches, and explains a network failure in words that help the person. */
const fetchFromApi = async (url: string, options: RequestInit): Promise<Response> => {
  try {
    return await fetch(url, options);
  } catch (err) {
    // MiniStack refuses a token without CORS headers, so the browser hides that answer, and it
    // looks the same as no connection.
    throw new Error("The server did not answer. Try again, or sign out and in again.", { cause: err });
  }
};

/** Creates the client, which checks the shape of every answer before the page uses it. */
export const createReportsClient = ({ apiUrl, readToken, onRefusedToken }: ReportsClientOptions): ReportsClient => {
  /** Sends a request with the token: a POST if there is a body, or else a GET. */
  const request = async (path: string, body?: object): Promise<Readonly<Record<string, unknown>>> => {
    const authorization = `Bearer ${readToken() ?? ""}`;
    const response = await fetchFromApi(
      `${apiUrl}${path}`,
      body
        ? {
            method: "POST",
            headers: { authorization, "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : { headers: { authorization } },
    );
    if (response.status === HttpStatus.Unauthorized) {
      onRefusedToken();
      throw new Error("Your sign-in has expired. Reload the page to sign in again.");
    }
    const answer: unknown = await response.json();
    if (!isRecord(answer)) throw unexpected();
    if (!response.ok) throw new Error(typeof answer.error === "string" ? answer.error : "The server had a problem.");
    return answer;
  };

  return {
    submit: async (report, csv) => {
      const { id, uploadUrl } = await request("/reports", report);
      if (typeof id !== "string" || typeof uploadUrl !== "string") throw unexpected();
      const upload = await fetch(uploadUrl, { method: "PUT", body: csv });
      if (!upload.ok) throw new Error("The CSV could not be uploaded. Try again.");
      return id;
    },
    view: async (id) => {
      const report = await request(`/reports/${encodeURIComponent(id)}`);
      if (!isView(report)) throw unexpected();
      return report;
    },
    listPending: async () => {
      const { reports } = await request(`/reports?status=${ReportStatus.Pending}`);
      if (!isListOf(reports, isSummary)) throw unexpected();
      return reports;
    },
    decide: async (id, { status, comment }) => {
      await request(`/reports/${encodeURIComponent(id)}/decision`, { decision: status, comment });
    },
  };
};

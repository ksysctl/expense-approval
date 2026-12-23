import { HttpStatus, isRecord, ReportStatus, type Decision, type Expense, type NewReport, type Report } from "../types";

export interface ReportSummary extends Report {
  readonly totalCents?: number;
  readonly errors?: readonly string[];
}

export interface ReportView extends ReportSummary {
  readonly expenses: readonly Expense[];
  readonly history: readonly Decision[];
}

export type DecisionRequest = Pick<Decision, "status" | "comment">;

export interface ReportsClientOptions {
  readonly apiUrl: string;
  readonly readToken: () => string | undefined;
  /** The API refused the token: it expired, or its user pool is gone. */
  readonly onRefusedToken: () => void;
}

export interface ReportsClient {
  readonly submit: (report: Pick<NewReport, "title">, csv: Blob) => Promise<string>;
  readonly view: (id: string) => Promise<ReportView>;
  readonly listPending: () => Promise<readonly ReportSummary[]>;
  readonly decide: (id: string, decision: DecisionRequest) => Promise<void>;
}

const STATUSES: readonly unknown[] = Object.values(ReportStatus);

const hasTexts = (value: unknown, ...names: readonly string[]): value is Readonly<Record<string, unknown>> =>
  isRecord(value) && names.every((name) => typeof value[name] === "string");

const isListOf = <Item>(value: unknown, isItem: (item: unknown) => item is Item): value is readonly Item[] =>
  Array.isArray(value) && value.every(isItem);

const isText = (value: unknown): value is string => typeof value === "string";

const isSummary = (value: unknown): value is ReportSummary =>
  hasTexts(value, "id", "employee", "title", "createdAt") &&
  STATUSES.includes(value.status) &&
  ["number", "undefined"].includes(typeof value.totalCents) &&
  (value.errors === undefined || isListOf(value.errors, isText));

const isExpense = (value: unknown): value is Expense =>
  hasTexts(value, "date", "category", "description") && typeof value.amountCents === "number";

const isDecision = (value: unknown): value is Decision => hasTexts(value, "status", "by", "at");

const isView = (value: unknown): value is ReportView =>
  isRecord(value) && isListOf(value.expenses, isExpense) && isListOf(value.history, isDecision) && isSummary(value);

const unexpected = (): Error => new Error("The server sent an unexpected answer.");

const fetchFromApi = async (url: string, options: RequestInit): Promise<Response> => {
  try {
    return await fetch(url, options);
  } catch (err) {
    // MiniStack refuses a token without CORS headers, so the browser hides that answer, and it
    // looks the same as no connection.
    throw new Error("The server did not answer. Try again, or sign out and in again.", { cause: err });
  }
};

export const createReportsClient = ({ apiUrl, readToken, onRefusedToken }: ReportsClientOptions): ReportsClient => {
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

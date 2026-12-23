import {
  DECISION_STATUSES,
  HttpStatus,
  isRecord,
  ReportStatus,
  type Decision,
  type Expense,
  type NewReport,
  type Report,
} from "../types";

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

/** Some of the pending reports. */
export interface PendingPage {
  readonly reports: readonly ReportSummary[];
  /** Gets the next page. Missing on the last one. */
  readonly nextCursor?: string;
}

export type DecisionRequest = Pick<Decision, "status" | "comment">;

/** How the client reaches the API and the session. */
export interface ReportsClientOptions {
  readonly apiUrl: string;
  /**
   * Read before every request, because the token can expire while the page is open.
   *
   * @returns {string | undefined} The access token, or `undefined` when nobody is signed in.
   */
  readonly readToken: () => string | undefined;
  /** The API refused the token: it expired, or its user pool is gone. */
  readonly onRefusedToken: () => void;
}

/** The page's access to the API. Every method throws an error with a message for the person. */
export interface ReportsClient {
  /**
   * Creates the report, uploads its CSV, and returns the report's id.
   *
   * @param {Pick<NewReport, "title">} report - The report's title.
   * @param {Blob} csv - The file with the expenses.
   * @returns {Promise<string>} The new report's id.
   */
  readonly submit: (report: Pick<NewReport, "title">, csv: Blob) => Promise<string>;
  /**
   * Reads one report with its expenses and history.
   *
   * @param {string} id - The report's id.
   * @returns {Promise<ReportView>} The report as it is now.
   */
  readonly view: (id: string) => Promise<ReportView>;
  /**
   * Lists the reports that wait for a manager, one page at a time.
   *
   * @param {string} [cursor] - The `nextCursor` of the page before. Without it, the first page.
   * @returns {Promise<PendingPage>} The reports, oldest first, and the cursor for the next page.
   */
  readonly listPending: (cursor?: string) => Promise<PendingPage>;
  /**
   * Sends a manager's decision. The report's status changes a moment later.
   *
   * @param {string} id - The report's id.
   * @param {DecisionRequest} decision - The new status, and an optional comment.
   */
  readonly decide: (id: string, decision: DecisionRequest) => Promise<void>;
}

const STATUSES: readonly unknown[] = Object.values(ReportStatus);
const FINAL_STATUSES: readonly unknown[] = DECISION_STATUSES;

/**
 * Checks that the value is an object, and that all these fields are text.
 *
 * @param {unknown} value - Anything from the API.
 * @param {...string} names - The fields that must be text.
 * @returns {value is Readonly<Record<string, unknown>>} Whether all of them are.
 */
const hasTexts = (value: unknown, ...names: readonly string[]): value is Readonly<Record<string, unknown>> =>
  isRecord(value) && names.every((name) => typeof value[name] === "string");

/**
 * Checks that the value is an array, and every item in it.
 *
 * @template Item - What every item is, once checked.
 * @param {unknown} value - Anything from the API.
 * @param {(item: unknown) => item is Item} isItem - The check for one item.
 * @returns {value is readonly Item[]} Whether all items pass.
 */
const isListOf = <Item>(value: unknown, isItem: (item: unknown) => item is Item): value is readonly Item[] =>
  Array.isArray(value) && value.every(isItem);

/**
 * Checks for text, in a form that `isListOf` accepts.
 *
 * @param {unknown} value - Anything from the API.
 * @returns {value is string} Whether it is text.
 */
const isText = (value: unknown): value is string => typeof value === "string";

/**
 * Checks a report from the API's list.
 *
 * @param {unknown} value - Anything from the API.
 * @returns {value is ReportSummary} Whether the page can show it in a list.
 */
const isSummary = (value: unknown): value is ReportSummary =>
  hasTexts(value, "id", "employee", "title", "createdAt") &&
  STATUSES.includes(value.status) &&
  ["number", "undefined"].includes(typeof value.totalCents) &&
  (value.errors === undefined || isListOf(value.errors, isText));

/**
 * Checks an expense from the API.
 *
 * @param {unknown} value - Anything from the API.
 * @returns {value is Expense} Whether the page can show it as an expense.
 */
const isExpense = (value: unknown): value is Expense =>
  hasTexts(value, "date", "category", "description") &&
  typeof value.line === "number" &&
  typeof value.amountCents === "number";

/**
 * Checks a decision from the API. The page has a text for each known status, and only for those.
 *
 * @param {unknown} value - Anything from the API.
 * @returns {value is Decision} Whether the page can show it in the history.
 */
const isDecision = (value: unknown): value is Decision =>
  hasTexts(value, "by", "at") &&
  FINAL_STATUSES.includes(value.status) &&
  (value.comment === undefined || isText(value.comment));

/**
 * Checks a report from the API with its expenses and history.
 *
 * @param {unknown} value - Anything from the API.
 * @returns {value is ReportView} Whether the page can show all its details.
 */
const isView = (value: unknown): value is ReportView =>
  isRecord(value) && isListOf(value.expenses, isExpense) && isListOf(value.history, isDecision) && isSummary(value);

/**
 * The error for an answer without the expected shape.
 *
 * @returns {Error} The error, for the caller to throw.
 */
const unexpected = (): Error => new Error("The server sent an unexpected answer.");

/**
 * Fetches, and explains a network failure in words that help the person.
 *
 * @param {string} url - The full address.
 * @param {RequestInit} options - The method, headers and body.
 * @returns {Promise<Response>} The response, whatever its status.
 * @throws {Error} If there is no answer that the browser lets the page read.
 */
const fetchFromApi = async (url: string, options: RequestInit): Promise<Response> => {
  try {
    return await fetch(url, options);
  } catch (err) {
    // MiniStack refuses a token without CORS headers, so the browser hides that answer, and it
    // looks the same as no connection.
    throw new Error("The server did not answer. Try again, or sign out and in again.", { cause: err });
  }
};

/**
 * Creates the client, which checks the shape of every answer before the page uses it.
 *
 * @param {ReportsClientOptions} options - The API's address, and how to reach the session.
 * @returns {ReportsClient} The client.
 */
export const createReportsClient = ({ apiUrl, readToken, onRefusedToken }: ReportsClientOptions): ReportsClient => {
  /**
   * Sends a request with the token: a POST if there is a body, or else a GET.
   *
   * @param {string} path - The endpoint's path, with its query.
   * @param {object} [body] - Sent as JSON.
   * @returns {Promise<Readonly<Record<string, unknown>>>} The body of the answer, with fields that
   *   are not checked yet.
   * @throws {Error} If the API refuses the request, with a message for the person.
   */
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

      const upload = await fetch(uploadUrl, {
        method: "PUT",
        // Part of the URL's signature: S3 stores the first file, and never replaces it.
        headers: { "if-none-match": "*" },
        body: csv,
      });
      // A browser may repeat a PUT by itself when the connection drops. Only this page has the URL,
      // so a file that is already there is this one.
      const isStored = upload.ok || upload.status === HttpStatus.PreconditionFailed;

      if (!isStored) throw new Error("The CSV could not be uploaded. Try again.");

      return id;
    },
    view: async (id) => {
      const report = await request(`/reports/${encodeURIComponent(id)}`);

      if (!isView(report)) throw unexpected();

      return report;
    },
    listPending: async (cursor) => {
      const query = new URLSearchParams({
        status: ReportStatus.Pending,
        ...(cursor && { cursor }),
      });
      const { reports, nextCursor } = await request(`/reports?${query}`);

      if (!isListOf(reports, isSummary)) throw unexpected();
      if (nextCursor !== undefined && !isText(nextCursor)) throw unexpected();

      return { reports, nextCursor };
    },
    decide: async (id, { status, comment }) => {
      await request(`/reports/${encodeURIComponent(id)}/decision`, { decision: status, comment });
    },
  };
};

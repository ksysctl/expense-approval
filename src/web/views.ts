import { EXPENSE_COLUMNS, ReportStatus, type Decision, type Expense, type User } from "../types";
import type { PendingPage, ReportsClient, ReportSummary, ReportView } from "./api";
import { element, field, onSubmit } from "./dom";
import { formatCents, formatTime, STATUS_TEXT } from "./format";

const EXAMPLE_CSV = `${EXPENSE_COLUMNS.join()}\n2026-12-01,taxi,Airport,25.50\n2026-12-02,hotel,"Lima, 2 nights",310\n`;

// In the address, tells a page of the approvals from a report, whose id is in the same place.
export const NEXT_PAGE = "after";

/**
 * A table that scrolls sideways on its own, so a narrow screen does not break the page.
 *
 * @param {readonly string[]} headings - The column titles.
 * @param {ReadonlyArray<ReadonlyArray<Node | string>>} rows - The cells of each row, in the order
 *   of the titles.
 * @returns {HTMLElement} The table in its scrolling box.
 */
const table = (headings: readonly string[], rows: ReadonlyArray<ReadonlyArray<Node | string>>): HTMLElement => {
  /**
   * A cell of the table. The amount is always the last column, so that one is aligned as such.
   *
   * @param {"td" | "th"} tag - `th` for a title, `td` for a value.
   * @param {Node | string} content - What the cell shows.
   * @param {number} index - The column, counted from 0.
   * @returns {HTMLElement} The cell.
   */
  const cell = (tag: "td" | "th", content: Node | string, index: number): HTMLElement =>
    element(tag, { className: index === headings.length - 1 ? "amount" : "" }, content);

  return element(
    "div",
    { className: "scroll" },
    element(
      "table",
      {},
      element("thead", {}, element("tr", {}, ...headings.map((heading, index) => cell("th", heading, index)))),
      element(
        "tbody",
        {},
        ...rows.map((row) => element("tr", {}, ...row.map((content, index) => cell("td", content, index)))),
      ),
    ),
  );
};

/**
 * The cells of an expense, in the order of the table's headings.
 *
 * @param {Expense} expense - The expense to show.
 * @returns {readonly string[]} The text of each cell.
 */
const expenseRow = ({ date, category, description, amountCents }: Expense): readonly string[] => [
  date,
  category,
  description,
  formatCents(amountCents),
];

/**
 * One decision as a sentence: what, who, when and why.
 *
 * @param {Decision} decision - An entry of the report's history.
 * @returns {HTMLElement} The list item.
 */
const historyLine = ({ status, by, at, comment }: Decision): HTMLElement =>
  element("li", {}, `${STATUS_TEXT[status].label} by ${by}, ${formatTime(at)}${comment ? `: ${comment}` : ""}`);

/**
 * Everything about one report. Parts without content are left out.
 *
 * @param {ReportView} report - The report to show.
 * @returns {HTMLElement} The section for the page.
 */
export const reportDetails = (report: ReportView): HTMLElement => {
  const { title, employee, createdAt, status, totalCents, errors = [], expenses, history } = report;
  const { label, tone } = STATUS_TEXT[status];

  return element(
    "section",
    {},
    element("h1", {}, title),
    element(
      "div",
      { className: "card" },
      element("p", { className: `muted status ${tone}` }, label),
      totalCents !== undefined && element("p", { className: "muted" }, `Total: ${formatCents(totalCents)}`),
      element("p", { className: "muted" }, `Sent by ${employee}, ${formatTime(createdAt)}`),
    ),
    ...(errors.length
      ? [
          element("h2", {}, "Fix these problems and send a new report"),
          element("ul", {}, ...errors.map((error) => element("li", {}, error))),
        ]
      : []),
    ...(expenses.length
      ? [element("h2", {}, "Expenses"), table(["Date", "Category", "Description", "Amount"], expenses.map(expenseRow))]
      : []),
    ...(history.length
      ? [element("h2", {}, "Decision"), element("ul", {}, ...history.map(historyLine))]
      : []),
  );
};

/**
 * The view for people who are not signed in.
 *
 * @param {() => Promise<void>} signIn - Runs when the button is pressed.
 * @returns {HTMLElement} The section for the page.
 */
export const signInView = (signIn: () => Promise<void>): HTMLElement => {
  const message = element("p", { className: "error", role: "alert" });
  const form = element("form", {}, message, element("div", { className: "actions" }, element("button", {}, "Sign in")));
  onSubmit(form, message, signIn);

  return element("section", {}, element("h1", {}, "Sign in to continue"), form);
};

/**
 * The menu. Hiding the approvals from employees is only for clarity: the API checks the role.
 *
 * @param {User} user - Who is signed in.
 * @param {() => void} signOut - Runs when the sign-out button is pressed.
 * @returns {readonly Node[]} The links, the username and the button.
 */
export const menuItems = ({ name, isManager }: User, signOut: () => void): readonly Node[] => [
  element("a", { href: "#/new" }, "New report"),
  ...(isManager ? [element("a", { href: "#/approvals" }, "Approvals")] : []),
  element("span", { className: "muted" }, name),
  element("button", { type: "button", className: "secondary", onclick: signOut }, "Sign out"),
];

/**
 * The form for a new report. Calls `openReport` with its id after the upload.
 *
 * @param {ReportsClient} client - Sends the report to the API.
 * @param {(id: string) => void} openReport - Runs after the upload, with the report's id.
 * @returns {HTMLElement} The section for the page.
 */
export const newReportView = (client: ReportsClient, openReport: (id: string) => void): HTMLElement => {
  const title = element("input", { name: "title", required: true });
  const csv = element("input", {
    name: "csv",
    type: "file",
    accept: ".csv,text/csv",
    required: true,
  });
  const message = element("p", { className: "error", role: "alert" });
  const form = element(
    "form",
    {},
    field("Report title", title),
    field("Expenses (CSV)", csv),
    element(
      "p",
      { className: "muted" },
      `Columns: ${EXPENSE_COLUMNS.join(", ")}, in US dollars. `,
      element(
        "a",
        { href: `data:text/csv,${encodeURIComponent(EXAMPLE_CSV)}`, download: "expenses.csv" },
        "Download an example",
      ),
    ),
    message,
    element("div", { className: "actions" }, element("button", {}, "Send report")),
  );
  onSubmit(form, message, async () => {
    const [file] = csv.files ?? [];

    if (file) openReport(await client.submit({ title: title.value }, file));
  });

  return element("section", {}, element("h1", {}, "New report"), form);
};

/**
 * The cells of a pending report, with a link to decide on it.
 *
 * @param {ReportSummary} report - A report from the list.
 * @returns {ReadonlyArray<Node | string>} The content of each cell.
 */
const pendingRow = ({ id, title, employee, createdAt, totalCents = 0 }: ReportSummary): ReadonlyArray<Node | string> => [
  element("a", { href: `#/approvals/${id}` }, title),
  employee,
  formatTime(createdAt),
  formatCents(totalCents),
];

/**
 * One page of the reports that wait for a manager, with links to the first and the next page. The
 * browser's back button returns to the page before.
 *
 * @param {PendingPage} page - The pending reports, which may be none, also on a later page.
 * @param {boolean} isFirst - Whether the list starts here.
 * @returns {HTMLElement} The section for the page.
 */
export const approvalsView = ({ reports, nextCursor }: PendingPage, isFirst: boolean): HTMLElement =>
  element(
    "section",
    {},
    element("h1", {}, "Reports waiting for a manager"),
    reports.length
      ? table(["Report", "Employee", "Sent", "Total"], reports.map(pendingRow))
      : element(
          "p",
          { className: "muted" },
          isFirst && nextCursor === undefined
            ? "No reports are waiting. Reports over $500 appear here."
            : "No reports on this page.",
        ),
    (!isFirst || nextCursor !== undefined) &&
      element(
        "p",
        { className: "actions" },
        !isFirst && element("a", { href: "#/approvals" }, "First page"),
        nextCursor !== undefined &&
          element("a", { href: `#/approvals/${NEXT_PAGE}/${nextCursor}` }, "Next page"),
      ),
  );

/**
 * The form to approve or reject a report. Calls `onDecided` after the API accepts it.
 *
 * @param {ReportsClient} client - Sends the decision to the API.
 * @param {string} id - The report's id.
 * @param {() => void} onDecided - Runs after the API accepts the decision.
 * @returns {HTMLElement} The section for the page.
 */
export const decisionForm = (client: ReportsClient, id: string, onDecided: () => void): HTMLElement => {
  const comment = element("input", { name: "comment" });
  const message = element("p", { className: "error", role: "alert" });
  const form = element(
    "form",
    {},
    field("Comment (optional)", comment),
    message,
    element(
      "div",
      { className: "actions" },
      element("button", { value: ReportStatus.Approved }, "Approve"),
      element("button", { value: ReportStatus.Rejected, className: "secondary" }, "Reject"),
    ),
  );
  // Enter in the text field presses the form's first button, which would approve by accident.
  comment.addEventListener("keydown", (event) => {
    if (event.key === "Enter") event.preventDefault();
  });
  onSubmit(form, message, async (submitter) => {
    if (!(submitter instanceof HTMLButtonElement)) return;

    const status = submitter.value === ReportStatus.Approved ? ReportStatus.Approved : ReportStatus.Rejected;
    await client.decide(id, { status, comment: comment.value.trim() || undefined });
    onDecided();
  });

  return element("section", {}, element("h2", {}, "Your decision"), form);
};

/**
 * Shown instead of the form, because nobody may decide on their own report.
 *
 * @returns {HTMLElement} The paragraph for the page.
 */
export const ownReportNote = (): HTMLElement =>
  element("p", { className: "muted" }, "This is your own report, so another manager must decide.");

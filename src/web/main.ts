import { ReportStatus } from "../types";
import { createReportsClient, type ReportView } from "./api";
import { element, errorText } from "./dom";
import { clearSession, finishSignIn, readSession, signOut, startSignIn, type SignInConfig } from "./session";
import {
  approvalsView,
  decisionForm,
  menuItems,
  newReportView,
  NEXT_PAGE,
  ownReportNote,
  reportDetails,
  signInView,
} from "./views";

// scripts/publish-page.ts fills these in, because they are only known after a deploy.
declare const API_URL: string;
declare const LOGIN_URL: string;
declare const CLIENT_ID: string;

const POLL_MS = 2000;
const CAN_CHANGE: readonly ReportStatus[] = [
  ReportStatus.AwaitingUpload,
  ReportStatus.Uploaded,
  ReportStatus.Pending,
];

const SIGN_IN: SignInConfig = {
  loginUrl: LOGIN_URL,
  clientId: CLIENT_ID,
  pageUrl: `${location.origin}/`,
};

const client = createReportsClient({
  apiUrl: API_URL,
  readToken: () => readSession()?.token,
  onRefusedToken: clearSession,
});

/**
 * Replaces the content of the page.
 *
 * @param {...Node} nodes - The new content.
 */
const show = (...nodes: readonly Node[]): void => document.querySelector("#view")?.replaceChildren(...nodes);

/**
 * Tells if the person is still on the same view, after waiting for the API.
 *
 * @param {string} hash - The address of the view before the wait.
 * @returns {boolean} Whether it is still the address.
 */
const isOpen = (hash: string): boolean => location.hash === hash;

/**
 * Refreshes until the status is final or the person leaves.
 *
 * @param {string} id - The report's id.
 * @param {(report: ReportView) => void} onChange - Draws the report, only when its status is new.
 * @param {ReportStatus} [shownStatus] - The status that is on the page already.
 */
const followReport = async (
  id: string,
  onChange: (report: ReportView) => void,
  shownStatus?: ReportStatus,
): Promise<void> => {
  const { hash } = location;
  const report = await client.view(id);

  if (!isOpen(hash)) return;
  // Drawing the same report again would make screen readers read it again.
  if (report.status !== shownStatus) onChange(report);
  if (!CAN_CHANGE.includes(report.status)) return;

  await new Promise((resolve) => setTimeout(resolve, POLL_MS));

  if (isOpen(hash)) await followReport(id, onChange, report.status);
};

/**
 * Opens a report, and keeps it up to date.
 *
 * @param {string} id - The report's id.
 */
const showReport = (id: string): Promise<void> => followReport(id, (report) => show(reportDetails(report)));

/**
 * Opens a page of the reports that wait for a manager.
 *
 * @param {string} [cursor] - Where the page starts. Without it, the first page.
 */
const showApprovals = async (cursor?: string): Promise<void> => {
  const { hash } = location;
  const page = await client.listPending(cursor);

  if (isOpen(hash)) show(approvalsView(page, !cursor));
};

/**
 * Opens a report for a manager, with the form to decide on it if it is pending.
 *
 * @param {string} id - The report's id.
 */
const showDecision = async (id: string): Promise<void> => {
  const { hash } = location;
  const report = await client.view(id);

  if (!isOpen(hash)) return;

  /** Opens the report's own page, which follows its status. */
  const openReport = (): void => location.assign(`#/reports/${id}`);
  const isOwn = report.employee === readSession()?.user.name;
  const decision = isOwn ? ownReportNote() : decisionForm(client, id, openReport);
  // Not refreshed while it is open, or it would clear what the manager is typing.
  show(reportDetails(report), ...(report.status === ReportStatus.Pending ? [decision] : []));
};

/** Opens the form for a new report. */
const showNew = async (): Promise<void> => show(newReportView(client, (id) => location.assign(`#/reports/${id}`)));

const ROUTES: Readonly<Record<string, (id?: string, cursor?: string) => Promise<void>>> = {
  new: showNew,
  reports: (id) => (id ? showReport(id) : showNew()),
  approvals: (id, cursor) => (id && id !== NEXT_PAGE ? showDecision(id) : showApprovals(cursor)),
};

/** Opens the view with the sign-in button. */
const showSignIn = (): void =>
  show(signInView(async () => location.assign(await startSignIn(SIGN_IN, location.hash))));

/**
 * Shows what the address asks for, or the sign-in view when nobody is signed in.
 *
 * @returns {Promise<void>} Settles when the view is on the page. Errors are shown, not thrown.
 */
const openRoute = async (): Promise<void> => {
  const session = readSession();
  const items = session ? menuItems(session.user, () => location.assign(signOut(SIGN_IN))) : [];
  document.querySelector("#menu")?.replaceChildren(...items);

  if (!session) return showSignIn();

  const [, name = "", id, cursor] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach((link) => {
    if (link.getAttribute("href") === `#/${name || "new"}`) link.setAttribute("aria-current", "page");
  });

  try {
    await (ROUTES[name] ?? showNew)(id, cursor);
  } catch (err) {
    // The API refused the token, so signing in again is what helps.
    if (!readSession()) return openRoute();

    show(element("p", { className: "error" }, errorText(err)));
  }
};

/** Finishes the sign-in when Cognito just sent the person back. Otherwise does nothing. */
const returnFromSignIn = async (): Promise<void> => {
  const returned = new URLSearchParams(location.search);

  if (!returned.size) return;

  // The code works once, so it must not stay in the address for a reload.
  history.replaceState(null, "", "/");
  history.replaceState(null, "", `/${await finishSignIn(SIGN_IN, returned)}`);
};

window.addEventListener("hashchange", openRoute);

try {
  await returnFromSignIn();
  await openRoute();
} catch (err) {
  showSignIn();
  document.querySelector("#view [role=alert]")?.append(errorText(err));
}

import { ReportStatus } from "../types";
import { createReportsClient } from "./api";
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

/** One visit to a view. Work that finishes after the person left it can no longer change the page. */
interface Visit {
  /**
   * Tells if the person is still on this visit. Opening the same address again is another visit.
   *
   * @returns {boolean} Whether nothing else was opened since.
   */
  readonly isOpen: () => boolean;
  /**
   * Replaces the content of the page, unless the person left.
   *
   * @param {...Node} nodes - The new content.
   */
  readonly show: (...nodes: readonly Node[]) => void;
  /**
   * Opens a report's own page, unless the person left.
   *
   * @param {string} id - The report's id.
   */
  readonly openReport: (id: string) => void;
}

let visits = 0;

/**
 * Starts a visit to the current address, which ends the one before.
 *
 * @returns {Visit} The visit, for everything that its view does.
 */
const startVisit = (): Visit => {
  const { hash } = location;
  visits += 1;
  const visit = visits;
  /**
   * Compares the address too, because it changes a moment before the browser sends `hashchange`.
   *
   * @returns {boolean} Whether this is still the last visit.
   */
  const isOpen = (): boolean => visit === visits && location.hash === hash;

  return {
    isOpen,
    show: (...nodes) => {
      if (isOpen()) show(...nodes);
    },
    openReport: (id) => {
      if (isOpen()) location.assign(`#/reports/${id}`);
    },
  };
};

/**
 * Refreshes until the status is final or the person leaves.
 *
 * @param {Visit} visit - The visit to the report. The refreshing stops when it ends.
 * @param {string} id - The report's id.
 * @param {ReportStatus} [shownStatus] - The status that is on the page already.
 */
const followReport = async (
  visit: Visit,
  id: string,
  shownStatus?: ReportStatus,
): Promise<void> => {
  const report = await client.view(id);

  if (!visit.isOpen()) return;
  // Drawing the same report again would make screen readers read it again.
  if (report.status !== shownStatus) visit.show(reportDetails(report));
  if (!CAN_CHANGE.includes(report.status)) return;

  await new Promise((resolve) => setTimeout(resolve, POLL_MS));

  if (visit.isOpen()) await followReport(visit, id, report.status);
};

/**
 * Opens a page of the reports that wait for a manager.
 *
 * @param {Visit} visit - The visit to the list.
 * @param {string} [cursor] - Where the page starts. Without it, the first page.
 */
const showApprovals = async (visit: Visit, cursor?: string): Promise<void> =>
  visit.show(approvalsView(await client.listPending(cursor), !cursor));

/**
 * Opens a report for a manager, with the form to decide on it if it is pending.
 *
 * @param {Visit} visit - The visit to the decision.
 * @param {string} id - The report's id.
 */
const showDecision = async (visit: Visit, id: string): Promise<void> => {
  const report = await client.view(id);
  const isOwn = report.employee === readSession()?.user.name;
  const decision = isOwn ? ownReportNote() : decisionForm(client, id, () => visit.openReport(id));
  // Not refreshed while it is open, or it would clear what the manager is typing.
  visit.show(reportDetails(report), ...(report.status === ReportStatus.Pending ? [decision] : []));
};

/**
 * Opens the form for a new report.
 *
 * @param {Visit} visit - The visit to the form.
 */
const showNew = async (visit: Visit): Promise<void> => visit.show(newReportView(client, visit.openReport));

const ROUTES: Readonly<Record<string, (visit: Visit, id?: string, cursor?: string) => Promise<void>>> = {
  new: showNew,
  reports: (visit, id) => (id ? followReport(visit, id) : showNew(visit)),
  approvals: (visit, id, cursor) =>
    (id && id !== NEXT_PAGE ? showDecision(visit, id) : showApprovals(visit, cursor)),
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
  const visit = startVisit();
  const session = readSession();
  const items = session ? menuItems(session.user, () => location.assign(signOut(SIGN_IN))) : [];
  document.querySelector("#menu")?.replaceChildren(...items);

  if (!session) return showSignIn();

  const [, name = "", id, cursor] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach((link) => {
    if (link.getAttribute("href") === `#/${name || "new"}`) link.setAttribute("aria-current", "page");
  });

  try {
    await (ROUTES[name] ?? showNew)(visit, id, cursor);
  } catch (err) {
    if (!visit.isOpen()) return;
    // The API refused the token, so signing in again is what helps.
    if (!readSession()) return openRoute();

    visit.show(element("p", { className: "error" }, errorText(err)));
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

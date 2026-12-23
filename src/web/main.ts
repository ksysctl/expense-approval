import { ReportStatus } from "../types";
import { createReportsClient, type ReportView } from "./api";
import { element, errorText } from "./dom";
import { clearSession, finishSignIn, readSession, signOut, startSignIn, type SignInConfig } from "./session";
import {
  approvalsView,
  decisionForm,
  menuItems,
  newReportView,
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

const SIGN_IN: SignInConfig = { loginUrl: LOGIN_URL, clientId: CLIENT_ID, pageUrl: `${location.origin}/` };

const client = createReportsClient({
  apiUrl: API_URL,
  readToken: () => readSession()?.token,
  onRefusedToken: clearSession,
});

const show = (...nodes: readonly Node[]): void => document.querySelector("#view")?.replaceChildren(...nodes);

const isOpen = (hash: string): boolean => location.hash === hash;

/** Refreshes until the status is final or the person leaves. */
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

const showReport = (id: string): Promise<void> => followReport(id, (report) => show(reportDetails(report)));

const showApprovals = async (): Promise<void> => {
  const { hash } = location;
  const reports = await client.listPending();
  if (isOpen(hash)) show(approvalsView(reports));
};

const showDecision = async (id: string): Promise<void> => {
  const { hash } = location;
  const report = await client.view(id);
  if (!isOpen(hash)) return;
  const openReport = (): void => location.assign(`#/reports/${id}`);
  const isOwn = report.employee === readSession()?.user.name;
  const decision = isOwn ? ownReportNote() : decisionForm(client, id, openReport);
  // Not refreshed while it is open, or it would clear what the manager is typing.
  show(reportDetails(report), ...(report.status === ReportStatus.Pending ? [decision] : []));
};

const showNew = async (): Promise<void> => show(newReportView(client, (id) => location.assign(`#/reports/${id}`)));

const ROUTES: Readonly<Record<string, (id?: string) => Promise<void>>> = {
  new: showNew,
  reports: (id) => (id ? showReport(id) : showNew()),
  approvals: (id) => (id ? showDecision(id) : showApprovals()),
};

const showSignIn = (): void =>
  show(signInView(async () => location.assign(await startSignIn(SIGN_IN, location.hash))));

const openRoute = async (): Promise<void> => {
  const session = readSession();
  const items = session ? menuItems(session.user, () => location.assign(signOut(SIGN_IN))) : [];
  document.querySelector("#menu")?.replaceChildren(...items);
  if (!session) return showSignIn();
  const [, name = "", id] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach((link) => {
    if (link.getAttribute("href") === `#/${name || "new"}`) link.setAttribute("aria-current", "page");
  });
  try {
    await (ROUTES[name] ?? showNew)(id);
  } catch (err) {
    // The API refused the token, so signing in again is what helps.
    if (!readSession()) return openRoute();
    show(element("p", { className: "error" }, errorText(err)));
  }
};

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

import { ReportStatus } from "../types";
import { createReportsClient, type ReportView } from "./api";
import { element, errorText } from "./dom";
import { approvalsView, decisionForm, newReportView, reportDetails } from "./views";

// scripts/publish-page.ts fills this in, because the address is only known after a deploy.
declare const API_URL: string;

const POLL_MS = 2000;
const CAN_CHANGE: readonly ReportStatus[] = [
  ReportStatus.AwaitingUpload,
  ReportStatus.Uploaded,
  ReportStatus.Pending,
];

const client = createReportsClient(API_URL);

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
  // Not refreshed while it is open, or it would clear what the manager is typing.
  show(reportDetails(report), ...(report.status === ReportStatus.Pending ? [decisionForm(client, id, openReport)] : []));
};

const showNew = async (): Promise<void> => show(newReportView(client, (id) => location.assign(`#/reports/${id}`)));

const ROUTES: Readonly<Record<string, (id?: string) => Promise<void>>> = {
  new: showNew,
  reports: (id) => (id ? showReport(id) : showNew()),
  approvals: (id) => (id ? showDecision(id) : showApprovals()),
};

const openRoute = async (): Promise<void> => {
  const [, name = "", id] = location.hash.split("/");
  document.querySelectorAll("nav a").forEach((link) => {
    link.removeAttribute("aria-current");
    if (link.getAttribute("href") === `#/${name || "new"}`) link.setAttribute("aria-current", "page");
  });
  try {
    await (ROUTES[name] ?? showNew)(id);
  } catch (err) {
    show(element("p", { className: "error" }, errorText(err)));
  }
};

window.addEventListener("hashchange", openRoute);
await openRoute();

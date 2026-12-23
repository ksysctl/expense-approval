import { build } from "esbuild";
import { afterEach, assert, beforeEach, describe, expect, test, vi } from "vitest";
import { ReportStatus } from "../../src/types";
import { FakePage, type FakeElement } from "./fake-page";

const POLL_MS = 2000;
const CLAIMS = { username: "luis", exp: Date.now() / 1000 + 3600, "cognito:groups": ["managers"] };
const TOKEN = `header.${Buffer.from(JSON.stringify(CLAIMS)).toString("base64url")}.sig`;
const REPORT_URL = "https://api/reports/42";
const REPORT = {
  id: "42",
  employee: "ana",
  title: "Trip to Lima",
  createdAt: "2026-12-23T00:00:00.000Z",
  status: ReportStatus.Pending,
  expenses: [],
  history: [],
};

/**
 * Loads the page's script anew, on the form for a new report.
 *
 * @returns {Promise<FakePage>} The page, with the form open.
 */
const loadPage = async (): Promise<FakePage> => {
  const page = new FakePage(TOKEN);
  vi.resetModules();
  await import("../../src/web/main");

  return page;
};

/**
 * Finds the first element with this tag.
 *
 * @param {FakePage} page - The page.
 * @param {string} tag - The HTML tag.
 * @returns {FakeElement} The element. The test fails if there is none.
 */
const find = (page: FakePage, tag: string): FakeElement => {
  const [found] = page.view.querySelectorAll(tag);
  assert(found, `the page has no ${tag}`);

  return found;
};

/**
 * Fills in the form for a new report, and sends it. Its first request then waits for an answer.
 *
 * @param {FakePage} page - The page, with the form open.
 */
const sendReport = (page: FakePage): void => {
  const [title, csv] = page.view.querySelectorAll("input");
  assert(title && csv);
  title.value = "Trip to Lima";
  csv.files = [new Blob(["csv"])];
  find(page, "form").submit();
};

describe("page script", () => {
  // Server packages expect Node's globals, so the page would stop with an error on load.
  test("contains no installed packages", async () => {
    const { metafile } = await build({
      entryPoints: ["src/web/main.ts"],
      bundle: true,
      format: "esm",
      write: false,
      metafile: true,
    });
    expect(Object.keys(metafile.inputs).filter((path) => path.includes("node_modules"))).toEqual([]);
  });

  describe("navigation", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    test("polls once after report, new and the same report", async () => {
      const page = await loadPage();
      page.open("#/reports/42");
      await page.answer(REPORT);
      page.open("#/new");
      page.open("#/reports/42");
      await page.answer(REPORT);

      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(page.waiting()).toEqual([REPORT_URL]);

      await page.answer({ ...REPORT, status: ReportStatus.Approved });
      expect(page.view.text()).toContain("Approved");
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(page.waiting()).toEqual([]);
    });

    test("ignores the answer of an earlier visit to the same report", async () => {
      const page = await loadPage();
      page.open("#/reports/42");
      page.open("#/new");
      page.open("#/reports/42");

      await page.answer({ ...REPORT, title: "Old answer" });
      expect(page.view.text()).not.toContain("Old answer");
      await page.answer(REPORT);
      expect(page.view.text()).toContain("Trip to Lima");
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(page.waiting()).toEqual([REPORT_URL]);
    });

    test.each([
      { name: "report", hash: "#/reports/42", status: 500 },
      { name: "report, with an expired sign-in", hash: "#/reports/42", status: 401 },
      { name: "approvals", hash: "#/approvals", status: 500 },
      { name: "decision", hash: "#/approvals/42", status: 500 },
    ])("keeps the form when a late request fails: $name", async ({ hash, status }) => {
      const page = await loadPage();
      page.open(hash);
      page.open("#/new");
      const title = find(page, "input");
      title.value = "Half a ti";

      await page.answer({ error: "Too late" }, status);
      expect(find(page, "input")).toBe(title);
      expect(title.value).toBe("Half a ti");
      expect(page.view.text()).not.toContain("Too late");
    });

    test.each([
      { name: "the error", status: 500, text: "Broken" },
      { name: "the sign-in when it expired", status: 401, text: "Sign in to continue" },
    ])("shows $name while the view is open", async ({ status, text }) => {
      const page = await loadPage();
      page.open("#/reports/42");
      await page.answer({ error: "Broken" }, status);
      expect(page.view.text()).toContain(text);
    });

    test("opens the new report after the upload", async () => {
      const page = await loadPage();
      sendReport(page);
      await page.answer({ id: "42", uploadUrl: "https://upload" });
      await page.answer({});
      expect(page.location.hash).toBe("#/reports/42");
    });

    test.each([
      { name: "another view", hashes: ["#/approvals"] },
      { name: "another view and back", hashes: ["#/approvals", "#/new"] },
    ])("a late upload does not leave $name", async ({ hashes }) => {
      const page = await loadPage();
      sendReport(page);
      await page.answer({ id: "42", uploadUrl: "https://upload" });
      const [upload] = page.waiting();
      expect(upload).toBe("https://upload");
      hashes.forEach((hash) => page.open(hash));

      await page.answer({});
      expect(page.location.hash).toBe(hashes.at(-1));
    });

    test("a late upload does not undo a click whose event is still on its way", async () => {
      const page = await loadPage();
      sendReport(page);
      await page.answer({ id: "42", uploadUrl: "https://upload" });
      page.location.hash = "#/approvals";

      await page.answer({});
      expect(page.location.hash).toBe("#/approvals");
    });

    test.each([
      { name: "opens the report", leave: false, hash: "#/reports/42" },
      { name: "does not leave a newer view", leave: true, hash: "#/new" },
    ])("an accepted decision $name", async ({ leave, hash }) => {
      const page = await loadPage();
      page.open("#/approvals/42");
      await page.answer(REPORT);
      find(page, "form").submit(find(page, "button"));
      expect(page.waiting()).toEqual([`${REPORT_URL}/decision`]);

      if (leave) page.open("#/new");

      await page.answer({}, 202);
      expect(page.location.hash).toBe(hash);
    });
  });
});

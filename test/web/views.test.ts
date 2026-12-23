import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ReportStatus } from "../../src/types";
import type { ReportSummary } from "../../src/web/api";
import { approvalsView } from "../../src/web/views";

const REPORT: ReportSummary = {
  id: "42",
  employee: "ana",
  title: "Trip",
  createdAt: "2026-12-23T00:00:00.000Z",
  status: ReportStatus.Pending,
  totalCents: 90_000,
};

/** The little of an element that the views need, because the tests run without a browser. */
class FakeElement {
  readonly children: unknown[] = [];

  /**
   * Adds content.
   *
   * @param {...unknown} children - Elements or text.
   */
  append(...children: readonly unknown[]): void {
    this.children.push(...children);
  }
}

/**
 * The addresses of all the links in a view, in order.
 *
 * @param {unknown} node - The view, or a part of it.
 * @returns {readonly string[]} The addresses.
 */
const linksIn = (node: unknown): readonly string[] => {
  if (!(node instanceof FakeElement)) return [];

  return [...("href" in node ? [String(node.href)] : []), ...node.children.flatMap(linksIn)];
};

describe("approvalsView", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => new FakeElement() });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test.each([
    {
      name: "the only page",
      page: { reports: [REPORT] },
      isFirst: true,
      links: ["#/approvals/42"],
    },
    {
      name: "the first page",
      page: { reports: [REPORT], nextCursor: "abc" },
      isFirst: true,
      links: ["#/approvals/42", "#/approvals/after/abc"],
    },
    {
      name: "a page in the middle, which can be empty",
      page: { reports: [], nextCursor: "abc" },
      isFirst: false,
      links: ["#/approvals", "#/approvals/after/abc"],
    },
    {
      name: "the last page",
      page: { reports: [REPORT] },
      isFirst: false,
      links: ["#/approvals/42", "#/approvals"],
    },
  ])("links $name to the others", ({ page, isFirst, links }) => {
    expect(linksIn(approvalsView(page, isFirst))).toEqual(links);
  });
});

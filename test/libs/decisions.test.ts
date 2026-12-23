import { describe, expect, test } from "vitest";
import { parseDecision } from "../../src/libs";

const AT = "2026-12-23T10:00:00.000Z";

describe("parseDecision", () => {
  test.each([
    { body: { decision: "APPROVED", manager: "luis" }, decision: { status: "APPROVED", by: "luis", at: AT } },
    {
      body: { decision: "REJECTED", manager: "luis", comment: "no receipt" },
      decision: { status: "REJECTED", by: "luis", at: AT, comment: "no receipt" },
    },
  ])("reads $body", ({ body, decision }) => {
    expect(parseDecision(body, AT)).toEqual(decision);
  });

  test.each([
    { body: { manager: "luis" }, error: '"decision" must be one of: APPROVED, REJECTED' },
    { body: { decision: "PENDING", manager: "luis" }, error: '"decision" must be one of: APPROVED, REJECTED' },
    { body: { decision: "APPROVED" }, error: '"manager" must be a non-empty string' },
    { body: { decision: "APPROVED", manager: "luis", comment: 5 }, error: '"comment" must be a non-empty string' },
  ])("rejects $body", ({ body, error }) => {
    expect(() => parseDecision(body, AT)).toThrow(error);
  });
});

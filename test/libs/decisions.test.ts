import { describe, expect, test } from "vitest";
import { parseDecision } from "../../src/libs";

const MADE = { by: "luis", at: "2026-12-23T10:00:00.000Z" };

describe("parseDecision", () => {
  test.each([
    { body: { decision: "APPROVED" }, decision: { status: "APPROVED", ...MADE } },
    { body: { decision: "APPROVED", manager: "eva" }, decision: { status: "APPROVED", ...MADE } },
    {
      body: { decision: "REJECTED", comment: "no receipt" },
      decision: { status: "REJECTED", ...MADE, comment: "no receipt" },
    },
  ])("reads $body", ({ body, decision }) => {
    expect(parseDecision(body, MADE)).toEqual(decision);
  });

  test("accepts the longest comment", () => {
    const comment = "é".repeat(1000);
    expect(parseDecision({ decision: "APPROVED", comment }, MADE)).toMatchObject({ comment });
  });

  test("rejects a comment that is too long", () => {
    expect(() => parseDecision({ decision: "APPROVED", comment: "a".repeat(1001) }, MADE)).toThrow(
      '"comment" must have at most 1000 characters',
    );
  });

  test.each([
    { body: {}, error: '"decision" must be one of: APPROVED, REJECTED' },
    { body: { decision: "PENDING" }, error: '"decision" must be one of: APPROVED, REJECTED' },
    { body: { decision: "APPROVED", comment: 5 }, error: '"comment" must be a non-empty string' },
  ])("rejects $body", ({ body, error }) => {
    expect(() => parseDecision(body, MADE)).toThrow(error);
  });
});

import { describe, expect, test } from "vitest";
import { formatCents } from "../../src/web/format";

describe("formatCents", () => {
  test.each([
    { cents: 5, text: "$0.05" },
    { cents: 2550, text: "$25.50" },
    { cents: 123_456_789, text: "$1,234,567.89" },
  ])("writes $cents as $text", ({ cents, text }) => {
    expect(formatCents(cents)).toBe(text);
  });
});

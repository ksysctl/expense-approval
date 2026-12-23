import { afterEach, describe, expect, test, vi } from "vitest";
import { requireEnv } from "../../src/libs";

describe("requireEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test("returns the value", () => {
    vi.stubEnv("TABLE_NAME", "reports");
    expect(requireEnv("TABLE_NAME")).toBe("reports");
  });

  test.each([{ value: undefined }, { value: "" }])("throws when the value is $value", ({ value }) => {
    vi.stubEnv("TABLE_NAME", value);
    expect(() => requireEnv("TABLE_NAME")).toThrow("environment variable TABLE_NAME is not set");
  });
});

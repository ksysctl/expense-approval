import { afterEach, describe, expect, test, vi } from "vitest";
import { currentStage, resourceName, stackName } from "../../src/stack";

describe("naming", () => {
  describe("resourceName", () => {
    test.each([
      { name: "create-report", type: "post", expected: "ea-dev-create-report-post" },
      { name: "uploads", type: "queue", expected: "ea-dev-uploads-queue" },
      { name: "parse-report", type: "step", expected: "ea-dev-parse-report-step" },
      { name: "reports", type: "table", expected: "ea-dev-reports-table" },
    ] as const)("builds $expected", ({ name, type, expected }) => {
      expect(resourceName({ stage: "dev", name, type })).toBe(expected);
    });
  });

  describe("stackName", () => {
    test("contains the stage", () => {
      expect(stackName("prod")).toBe("ea-prod-expense-approval-stack");
    });
  });

  describe("currentStage", () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    test.each([
      { stage: undefined, expected: "dev" },
      { stage: "", expected: "dev" },
      { stage: "pr42", expected: "pr42" },
    ])("STAGE=$stage selects $expected", ({ stage, expected }) => {
      vi.stubEnv("STAGE", stage);
      expect(currentStage()).toBe(expected);
    });

    test.each(["Dev", "my-stage", "42", "elevenchars"])("rejects STAGE=%s", (stage) => {
      vi.stubEnv("STAGE", stage);
      expect(() => currentStage()).toThrow(`STAGE "${stage}"`);
    });
  });
});

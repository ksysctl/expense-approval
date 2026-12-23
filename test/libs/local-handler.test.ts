import { afterEach, describe, expect, test, vi } from "vitest";
import { LocalHandler, readStepIds } from "../../src/libs";
import { CONTEXT, readLogs } from "../backend/logs";

const error = new Error("table is down");

/** A step that always fails. */
class FailingStep extends LocalHandler<{ readonly reportId: string }, void> {
  protected readonly readIds = readStepIds;

  /**
   * Fails.
   *
   * @throws {Error} Always.
   */
  protected async run(): Promise<void> {
    throw error;
  }
}

describe("LocalHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("logs what the handler throws with the identifiers, and rethrows it", async () => {
    // On its own, as Lambda calls it.
    const { handle } = new FailingStep();

    await expect(handle({ reportId: "42" }, CONTEXT)).rejects.toBe(error);
    expect(readLogs()).toMatchObject([
      {
        level: "error",
        function: "test-function",
        requestId: "request-1",
        reportId: "42",
        error: { message: "table is down" },
      },
    ]);
  });
});

import { vi } from "vitest";
import type { InvocationContext } from "../../src/libs";

/** What Lambda passes to every handler next to the event. */
export const CONTEXT: InvocationContext = {
  awsRequestId: "request-1",
  functionName: "test-function",
};

// Also keeps the log lines out of the test report.
const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);

/**
 * Reads what the code under test logged since the last `vi.clearAllMocks`.
 *
 * @returns {readonly unknown[]} The parsed lines, oldest first.
 */
export const readLogs = (): readonly unknown[] => write.mock.calls.map(([line]) => JSON.parse(String(line)));

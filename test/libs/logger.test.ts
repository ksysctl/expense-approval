import { afterEach, describe, expect, test, vi } from "vitest";
import { Logger } from "../../src/libs";
import { readLogs } from "../backend/logs";

describe("logger", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe("Logger", () => {
    test("writes the time, level, message, identifiers and details", () => {
      new Logger({ requestId: "1" }).with({ reportId: "42" }).info("saved", { status: "PENDING" });

      expect(readLogs()).toEqual([
        {
          timestamp: expect.stringMatching("Z"),
          level: "info",
          message: "saved",
          requestId: "1",
          reportId: "42",
          status: "PENDING",
        },
      ]);
    });

    test("with leaves the original logger as it was", () => {
      const logger = new Logger({});
      logger.with({ reportId: "42" });
      logger.warn("refused");
      expect(readLogs()[0]).not.toHaveProperty("reportId");
    });

    test("logs an error with its stack on one line, without its cause", () => {
      new Logger({}).error("failed", new TypeError("line 1\nline 2", { cause: "secret" }));

      expect(readLogs()).toMatchObject([
        {
          level: "error",
          error: { name: "TypeError", message: "line 1\nline 2", stack: expect.any(String) },
        },
      ]);
      expect(JSON.stringify(readLogs())).not.toContain("secret");
    });
  });
});

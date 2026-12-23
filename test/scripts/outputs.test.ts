import { CloudFormationClient } from "@aws-sdk/client-cloudformation";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { StackOutput } from "../../src/stack";
import { deployedWith, missingStack } from "./deployed";

const send = vi.spyOn(CloudFormationClient.prototype, "send");

describe("outputs", () => {
  beforeEach(() => {
    // The module asks CloudFormation on import, so each test needs a new copy.
    vi.resetModules();
    vi.stubEnv("AWS_REGION", "us-east-1");
    vi.stubEnv("STAGE", "test");
    vi.stubEnv("AWS_ENDPOINT_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    send.mockReset();
  });

  test("reads the outputs of the stage's stack", async () => {
    send.mockImplementation(async () => deployedWith({ TableName: "reports" }));
    const { readOutput } = await import("../../scripts/outputs");

    expect(readOutput(StackOutput.TableName)).toBe("reports");
    expect(send.mock.calls[0]?.[0].input).toEqual({ StackName: "ea-test-expense-approval-stack" });
  });

  test("refuses an output that the stack does not have", async () => {
    send.mockImplementation(async () => deployedWith({ TableName: "reports" }));
    const { readOutput } = await import("../../scripts/outputs");

    expect(() => readOutput(StackOutput.WebBucket)).toThrow("has no output WebBucketName");
  });

  test("explains that the stack is not in this account and region", async () => {
    send.mockImplementation(async () => {
      throw missingStack();
    });

    await expect(import("../../scripts/outputs")).rejects.toThrow(
      "there is no ea-test-expense-approval-stack in this account and region",
    );
  });

  test("does not take another failure for a missing stack", async () => {
    send.mockImplementation(async () => {
      throw new Error("the token has expired");
    });

    await expect(import("../../scripts/outputs")).rejects.toThrow("the token has expired");
  });

  test.each([
    { endpoint: "", url: "https://api.example.com" },
    {
      endpoint: "http://127.0.0.1:4566",
      url: "http://127.0.0.1:4566/_aws/execute-api/a1/$default",
    },
  ])("finds the API with the endpoint '$endpoint'", async ({ endpoint, url }) => {
    vi.stubEnv("AWS_ENDPOINT_URL", endpoint);
    send.mockImplementation(async () => deployedWith({
      ApiId: "a1",
      ApiUrl: "https://api.example.com",
    }));
    const { apiUrl } = await import("../../scripts/outputs");

    expect(apiUrl()).toBe(url);
  });
});

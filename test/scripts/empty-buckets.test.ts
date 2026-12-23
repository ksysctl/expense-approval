import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloudFormationClient } from "@aws-sdk/client-cloudformation";
import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
// Also loads CDK before the tests: it is slow, and would count towards the time limit of the first.
import { StackOutput } from "../../src/stack";
import { deployedWith, missingStack } from "./deployed";

const describeStack = vi.spyOn(CloudFormationClient.prototype, "send");
const s3 = vi.spyOn(S3Client.prototype, "send");
const projectFolder = process.cwd();

/**
 * Runs the script, which does its work on import.
 *
 * @returns {Promise<unknown>} Settles when the script ends.
 */
const run = (): Promise<unknown> => {
  vi.resetModules();

  return import("../../scripts/empty-buckets");
};

/**
 * The buckets that lost objects.
 *
 * @returns {readonly unknown[]} Their names, in the order of the calls.
 */
const emptied = (): readonly unknown[] =>
  s3.mock.calls.flatMap(([command]) => (command instanceof DeleteObjectsCommand ? [command.input.Bucket] : []));

describe("empty-buckets", () => {
  beforeEach(() => {
    vi.stubEnv("AWS_REGION", "us-east-1");
    vi.stubEnv("STAGE", "test");
    s3.mockImplementation(async (command) =>
      command instanceof ListObjectsV2Command ? { Contents: [{ Key: "42.csv" }] } : {},
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    describeStack.mockReset();
    s3.mockReset();
    process.chdir(projectFolder);
  });

  test("follows the selected target when it alternates", async () => {
    describeStack.mockImplementation(async () => deployedWith({
      [StackOutput.UploadsBucket]: "local-uploads",
      [StackOutput.WebBucket]: "local-web",
    }));
    await run();
    expect(emptied()).toEqual(["local-uploads", "local-web"]);

    s3.mockClear();
    describeStack.mockImplementation(async () => deployedWith({
      [StackOutput.UploadsBucket]: "aws-uploads",
      [StackOutput.WebBucket]: "aws-web",
    }));
    await run();
    expect(emptied()).toEqual(["aws-uploads", "aws-web"]);
  });

  test("deletes nothing when only a stale file knows the stack", async () => {
    const folder = mkdtempSync(join(tmpdir(), "outputs-"));
    writeFileSync(
      join(folder, "cdk-outputs.test.json"),
      JSON.stringify({
        "ea-test-expense-approval-stack": {
          [StackOutput.UploadsBucket]: "old-uploads",
          [StackOutput.WebBucket]: "old-web",
        },
      }),
    );
    process.chdir(folder);
    describeStack.mockImplementation(async () => {
      throw missingStack();
    });

    await expect(run()).rejects.toThrow("there is no ea-test-expense-approval-stack");
    expect(s3).not.toHaveBeenCalled();
    process.chdir(projectFolder);
    rmSync(folder, { recursive: true });
  });

  test.each<Readonly<Record<string, string>>>([
    {},
    { [StackOutput.UploadsBucket]: "uploads" },
    { [StackOutput.WebBucket]: "web" },
  ])("deletes nothing when the stack only has the outputs %o", async (outputs) => {
    describeStack.mockImplementation(async () => deployedWith(outputs));

    await expect(run()).rejects.toThrow("has no output");
    expect(s3).not.toHaveBeenCalled();
  });
});

import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

/** What the stand-ins for `tsx` and `cdk` were called with, and how the script ended. */
interface Outcome {
  readonly status: number | null;
  readonly calls: string;
}

describe("destroy.sh", () => {
  let folder = "";

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "destroy-"));
    ["tsx", "cdk"].forEach((name) => {
      const file = join(folder, name);
      writeFileSync(
        file,
        `#!/bin/sh
echo "${name} $* region=$AWS_REGION profile=$AWS_PROFILE" >> "$CALLS"
[ "$FAILS" != "${name}" ]
`,
      );
      chmodSync(file, 0o755);
    });
  });

  afterEach(() => {
    rmSync(folder, { recursive: true });
  });

  /**
   * Runs the script with stand-ins, so it can never reach a real deployment.
   *
   * @param {Readonly<Record<string, string>>} [env={}] - More variables, such as `FAILS`.
   * @returns {Outcome} What was called, and the exit status.
   */
  const destroy = (env: Readonly<Record<string, string>> = {}): Outcome => {
    const calls = join(folder, "calls");
    const { status } = spawnSync("scripts/destroy.sh", {
      env: { PATH: `${folder}:/usr/bin:/bin`, CALLS: calls, TARGET: "aws", STAGE: "test", ...env },
    });

    return { status, calls: existsSync(calls) ? readFileSync(calls, "utf8") : "" };
  };

  test("empties the buckets first, also without an outputs file", () => {
    expect(destroy()).toEqual({
      status: 0,
      calls: "tsx scripts/empty-buckets.ts region= profile=\ncdk destroy --force region= profile=\n",
    });
  });

  test("keeps the stack when the buckets cannot be emptied", () => {
    const { status, calls } = destroy({ FAILS: "tsx" });

    expect(status).not.toBe(0);
    expect(calls).not.toContain("cdk");
  });

  test("gives the scripts and CDK the same region and profile", () => {
    const { calls } = destroy({ AWS_DEFAULT_REGION: "eu-west-1", AWS_DEFAULT_PROFILE: "work" });

    expect(calls.match(/region=eu-west-1 profile=work/g)).toHaveLength(2);
  });

  test("refuses the address of MiniStack for TARGET=aws", () => {
    expect(destroy({ AWS_ENDPOINT_URL: "http://127.0.0.1:4566" })).toEqual({
      status: 1,
      calls: "",
    });
  });
});

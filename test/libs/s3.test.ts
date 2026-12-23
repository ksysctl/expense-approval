import { afterEach, describe, expect, test, vi } from "vitest";
import { createS3Client } from "../../src/libs";

describe("createS3Client", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  test.each([
    { target: "AWS", endpoint: undefined, forcePathStyle: false },
    { target: "MiniStack", endpoint: "http://localhost:4566", forcePathStyle: true },
  ])("puts the bucket in the path on $target: $forcePathStyle", ({ endpoint, forcePathStyle }) => {
    vi.stubEnv("AWS_ENDPOINT_URL", endpoint);
    expect(createS3Client().config.forcePathStyle).toBe(forcePathStyle);
  });
});

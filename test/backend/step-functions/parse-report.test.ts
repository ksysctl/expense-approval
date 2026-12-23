import { Readable } from "node:stream";
import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, test, vi } from "vitest";
import { handler } from "../../../src/backend/step-functions/parse-report";
import { CONTEXT } from "../logs";

// The handler reads its environment on import, so this has to run first.
vi.hoisted(() => {
  Object.assign(process.env, { UPLOADS_BUCKET: "uploads", AWS_REGION: "us-east-1" });
});

const CSV = "date,category,description,amount\n2026-12-01,taxi,Airport,25.50";

const send = vi.spyOn(S3Client.prototype, "send");
const transformToString = vi.fn(async () => CSV);

describe("parse-report handler", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("reads the CSV of the report", async () => {
    send.mockImplementation(async () => ({
      ContentLength: CSV.length,
      Body: { transformToString },
    }));

    expect(await handler({ reportId: "42" }, CONTEXT)).toMatchObject({
      kind: "valid",
      rows: [{ line: 2, amount: "25.50" }],
    });
    expect(send.mock.calls[0]?.[0].input).toEqual({ Bucket: "uploads", Key: "42.csv" });
  });

  test("rejects a huge file without reading it", async () => {
    send.mockImplementation(async () => ({
      ContentLength: 100_001,
      Body: { transformToString },
    }));

    expect(await handler({ reportId: "42" }, CONTEXT)).toEqual({
      kind: "invalid",
      errors: ["the file is larger than 100000 bytes"],
    });
    expect(transformToString).not.toHaveBeenCalled();
  });

  test("closes the download of every huge file, so a warm Lambda keeps its connections", async () => {
    const bodies = Array.from({ length: 3 }, () => Readable.from(["x"]));
    bodies.forEach((Body) => send.mockImplementationOnce(async () => ({
      ContentLength: 100_001,
      Body,
    })));

    await Promise.all(bodies.map(() => handler({ reportId: "42" }, CONTEXT)));

    expect(bodies.map(({ destroyed }) => destroyed)).toEqual([true, true, true]);
  });
});

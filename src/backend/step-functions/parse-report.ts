import { GetObjectCommand } from "@aws-sdk/client-s3";
import { createS3Client, parseExpenseCsv, requireEnv, uploadKey } from "../../libs";
import type { ParsedCsv } from "../../types";

// Read at startup, so a badly configured function fails before it takes a report.
const UPLOADS_BUCKET = requireEnv("UPLOADS_BUCKET");

// Far more than the allowed number of expenses needs. A presigned URL cannot limit the size of
// an upload, so this keeps a huge file out of memory.
const MAX_CSV_BYTES = 100_000;

const s3 = createS3Client();

/**
 * Workflow step: reads the CSV. An invalid file is a result, not an error, so it is not retried.
 *
 * @param {{ readonly reportId: string }} input - The id of the uploaded report.
 * @returns {Promise<ParsedCsv>} The lines of the CSV, or why it cannot be read.
 */
export const handler = async ({ reportId }: { readonly reportId: string }): Promise<ParsedCsv> => {
  const { Body, ContentLength = 0 } = await s3.send(
    new GetObjectCommand({ Bucket: UPLOADS_BUCKET, Key: uploadKey(reportId) }),
  );

  if (ContentLength > MAX_CSV_BYTES) {
    return { kind: "invalid", errors: [`the file is larger than ${MAX_CSV_BYTES} bytes`] };
  }

  return parseExpenseCsv((await Body?.transformToString()) ?? "");
};

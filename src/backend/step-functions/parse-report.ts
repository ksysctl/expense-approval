import { Readable } from "node:stream";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import {
  createS3Client,
  LocalHandler,
  parseExpenseCsv,
  readStepIds,
  requireEnv,
  uploadKey,
  type Logger,
} from "../../libs";
import type { ParsedCsv } from "../../types";

// Read at startup, so a badly configured function fails before it takes a report.
const UPLOADS_BUCKET = requireEnv("UPLOADS_BUCKET");

// Far more than the allowed number of expenses needs. A presigned URL cannot limit the size of
// an upload, so this keeps a huge file out of memory.
const MAX_CSV_BYTES = 100_000;

const s3 = createS3Client();

/** What the workflow sends after an upload. */
export interface ParseReportInput {
  readonly reportId: string;
}

/** Workflow step: reads the CSV. An invalid file is a result, not an error, so it is not retried. */
class ParseReport extends LocalHandler<ParseReportInput, ParsedCsv> {
  protected readonly readIds = readStepIds;

  /**
   * Reads and parses the file.
   *
   * @param {ParseReportInput} input - The id of the uploaded report.
   * @param {Logger} logger - The logger of this invocation.
   * @returns {Promise<ParsedCsv>} The lines of the CSV, or why it cannot be read.
   */
  protected async run({ reportId }: ParseReportInput, logger: Logger): Promise<ParsedCsv> {
    const { Body, ContentLength = 0 } = await s3.send(
      new GetObjectCommand({ Bucket: UPLOADS_BUCKET, Key: uploadKey(reportId) }),
    );

    if (ContentLength > MAX_CSV_BYTES) {
      logger.warn("csv too large", { bytes: ContentLength });

      // An unread body keeps its connection open, and a warm Lambda would run out of them. Reading
      // it to the end would free it too, but only after downloading the huge file.
      if (Body instanceof Readable) Body.destroy();

      return { kind: "invalid", errors: [`the file is larger than ${MAX_CSV_BYTES} bytes`] };
    }

    const parsed = parseExpenseCsv((await Body?.transformToString()) ?? "");
    logger.info("csv parsed", { result: parsed.kind });

    return parsed;
  }
}

export const handler = new ParseReport().handle;

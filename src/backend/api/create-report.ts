import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import {
  ApiHandler,
  createS3Client,
  parseNewReport,
  readJsonBody,
  readUser,
  ReportStore,
  requireEnv,
  uploadKey,
  type ApiResult,
  type Logger,
  type SignedInEvent,
} from "../../libs";
import { HttpStatus, ReportStatus, type Report } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const reports = new ReportStore(requireEnv("TABLE_NAME"));
const UPLOADS_BUCKET = requireEnv("UPLOADS_BUCKET");

const UPLOAD_URL_SECONDS = 15 * 60;

const s3 = createS3Client();

/**
 * Lets the browser upload the CSV straight to S3, for a short time, to this key only, and once.
 *
 * @param {string} reportId - The id of the report that the CSV belongs to.
 * @returns {Promise<string>} A presigned URL that accepts one `PUT` of the CSV until it expires.
 */
const signUploadUrl = (reportId: string): Promise<string> =>
  getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: UPLOADS_BUCKET,
      Key: uploadKey(reportId),
      // S3 then refuses to replace the file, so the CSV that was reviewed stays the stored one. The
      // header is part of the signature, so S3 also refuses an upload that leaves it out.
      IfNoneMatch: "*",
    }),
    { expiresIn: UPLOAD_URL_SECONDS },
  );

type CreateReportEvent = Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded"> & SignedInEvent;

/** `POST /reports`: saves a new report, and returns it with the URL for its CSV. */
class CreateReport extends ApiHandler<CreateReportEvent> {
  /**
   * Answers the request.
   *
   * @param {CreateReportEvent} event - The request, with the title in its JSON body.
   * @param {Logger} logger - The logger of this invocation.
   * @returns {Promise<ApiResult>} What to answer.
   * @throws {RequestError} If the caller made a mistake.
   */
  protected async answer(event: CreateReportEvent, logger: Logger): Promise<ApiResult> {
    const report: Report = {
      id: randomUUID(),
      ...parseNewReport(readJsonBody(event), readUser(event).name),
      status: ReportStatus.AwaitingUpload,
      createdAt: new Date().toISOString(),
    };
    // Signed first: if signing fails, no report is left without a way to upload its CSV.
    const uploadUrl = await signUploadUrl(report.id);
    await reports.create(report);
    logger.info("report created", { reportId: report.id });

    return {
      status: HttpStatus.Created,
      body: { ...report, uploadUrl },
    };
  }
}

export const handler = new CreateReport().handle;

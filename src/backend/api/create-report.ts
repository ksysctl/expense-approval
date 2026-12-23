import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import {
  ApiHandler,
  createS3Client,
  parseNewReport,
  readJsonBody,
  readUser,
  requireEnv,
  toReportItem,
  uploadKey,
  type ApiResult,
  type Logger,
  type SignedInEvent,
} from "../../libs";
import { HttpStatus, ReportStatus, type Report } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");
const UPLOADS_BUCKET = requireEnv("UPLOADS_BUCKET");

const UPLOAD_URL_SECONDS = 15 * 60;

const client = DynamoDBDocumentClient.from(new DynamoDBClient());
const s3 = createS3Client();

/**
 * Lets the browser upload the CSV straight to S3, for a short time and to this key only.
 *
 * @param {string} reportId - The id of the report that the CSV belongs to.
 * @returns {Promise<string>} A presigned URL that accepts a `PUT` of the CSV until it expires.
 */
const signUploadUrl = (reportId: string): Promise<string> =>
  getSignedUrl(s3, new PutObjectCommand({ Bucket: UPLOADS_BUCKET, Key: uploadKey(reportId) }), {
    expiresIn: UPLOAD_URL_SECONDS,
  });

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
    await client.send(new PutCommand({ TableName: TABLE_NAME, Item: toReportItem(report) }));
    logger.info("report created", { reportId: report.id });

    return { status: HttpStatus.Created, body: { ...report, uploadUrl } };
  }
}

export const handler = new CreateReport().handle;

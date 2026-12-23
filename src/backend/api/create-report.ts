import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { InvalidReportError, parseNewReport, requireEnv, toReportItem, uploadKey } from "../../libs";
import { HttpStatus, ReportStatus, type Report } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");
const UPLOADS_BUCKET = requireEnv("UPLOADS_BUCKET");

const UPLOAD_URL_SECONDS = 15 * 60;

const client = DynamoDBDocumentClient.from(new DynamoDBClient());
const s3 = new S3Client({
  // By default the SDK signs the checksum of an empty body into the URL, and S3 then rejects the CSV.
  requestChecksumCalculation: "WHEN_REQUIRED",
  // Only set on MiniStack, which does not recognise the bucket in "bucket.localhost".
  forcePathStyle: Boolean(process.env.AWS_ENDPOINT_URL),
});

const respond = (statusCode: HttpStatus, body: object): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const signUploadUrl = (reportId: string): Promise<string> =>
  getSignedUrl(s3, new PutObjectCommand({ Bucket: UPLOADS_BUCKET, Key: uploadKey(reportId) }), {
    expiresIn: UPLOAD_URL_SECONDS,
  });

export const handler = async (
  event: Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded">,
): Promise<APIGatewayProxyStructuredResultV2> => {
  try {
    const body = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : event.body;
    const report: Report = {
      id: randomUUID(),
      ...parseNewReport(body),
      status: ReportStatus.AwaitingUpload,
      createdAt: new Date().toISOString(),
    };
    // Signed first: if signing fails, no report is left without a way to upload its CSV.
    const uploadUrl = await signUploadUrl(report.id);
    await client.send(new PutCommand({ TableName: TABLE_NAME, Item: toReportItem(report) }));
    return respond(HttpStatus.Created, { ...report, uploadUrl });
  } catch (err) {
    // Anything else is our fault: rethrow, so it is logged and returned as a 500.
    if (!(err instanceof InvalidReportError)) throw err;
    return respond(HttpStatus.BadRequest, { error: err.message });
  }
};

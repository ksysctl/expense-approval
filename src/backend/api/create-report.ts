import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { InvalidReportError, parseNewReport, requireEnv, toReportItem } from "../../libs";
import { HttpStatus, ReportStatus, type Report } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

const respond = (statusCode: HttpStatus, body: object): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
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
    await client.send(new PutCommand({ TableName: TABLE_NAME, Item: toReportItem(report) }));
    return respond(HttpStatus.Created, report);
  } catch (err) {
    // Anything else is our fault: rethrow, so it is logged and returned as a 500.
    if (!(err instanceof InvalidReportError)) throw err;
    return respond(HttpStatus.BadRequest, { error: err.message });
  }
};

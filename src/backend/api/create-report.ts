import { randomUUID } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { InvalidReportError, parseNewReport, toReportItem } from "../../libs/reports";
import { ReportStatus, type Report } from "../../types/report";

const HttpStatus = { Created: 201, BadRequest: 400 } as const;

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

function respond(statusCode: number, body: object): APIGatewayProxyStructuredResultV2 {
  return { statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

/** POST /reports: create a report that waits for its CSV. */
export async function handler(
  event: Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded">,
): Promise<APIGatewayProxyStructuredResultV2> {
  try {
    const body = event.isBase64Encoded ? Buffer.from(event.body ?? "", "base64").toString() : event.body;
    const report: Report = {
      id: randomUUID(),
      ...parseNewReport(body),
      status: ReportStatus.AwaitingUpload,
      createdAt: new Date().toISOString(),
    };
    await client.send(new PutCommand({ TableName: process.env.TABLE_NAME, Item: toReportItem(report) }));
    return respond(HttpStatus.Created, report);
  } catch (err) {
    // Anything else is our fault: rethrow, so it is logged and returned as a 500.
    if (!(err instanceof InvalidReportError)) throw err;
    return respond(HttpStatus.BadRequest, { error: err.message });
  }
}

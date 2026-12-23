import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { readUser, RequestError, requireEnv, requireManager, respond, withoutKeys, type SignedInEvent } from "../../libs";
import { HttpStatus, ReportStatus, STATUS_INDEX } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");

const MAX_REPORTS = 100;
const STATUSES = Object.values(ReportStatus);

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

/**
 * `GET /reports?status=`: lists the reports with one status, for managers only.
 *
 * @param {Pick<APIGatewayProxyEventV2, "queryStringParameters"> & SignedInEvent} event - The
 *   request, with the `status` in its query.
 * @returns {Promise<APIGatewayProxyStructuredResultV2>} The response for API Gateway, also for the
 *   caller's mistakes.
 */
export const handler = ({
  queryStringParameters,
  ...event
}: Pick<APIGatewayProxyEventV2, "queryStringParameters"> & SignedInEvent): Promise<APIGatewayProxyStructuredResultV2> =>
  respond(async () => {
    requireManager(readUser(event));
    const status = STATUSES.find((known) => known === queryStringParameters?.status);

    if (!status) throw new RequestError(HttpStatus.BadRequest, `"status" must be one of: ${STATUSES.join(", ")}`);

    // Oldest first, so those that waited longest are never the ones cut off by the limit.
    const { Items = [] } = await client.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        IndexName: STATUS_INDEX,
        KeyConditionExpression: "#status = :status",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":status": status },
        Limit: MAX_REPORTS,
      }),
    );

    return { status: HttpStatus.Ok, body: { reports: Items.map(withoutKeys) } };
  });

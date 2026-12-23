import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import {
  canView,
  readUser,
  reportKey,
  RequestError,
  requireEnv,
  respond,
  toReportView,
  type SignedInEvent,
} from "../../libs";
import { HttpStatus } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

/**
 * `GET /reports/{id}`: returns a report with its expenses and history, to its owner or a manager.
 *
 * @param {Pick<APIGatewayProxyEventV2, "pathParameters"> & SignedInEvent} event - The request, with
 *   the report's id in its path.
 * @returns {Promise<APIGatewayProxyStructuredResultV2>} The response for API Gateway, also for the
 *   caller's mistakes.
 */
export const handler = ({
  pathParameters,
  ...event
}: Pick<APIGatewayProxyEventV2, "pathParameters"> & SignedInEvent): Promise<APIGatewayProxyStructuredResultV2> =>
  respond(async () => {
    const user = readUser(event);
    // One page is enough: a report has at most 99 expenses, far below DynamoDB's 1 MB per page.
    const { Items = [] } = await client.send(
      new QueryCommand({
        TableName: TABLE_NAME,
        KeyConditionExpression: "pk = :pk",
        ExpressionAttributeValues: { ":pk": reportKey(pathParameters?.id ?? "").pk },
        ConsistentRead: true,
      }),
    );
    const report = toReportView(Items);

    // The same answer for another person's report, so nobody can find out which ones exist.
    if (!report || !canView(user, report)) throw new RequestError(HttpStatus.NotFound, "there is no such report");

    return { status: HttpStatus.Ok, body: report };
  });

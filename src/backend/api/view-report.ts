import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import {
  ApiHandler,
  canView,
  readUser,
  reportKey,
  RequestError,
  requireEnv,
  toReportView,
  type ApiResult,
  type SignedInEvent,
} from "../../libs";
import { HttpStatus } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

type ViewReportEvent = Pick<APIGatewayProxyEventV2, "pathParameters"> & SignedInEvent;

/** `GET /reports/{id}`: returns a report with its expenses and history, to its owner or a manager. */
class ViewReport extends ApiHandler<ViewReportEvent> {
  /**
   * Answers the request.
   *
   * @param {ViewReportEvent} event - The request, with the report's id in its path.
   * @returns {Promise<ApiResult>} What to answer.
   * @throws {RequestError} If the caller made a mistake.
   */
  protected async answer({ pathParameters, ...event }: ViewReportEvent): Promise<ApiResult> {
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
  }
}

export const handler = new ViewReport().handle;

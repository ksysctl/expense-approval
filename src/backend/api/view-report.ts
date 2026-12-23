import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { reportKey, RequestError, requireEnv, respond, toReportView } from "../../libs";
import { HttpStatus } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

export const handler = ({
  pathParameters,
}: Pick<APIGatewayProxyEventV2, "pathParameters">): Promise<APIGatewayProxyStructuredResultV2> =>
  respond(async () => {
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
    if (!report) throw new RequestError(HttpStatus.NotFound, "there is no such report");
    return { status: HttpStatus.Ok, body: report };
  });

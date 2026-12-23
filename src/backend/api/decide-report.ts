import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  InvalidToken,
  SendTaskSuccessCommand,
  SFNClient,
  TaskDoesNotExist,
  TaskTimedOut,
} from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import {
  approvalKey,
  parseDecision,
  readJsonBody,
  readUser,
  reportKey,
  RequestError,
  requireEnv,
  requireManager,
  respond,
  type ItemKey,
  type JsonObject,
  type SignedInEvent,
} from "../../libs";
import { HttpStatus, type Decision } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");

// How Step Functions says that the wait is over: another decision or the time limit came first.
const TASK_CLOSED_ERRORS = [InvalidToken, TaskDoesNotExist, TaskTimedOut] as const;

const client = DynamoDBDocumentClient.from(new DynamoDBClient());
const workflows = new SFNClient();

const readItem = async (Key: ItemKey): Promise<JsonObject | undefined> => {
  const { Item } = await client.send(new GetCommand({ TableName: TABLE_NAME, Key, ConsistentRead: true }));
  return Item;
};

const notWaiting = (cause?: unknown): RequestError =>
  new RequestError(HttpStatus.Conflict, "the report is not waiting for a decision", { cause });

const resumeWorkflow = async (taskToken: string, decision: Decision): Promise<void> => {
  try {
    await workflows.send(new SendTaskSuccessCommand({ taskToken, output: JSON.stringify(decision) }));
  } catch (err) {
    throw TASK_CLOSED_ERRORS.some((closed) => err instanceof closed) ? notWaiting(err) : err;
  }
};

export const handler = ({
  pathParameters,
  ...event
}: Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded" | "pathParameters"> &
  SignedInEvent): Promise<APIGatewayProxyStructuredResultV2> =>
  respond(async () => {
    const user = readUser(event);
    requireManager(user);
    const id = pathParameters?.id ?? "";
    const decision = parseDecision(readJsonBody(event), { by: user.name, at: new Date().toISOString() });
    const [report, approval] = await Promise.all([readItem(reportKey(id)), readItem(approvalKey(id))]);
    if (!report) throw new RequestError(HttpStatus.NotFound, "there is no such report");
    if (report.employee === user.name) {
      throw new RequestError(HttpStatus.Forbidden, "another manager must decide on your own report");
    }
    if (typeof approval?.taskToken !== "string") throw notWaiting();
    // Step Functions accepts a token once, so of two managers deciding together only one wins.
    await resumeWorkflow(approval.taskToken, decision);
    // The workflow saves the decision, so the report's status changes a moment after this.
    return { status: HttpStatus.Accepted, body: { id, ...decision } };
  });

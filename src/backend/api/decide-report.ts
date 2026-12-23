import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  InvalidToken,
  SendTaskSuccessCommand,
  SFNClient,
  TaskDoesNotExist,
  TaskTimedOut,
} from "@aws-sdk/client-sfn";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import {
  ApiHandler,
  approvalKey,
  parseDecision,
  readJsonBody,
  readUser,
  reportKey,
  RequestError,
  requireEnv,
  requireManager,
  type ApiResult,
  type ItemKey,
  type JsonObject,
  type Logger,
  type SignedInEvent,
} from "../../libs";
import { HttpStatus, type Decision } from "../../types";

// Read at startup, so a badly configured function fails before it accepts a request.
const TABLE_NAME = requireEnv("TABLE_NAME");

// How Step Functions says that the wait is over: another decision or the time limit came first.
const TASK_CLOSED_ERRORS = [InvalidToken, TaskDoesNotExist, TaskTimedOut] as const;

const client = DynamoDBDocumentClient.from(new DynamoDBClient());
const workflows = new SFNClient();

/**
 * Reads one item with strong consistency, so a decision never relies on old data.
 *
 * @param {ItemKey} Key - The item's primary key.
 * @returns {Promise<JsonObject | undefined>} The item, or `undefined` if there is none.
 */
const readItem = async (Key: ItemKey): Promise<JsonObject | undefined> => {
  const { Item } = await client.send(new GetCommand({
    TableName: TABLE_NAME,
    Key,
    ConsistentRead: true,
  }));

  return Item;
};

/**
 * The 409 for a report that is not pending, or that somebody else just decided on.
 *
 * @param {unknown} [cause] - What Step Functions answered, if it was asked.
 * @returns {RequestError} The error, for the caller to throw.
 */
const notWaiting = (cause?: unknown): RequestError =>
  new RequestError(HttpStatus.Conflict, "the report is not waiting for a decision", { cause });

/**
 * Hands the decision to the waiting workflow.
 *
 * @param {string} taskToken - The token that the workflow waits for.
 * @param {Decision} decision - What the manager decided.
 * @throws {RequestError} A 409 if the workflow no longer waits.
 */
const resumeWorkflow = async (taskToken: string, decision: Decision): Promise<void> => {
  try {
    await workflows.send(new SendTaskSuccessCommand({
      taskToken,
      output: JSON.stringify(decision),
    }));
  } catch (err) {
    throw TASK_CLOSED_ERRORS.some((closed) => err instanceof closed) ? notWaiting(err) : err;
  }
};

type DecideReportEvent = Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded" | "pathParameters"> & SignedInEvent;

/** `POST /reports/{id}/decision`: lets a manager decide on another person's pending report. */
class DecideReport extends ApiHandler<DecideReportEvent> {
  /**
   * Answers the request.
   *
   * @param {DecideReportEvent} event - The request, with the report's id in its path and the
   *   decision in its JSON body.
   * @param {Logger} logger - The logger of this invocation.
   * @returns {Promise<ApiResult>} What to answer.
   * @throws {RequestError} If the caller made a mistake.
   */
  protected async answer({ pathParameters, ...event }: DecideReportEvent, logger: Logger): Promise<ApiResult> {
    const user = readUser(event);
    requireManager(user);
    const id = pathParameters?.id ?? "";
    const decision = parseDecision(readJsonBody(event), {
      by: user.name,
      at: new Date().toISOString(),
    });
    const [report, approval] = await Promise.all([readItem(reportKey(id)), readItem(approvalKey(id))]);

    if (!report) throw new RequestError(HttpStatus.NotFound, "there is no such report");
    if (report.employee === user.name) {
      throw new RequestError(HttpStatus.Forbidden, "another manager must decide on your own report");
    }
    if (typeof approval?.taskToken !== "string") throw notWaiting();

    // Step Functions accepts a token once, so of two managers deciding together only one wins.
    await resumeWorkflow(approval.taskToken, decision);
    logger.info("decision sent to the workflow", { decision: decision.status });

    // The workflow saves the decision, so the report's status changes a moment after this.
    return { status: HttpStatus.Accepted, body: { id, ...decision } };
  }
}

export const handler = new DecideReport().handle;

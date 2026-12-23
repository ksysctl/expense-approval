import { createHash } from "node:crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import {
  approvalKey,
  historyKey,
  LocalHandler,
  readStepIds,
  reportKey,
  requireEnv,
  type Logger,
} from "../../libs";
import { ReportStatus, type Decision } from "../../types";

/** What the workflow sends after a manager decided, or after the time limit. */
export interface SaveDecisionInput {
  readonly reportId: string;
  readonly decision: Decision;
}

// Read at startup, so a badly configured function fails before it takes a report.
const TABLE_NAME = requireEnv("TABLE_NAME");

const MAX_TOKEN_LENGTH = 36;

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

/**
 * Differs from the token of save-result, or DynamoDB would refuse a decision made within 10
 * minutes.
 *
 * @param {string} reportId - The report's id.
 * @returns {string} The same token for every attempt to save this report's decision.
 */
const requestToken = (reportId: string): string =>
  createHash("sha256").update(`decision:${reportId}`).digest("hex").slice(0, MAX_TOKEN_LENGTH);

/** Workflow step: saves the decision in the report and its history, and drops the used task token. */
class SaveDecision extends LocalHandler<SaveDecisionInput, void> {
  protected readonly readIds = readStepIds;

  /**
   * Saves everything in one transaction.
   *
   * @param {SaveDecisionInput} input - The report's id, and the decision to save.
   * @param {Logger} logger - The logger of this invocation.
   */
  protected async run({ reportId, decision }: SaveDecisionInput, logger: Logger): Promise<void> {
    await client.send(
      new TransactWriteCommand({
        // Makes a retry succeed when the first attempt was saved but its answer got lost.
        ClientRequestToken: requestToken(reportId),
        TransactItems: [
          {
            Update: {
              TableName: TABLE_NAME,
              Key: reportKey(reportId),
              UpdateExpression: "SET #status = :status",
              ConditionExpression: "#status = :pending",
              ExpressionAttributeNames: { "#status": "status" },
              ExpressionAttributeValues: {
                ":status": decision.status,
                ":pending": ReportStatus.Pending,
              },
            },
          },
          {
            Put: {
              TableName: TABLE_NAME,
              Item: { ...historyKey(reportId, decision.at), ...decision },
            },
          },
          { Delete: { TableName: TABLE_NAME, Key: approvalKey(reportId) } },
        ],
      }),
    );
    logger.info("decision saved", { status: decision.status, by: decision.by });
  }
}

export const handler = new SaveDecision().handle;

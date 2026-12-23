import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { approvalKey, LocalHandler, readStepIds, requireEnv, type Logger } from "../../libs";

/** What the workflow sends when it starts to wait for a manager. */
export interface RequestApprovalInput {
  readonly reportId: string;
  readonly taskToken: string;
}

// Read at startup, so a badly configured function fails before it takes a report.
const TABLE_NAME = requireEnv("TABLE_NAME");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

/** The workflow waits until somebody sends this token back with a decision. */
class RequestApproval extends LocalHandler<RequestApprovalInput, void> {
  protected readonly readIds = readStepIds;

  /**
   * Saves the token.
   *
   * @param {RequestApprovalInput} input - The report's id, and the token that resumes the workflow.
   * @param {Logger} logger - The logger of this invocation.
   */
  protected async run({ reportId, taskToken }: RequestApprovalInput, logger: Logger): Promise<void> {
    await client.send(new PutCommand({
      TableName: TABLE_NAME,
      Item: { ...approvalKey(reportId), taskToken },
    }));
    logger.info("waiting for a manager");
  }
}

export const handler = new RequestApproval().handle;

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { expenseKey, reportKey, requireEnv } from "../../libs";
import { ReportStatus, type ReviewSummary } from "../../types";

/** What the workflow sends after the automatic checks. */
export interface SaveResultInput {
  readonly reportId: string;
  readonly status: ReportStatus;
  readonly summary: ReviewSummary;
}

// Read at startup, so a badly configured function fails before it takes a report.
const TABLE_NAME = requireEnv("TABLE_NAME");

const client = DynamoDBDocumentClient.from(new DynamoDBClient());

/**
 * Workflow step: saves the status with the expenses or the errors, all or nothing.
 *
 * @param {SaveResultInput} input - The report's id, its new status, and the result of the checks.
 */
export const handler = async ({ reportId, status, summary }: SaveResultInput): Promise<void> => {
  const { expenses, detail } =
    summary.kind === "valid"
      ? { expenses: summary.expenses, detail: { name: "totalCents", value: summary.totalCents } }
      : { expenses: [], detail: { name: "errors", value: summary.errors } };
  await client.send(
    new TransactWriteCommand({
      // Makes a retry succeed when the first attempt was saved but its answer got lost.
      ClientRequestToken: reportId,
      TransactItems: [
        {
          Update: {
            TableName: TABLE_NAME,
            Key: reportKey(reportId),
            UpdateExpression: "SET #status = :status, #detail = :detail",
            ConditionExpression: "#status = :uploaded",
            ExpressionAttributeNames: { "#status": "status", "#detail": detail.name },
            ExpressionAttributeValues: {
              ":status": status,
              ":detail": detail.value,
              ":uploaded": ReportStatus.Uploaded,
            },
          },
        },
        ...expenses.map((expense) => ({
          Put: {
            TableName: TABLE_NAME,
            Item: { ...expenseKey(reportId, expense.line), ...expense },
          },
        })),
      ],
    }),
  );
};

import { createHash } from "node:crypto";
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import {
  ReportStatus,
  STATUS_INDEX,
  type Decision,
  type Report,
  type ReviewSummary,
} from "../types";
import { readCursor, toCursor } from "./cursors";
import type { JsonObject } from "./http";
import {
  approvalKey,
  expenseKey,
  historyKey,
  reportKey,
  toReportItem,
  toReportView,
  withoutKeys,
} from "./reports";
import { Table } from "./table";

const MAX_REPORTS = 100;
const MAX_TOKEN_LENGTH = 36;

/** Some of the reports with one status. */
export interface ReportPage {
  /** Oldest first, without expenses and history. */
  readonly reports: readonly JsonObject[];
  /** Gets the next page. Missing on the last one. */
  readonly nextCursor?: string;
}

/**
 * Names a transaction. Each kind of write needs its own name, or DynamoDB would refuse the second one
 * within 10 minutes.
 *
 * @param {string} write - What identifies the write, of any length.
 * @returns {string} The same request token for every attempt at this write.
 */
const requestToken = (write: string): string =>
  createHash("sha256").update(write).digest("hex").slice(0, MAX_TOKEN_LENGTH);

/**
 * Reads and saves reports, with their expenses, history and approval. The only place that knows how
 * they are stored. Each Lambda still needs the permissions for the methods it calls.
 */
export class ReportStore {
  private readonly table: Table;

  /**
   * Creates the DynamoDB client too, so create the store once, outside the handler.
   *
   * @param {string} tableName - The name of the reports table.
   */
  constructor(tableName: string) {
    this.table = new Table(tableName);
  }

  /**
   * Saves a new report.
   *
   * @param {Report} report - The report.
   */
  async create(report: Report): Promise<void> {
    await this.table.put(toReportItem(report));
  }

  /**
   * Reads a report alone, without its expenses and history.
   *
   * @param {string} id - The report's id.
   * @returns {Promise<JsonObject | undefined>} The report, or `undefined` if there is none.
   */
  async find(id: string): Promise<JsonObject | undefined> {
    const item = await this.table.get(reportKey(id));

    return item && withoutKeys(item);
  }

  /**
   * Reads a report with its expenses and history.
   *
   * @param {string} id - The report's id.
   * @returns {Promise<ReturnType<typeof toReportView>>} The report, or `undefined` if there is none.
   */
  async findWithDetails(id: string): Promise<ReturnType<typeof toReportView>> {
    // One page is enough: a report has at most 99 expenses, far below DynamoDB's 1 MB per page.
    const { items } = await this.table.query({
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": reportKey(id).pk },
      ConsistentRead: true,
    });

    return toReportView(items);
  }

  /**
   * Lists the reports with one status, in pages of at most 100. Oldest first, so those that waited
   * longest come on the first page.
   *
   * @param {ReportStatus} status - The status.
   * @param {string} [cursor] - The `nextCursor` of the page before. Without it, the first page.
   * @returns {Promise<ReportPage>} The reports, and the cursor for the next page if there is one.
   * @throws {RequestError} A 400 if the cursor is broken, or belongs to another status.
   */
  async listByStatus(status: ReportStatus, cursor?: string): Promise<ReportPage> {
    const { items, lastKey } = await this.table.query({
      IndexName: STATUS_INDEX,
      KeyConditionExpression: "#status = :status",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":status": status },
      Limit: MAX_REPORTS,
      ExclusiveStartKey: cursor === undefined ? undefined : readCursor(cursor, status),
    });

    return { reports: items.map(withoutKeys), nextCursor: lastKey && toCursor(lastKey) };
  }

  /**
   * Moves the report to `UPLOADED`. Safe to repeat: a report that already moved on stays as it is.
   *
   * @param {string} id - The report's id.
   * @throws {Error} If the report does not exist, or DynamoDB fails.
   */
  async markUploaded(id: string): Promise<void> {
    try {
      await this.table.update(reportKey(id), {
        UpdateExpression: "SET #status = :uploaded",
        ConditionExpression: "#status = :awaitingUpload",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":uploaded": ReportStatus.Uploaded,
          ":awaitingUpload": ReportStatus.AwaitingUpload,
        },
        ReturnValuesOnConditionCheckFailure: "ALL_OLD",
      });
    } catch (err) {
      // DynamoDB returns the item only if the report exists, so it moved on before.
      if (err instanceof ConditionalCheckFailedException && err.Item) return;

      throw err;
    }
  }

  /**
   * Saves the result of the automatic checks with the expenses or the errors, all or nothing. Safe
   * to repeat within 10 minutes.
   *
   * @param {string} id - The report's id.
   * @param {ReportStatus} status - The report's new status, or `UPLOADED` if the review goes on.
   * @param {ReviewSummary} summary - The result of the checks.
   */
  async saveResult(id: string, status: ReportStatus, summary: ReviewSummary): Promise<void> {
    const { expenses, detail } =
      summary.kind === "valid"
        ? {
          expenses: summary.expenses,
          detail: { name: "totalCents", value: summary.totalCents },
        }
        : {
          expenses: [],
          detail: { name: "errors", value: summary.errors },
        };
    await this.table.transact(id, [
      {
        kind: "update",
        key: reportKey(id),
        update: {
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
        kind: "put" as const,
        item: { ...expenseKey(id, expense.line), ...expense },
      })),
    ]);
  }

  /**
   * Moves the report to `PENDING` and saves the token that resumes the workflow, all or nothing, so a
   * pending report can always be decided on. A new attempt of the workflow has a new token, which
   * replaces the old one.
   *
   * @param {string} id - The report's id.
   * @param {string} taskToken - The token that the workflow waits for. Saved in an item of its own.
   * @throws {Error} If the report already has a final status, or DynamoDB fails.
   */
  async waitForDecision(id: string, taskToken: string): Promise<void> {
    await this.table.transact(requestToken(`approval:${taskToken}`), [
      {
        kind: "update",
        key: reportKey(id),
        update: {
          UpdateExpression: "SET #status = :pending",
          ConditionExpression: "#status IN (:uploaded, :pending)",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":uploaded": ReportStatus.Uploaded,
            ":pending": ReportStatus.Pending,
          },
        },
      },
      { kind: "put", item: { ...approvalKey(id), taskToken } },
    ]);
  }

  /**
   * Reads the token that resumes the workflow. It must not leave the backend.
   *
   * @param {string} id - The report's id.
   * @returns {Promise<string | undefined>} The token, or `undefined` if the report does not wait
   *   for a decision.
   */
  async findTaskToken(id: string): Promise<string | undefined> {
    const approval = await this.table.get(approvalKey(id));

    return typeof approval?.taskToken === "string" ? approval.taskToken : undefined;
  }

  /**
   * Saves the decision in the report and its history, and drops the used task token, all or nothing.
   * Safe to repeat within 10 minutes.
   *
   * @param {string} id - The report's id.
   * @param {Decision} decision - The decision.
   */
  async saveDecision(id: string, decision: Decision): Promise<void> {
    await this.table.transact(requestToken(`decision:${id}`), [
      {
        kind: "update",
        key: reportKey(id),
        update: {
          UpdateExpression: "SET #status = :status",
          ConditionExpression: "#status = :pending",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":status": decision.status,
            ":pending": ReportStatus.Pending,
          },
        },
      },
      { kind: "put", item: { ...historyKey(id, decision.at), ...decision } },
      { kind: "delete", key: approvalKey(id) },
    ]);
  }
}

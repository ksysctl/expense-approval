import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { ReportStore } from "../../src/libs";
import { ReportStatus, type Report } from "../../src/types";

const send = vi.spyOn(DynamoDBDocumentClient.prototype, "send");

const reports = new ReportStore("reports");
const report: Report = {
  id: "42",
  employee: "ana",
  title: "Trip",
  status: ReportStatus.Pending,
  createdAt: "2026-12-23T10:00:00.000Z",
};
const reportItem = { pk: "REPORT#42", sk: "META", ...report };

// What each method writes is checked in the tests of the handlers that call it.
describe("ReportStore", () => {
  beforeEach(() => {
    send.mockReset();
    send.mockImplementation(async () => ({}));
  });

  test("create adds the table keys", async () => {
    await reports.create(report);
    expect(send.mock.calls[0]?.[0].input).toEqual({ TableName: "reports", Item: reportItem });
  });

  test("find returns the report without its keys, or undefined", async () => {
    expect(await reports.find("42")).toBeUndefined();
    send.mockImplementation(async () => ({ Item: reportItem }));
    expect(await reports.find("42")).toEqual(report);
  });

  test("findWithDetails leaves out the task token", async () => {
    const approval = { pk: "REPORT#42", sk: "APPROVAL", taskToken: "secret" };
    send.mockImplementation(async () => ({ Items: [approval, reportItem] }));
    expect(await reports.findWithDetails("42")).toEqual({ ...report, expenses: [], history: [] });
  });

  test("listByStatus returns the reports without their keys", async () => {
    send.mockImplementation(async () => ({ Items: [reportItem] }));
    expect(await reports.listByStatus(ReportStatus.Pending)).toEqual([report]);
  });

  test("findTaskToken returns the token, or undefined if the report does not wait", async () => {
    expect(await reports.findTaskToken("42")).toBeUndefined();
    send.mockImplementation(async () => ({ Item: { taskToken: "secret" } }));
    expect(await reports.findTaskToken("42")).toBe("secret");
  });

  test("markUploaded accepts a report that moved on, but not one that does not exist", async () => {
    const refusal = { message: "condition failed", $metadata: {} };
    send.mockImplementation(async () => {
      throw new ConditionalCheckFailedException({
        ...refusal,
        Item: { status: { S: "PENDING" } },
      });
    });
    await expect(reports.markUploaded("42")).resolves.toBeUndefined();
    send.mockImplementation(async () => {
      throw new ConditionalCheckFailedException(refusal);
    });
    await expect(reports.markUploaded("42")).rejects.toThrow("condition failed");
  });
});

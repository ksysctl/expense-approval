import { Duration } from "aws-cdk-lib";
import type { ITable } from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import type { IBucket } from "aws-cdk-lib/aws-s3";
import {
  Choice,
  Condition,
  DefinitionBody,
  Errors,
  Fail,
  JsonPath,
  Map,
  StateMachine,
  TaskInput,
  type TaskStateBase,
} from "aws-cdk-lib/aws-stepfunctions";
import { DynamoAttributeValue, DynamoUpdateItem, LambdaInvoke } from "aws-cdk-lib/aws-stepfunctions-tasks";
import type { Construct } from "constructs";
import { REPORT_PK_PREFIX, REPORT_SORT_KEY, ReportStatus } from "../types";
import { resourceName } from "./naming";
import { createNodeLambda } from "./node-lambda";

export interface ReviewWorkflowProps {
  readonly stage: string;
  readonly table: ITable;
  readonly uploads: IBucket;
}

const AUTO_APPROVE_LIMIT_CENTS = 500_00;

const RETRY = {
  errors: [Errors.ALL],
  interval: Duration.seconds(1),
  maxAttempts: 2,
  backoffRate: 2,
};

/** Checks an uploaded report and approves it if it is small. Input: `{ reportId }`. */
export const createReviewWorkflow = (scope: Construct, props: ReviewWorkflowProps): StateMachine => {
  const { stage, table, uploads } = props;
  const step = (id: string, name: string, environment: Readonly<Record<string, string>> = {}) =>
    createNodeLambda(scope, id, {
      stage,
      name,
      type: "step",
      entry: `src/backend/step-functions/${name}.ts`,
      environment,
      timeout: Duration.seconds(10),
    });

  const parseReport = step("ParseReport", "parse-report", { UPLOADS_BUCKET: uploads.bucketName });
  parseReport.addToRolePolicy(
    new PolicyStatement({ actions: ["s3:GetObject"], resources: [uploads.arnForObjects("*")] }),
  );
  const checkExpense = step("CheckExpense", "check-expense");
  const summarizeReport = step("SummarizeReport", "summarize-report");
  const saveResult = step("SaveResult", "save-result", { TABLE_NAME: table.tableName });
  table.grant(saveResult, "dynamodb:PutItem", "dynamodb:UpdateItem");

  const markFailed = new DynamoUpdateItem(scope, "MarkFailed", {
    table,
    key: {
      pk: DynamoAttributeValue.fromString(JsonPath.format(`${REPORT_PK_PREFIX}{}`, JsonPath.stringAt("$.reportId"))),
      sk: DynamoAttributeValue.fromString(REPORT_SORT_KEY),
    },
    updateExpression: "SET #status = :failed",
    expressionAttributeNames: { "#status": "status" },
    expressionAttributeValues: { ":failed": DynamoAttributeValue.fromString(ReportStatus.Failed) },
  })
    .addRetry(RETRY)
    .next(new Fail(scope, "ReviewFailed", { error: "ReviewFailed", cause: "A step failed after its retries" }));

  const onFailure = { errors: [Errors.ALL], resultPath: "$.error" };

  const parseCsv = new LambdaInvoke(scope, "ParseCsv", {
    lambdaFunction: parseReport,
    payloadResponseOnly: true,
    resultPath: "$.parsed",
  })
    .addRetry(RETRY)
    .addCatch(markFailed, onFailure);

  const checkExpenses = new Map(scope, "CheckExpenses", { itemsPath: "$.parsed.rows", resultPath: "$.checks" })
    .itemProcessor(
      new LambdaInvoke(scope, "CheckOneExpense", { lambdaFunction: checkExpense, payloadResponseOnly: true }).addRetry(
        RETRY,
      ),
    )
    .addCatch(markFailed, onFailure);

  const summarize = new LambdaInvoke(scope, "Summarize", {
    lambdaFunction: summarizeReport,
    payload: TaskInput.fromObject({ checks: JsonPath.objectAt("$.checks") }),
    payloadResponseOnly: true,
    resultPath: "$.summary",
  })
    .addRetry(RETRY)
    .addCatch(markFailed, onFailure);

  const save = (id: string, status: ReportStatus, summaryPath: string): TaskStateBase =>
    new LambdaInvoke(scope, id, {
      lambdaFunction: saveResult,
      payload: TaskInput.fromObject({
        reportId: JsonPath.stringAt("$.reportId"),
        status,
        summary: JsonPath.objectAt(summaryPath),
      }),
      payloadResponseOnly: true,
      resultPath: JsonPath.DISCARD,
    })
      .addRetry(RETRY)
      .addCatch(markFailed, onFailure);

  const definition = parseCsv.next(
    new Choice(scope, "IsFileReadable")
      .when(Condition.stringEquals("$.parsed.kind", "invalid"), save("RejectFile", ReportStatus.Rejected, "$.parsed"))
      .otherwise(
        checkExpenses.next(summarize).next(
          new Choice(scope, "NeedsManager")
            .when(
              Condition.stringEquals("$.summary.kind", "invalid"),
              save("RejectExpenses", ReportStatus.Rejected, "$.summary"),
            )
            .when(
              Condition.numberGreaterThan("$.summary.totalCents", AUTO_APPROVE_LIMIT_CENTS),
              save("LeaveForManager", ReportStatus.Pending, "$.summary"),
            )
            .otherwise(save("AutoApprove", ReportStatus.Approved, "$.summary")),
        ),
      ),
  );

  return new StateMachine(scope, "ReviewWorkflow", {
    stateMachineName: resourceName({ stage, name: "review-report", type: "workflow" }),
    role: new Role(scope, "ReviewWorkflowRole", {
      roleName: resourceName({ stage, name: "review-report", type: "role" }),
      assumedBy: new ServicePrincipal("states.amazonaws.com"),
    }),
    definitionBody: DefinitionBody.fromChainable(definition),
  });
};

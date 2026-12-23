import { Duration } from "aws-cdk-lib";
import type { ITable } from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import type { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import type { ILogGroup } from "aws-cdk-lib/aws-logs";
import type { IBucket } from "aws-cdk-lib/aws-s3";
import {
  Choice,
  Condition,
  DefinitionBody,
  Errors,
  Fail,
  IntegrationPattern,
  JsonPath,
  LogLevel,
  Map,
  StateMachine,
  Succeed,
  TaskInput,
  Timeout,
  type TaskStateBase,
} from "aws-cdk-lib/aws-stepfunctions";
import {
  DynamoAttributeValue,
  DynamoDeleteItem,
  DynamoUpdateItem,
  LambdaInvoke,
} from "aws-cdk-lib/aws-stepfunctions-tasks";
import type { Construct } from "constructs";
import {
  APPROVAL_SORT_KEY,
  REPORT_PK_PREFIX,
  REPORT_SORT_KEY,
  ReportStatus,
  type Decision,
} from "../types";
import { resourceName } from "./naming";
import { createNodeLambda } from "./node-lambda";

/** The resources that the workflow's steps use. */
export interface ReviewWorkflowProps {
  readonly stage: string;
  readonly table: ITable;
  readonly uploads: IBucket;
  readonly logGroup: ILogGroup;
}

const AUTO_APPROVE_LIMIT_CENTS = 500_00;

const DECISION_TIME_LIMIT = Duration.days(7);

// Every step replaces the result of the one before it. Step Functions fails an execution whose state
// is over 256 KiB, and a second copy of the expenses could reach that.
const REVIEW_PATH = "$.review";

const RETRY = {
  errors: [Errors.ALL],
  interval: Duration.seconds(1),
  maxAttempts: 2,
  backoffRate: 2,
};

// How Step Functions names a refused condition. Another try would be refused too.
const CONDITION_REFUSED = "DynamoDB.ConditionalCheckFailedException";

/**
 * Checks an uploaded report, and approves it if it is small or a manager agrees. Input: `{ reportId
 * }`.
 *
 * @param {Construct} scope - The CDK construct that will contain the resources.
 * @param {ReviewWorkflowProps} props - The stage, and the resources behind the workflow.
 * @returns {StateMachine} The state machine.
 */
export const createReviewWorkflow = (scope: Construct, props: ReviewWorkflowProps): StateMachine => {
  const { stage, table, uploads, logGroup } = props;
  /**
   * Creates the Lambda of one step. `name` is also the name of the handler's file.
   *
   * @param {string} id - The construct's id.
   * @param {string} name - The handler's file, without its extension.
   * @param {Readonly<Record<string, string>>} [environment={}] - The variables that the handler
   *   reads.
   * @returns {NodejsFunction} The step's function.
   */
  const step = (id: string, name: string, environment: Readonly<Record<string, string>> = {}): NodejsFunction =>
    createNodeLambda(scope, id, {
      stage,
      name,
      type: "step",
      entry: `src/backend/step-functions/${name}.ts`,
      environment,
      logGroup,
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

  const requestApproval = step("RequestApproval", "request-approval", { TABLE_NAME: table.tableName });
  table.grant(requestApproval, "dynamodb:PutItem", "dynamodb:UpdateItem");
  const saveDecision = step("SaveDecision", "save-decision", { TABLE_NAME: table.tableName });
  table.grant(saveDecision, "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem");

  const pk = DynamoAttributeValue.fromString(
    JsonPath.format(`${REPORT_PK_PREFIX}{}`, JsonPath.stringAt("$.reportId")),
  );
  // The token resumes nothing once the workflow ends, and a failed report must not look pending.
  const dropApproval = new DynamoDeleteItem(scope, "DropApproval", {
    table,
    key: { pk, sk: DynamoAttributeValue.fromString(APPROVAL_SORT_KEY) },
    resultPath: JsonPath.DISCARD,
  })
    .addRetry(RETRY)
    .next(new Fail(scope, "ReviewFailed", {
      error: "ReviewFailed",
      cause: "A step failed after its retries",
    }));

  const markFailed = new DynamoUpdateItem(scope, "MarkFailed", {
    table,
    key: { pk, sk: DynamoAttributeValue.fromString(REPORT_SORT_KEY) },
    updateExpression: "SET #status = :failed",
    // A step can save the outcome and still fail, if the answer gets lost. That outcome stays.
    // "Failed" is allowed too, because the answer to this update can also get lost.
    conditionExpression: "#status IN (:uploaded, :pending, :failed)",
    expressionAttributeNames: { "#status": "status" },
    expressionAttributeValues: {
      ":uploaded": DynamoAttributeValue.fromString(ReportStatus.Uploaded),
      ":pending": DynamoAttributeValue.fromString(ReportStatus.Pending),
      ":failed": DynamoAttributeValue.fromString(ReportStatus.Failed),
    },
    resultPath: JsonPath.DISCARD,
  })
    .addRetry({ errors: [CONDITION_REFUSED], maxAttempts: 0 })
    .addRetry(RETRY)
    // Nothing to clean up: a decision is saved in one transaction with its history and without its
    // token.
    .addCatch(new Succeed(scope, "OutcomeAlreadySaved"), { errors: [CONDITION_REFUSED] });
  markFailed.next(dropApproval);

  const onFailure = { errors: [Errors.ALL], resultPath: "$.error" };

  const parseCsv = new LambdaInvoke(scope, "ParseCsv", {
    lambdaFunction: parseReport,
    payloadResponseOnly: true,
    resultPath: REVIEW_PATH,
  })
    .addRetry(RETRY)
    .addCatch(markFailed, onFailure);

  const checkExpenses = new Map(scope, "CheckExpenses", {
    itemsPath: `${REVIEW_PATH}.rows`,
    itemSelector: {
      reportId: JsonPath.stringAt("$.reportId"),
      row: JsonPath.objectAt("$$.Map.Item.Value"),
    },
    resultPath: REVIEW_PATH,
  })
    .itemProcessor(
      new LambdaInvoke(scope, "CheckOneExpense", {
        lambdaFunction: checkExpense,
        payloadResponseOnly: true,
      }).addRetry(
        RETRY,
      ),
    )
    .addCatch(markFailed, onFailure);

  const summarize = new LambdaInvoke(scope, "Summarize", {
    lambdaFunction: summarizeReport,
    payload: TaskInput.fromObject({
      reportId: JsonPath.stringAt("$.reportId"),
      checks: JsonPath.objectAt(REVIEW_PATH),
    }),
    payloadResponseOnly: true,
    resultPath: REVIEW_PATH,
  })
    .addRetry(RETRY)
    .addCatch(markFailed, onFailure);

  /**
   * A state that saves the outcome of the automatic checks, and then drops it from the workflow's
   * state. A state has one successor, so each branch needs its own.
   *
   * @param {string} id - The state's name in the workflow.
   * @param {ReportStatus} status - The status that the report gets.
   * @returns {TaskStateBase} The state, with retries and failure handling.
   */
  const save = (id: string, status: ReportStatus): TaskStateBase =>
    new LambdaInvoke(scope, id, {
      lambdaFunction: saveResult,
      payload: TaskInput.fromObject({
        reportId: JsonPath.stringAt("$.reportId"),
        status,
        summary: JsonPath.objectAt(REVIEW_PATH),
      }),
      payloadResponseOnly: true,
      // The step returns nothing, so this replaces the expenses with null.
      resultPath: REVIEW_PATH,
    })
      .addRetry(RETRY)
      .addCatch(markFailed, onFailure);

  /**
   * A state that saves a decision, made by a manager or by the time limit.
   *
   * @param {string} id - The state's name in the workflow.
   * @param {object} decision - The decision, or a reference to it in the state's input.
   * @returns {TaskStateBase} The state, with retries and failure handling.
   */
  const saveDecisionAs = (id: string, decision: object): TaskStateBase =>
    new LambdaInvoke(scope, id, {
      lambdaFunction: saveDecision,
      payload: TaskInput.fromObject({ reportId: JsonPath.stringAt("$.reportId"), decision }),
      payloadResponseOnly: true,
      resultPath: JsonPath.DISCARD,
    })
      .addRetry(RETRY)
      .addCatch(markFailed, onFailure);

  const expired = {
    status: ReportStatus.Rejected,
    by: "system",
    at: JsonPath.stateEnteredTime,
    comment: `no decision within ${DECISION_TIME_LIMIT.toDays()} days`,
  } satisfies Decision;

  const waitForManager = new LambdaInvoke(scope, "WaitForManager", {
    lambdaFunction: requestApproval,
    integrationPattern: IntegrationPattern.WAIT_FOR_TASK_TOKEN,
    payload: TaskInput.fromObject({
      reportId: JsonPath.stringAt("$.reportId"),
      taskToken: JsonPath.taskToken,
    }),
    taskTimeout: Timeout.duration(DECISION_TIME_LIMIT),
    resultPath: "$.decision",
  })
    // "All errors" includes the time limit, and a retry would give the manager another week.
    .addRetry({ errors: [Errors.TIMEOUT], maxAttempts: 0 })
    .addRetry(RETRY)
    .addCatch(saveDecisionAs("RejectExpired", expired), { ...onFailure, errors: [Errors.TIMEOUT] })
    .addCatch(markFailed, onFailure);

  // Not pending yet: WaitForManager does that together with the token, so nobody is asked for a
  // decision that the workflow cannot take. One transaction for all has no room for 99 expenses.
  const leaveForManager = save("LeaveForManager", ReportStatus.Uploaded)
    .next(waitForManager)
    .next(saveDecisionAs("ApplyDecision", JsonPath.objectAt("$.decision")));

  const definition = parseCsv.next(
    new Choice(scope, "IsFileReadable")
      .when(Condition.stringEquals(`${REVIEW_PATH}.kind`, "invalid"), save("RejectFile", ReportStatus.Rejected))
      .otherwise(
        checkExpenses.next(summarize).next(
          new Choice(scope, "NeedsManager")
            .when(
              Condition.stringEquals(`${REVIEW_PATH}.kind`, "invalid"),
              save("RejectExpenses", ReportStatus.Rejected),
            )
            .when(
              Condition.numberGreaterThan(`${REVIEW_PATH}.totalCents`, AUTO_APPROVE_LIMIT_CENTS),
              leaveForManager,
            )
            .otherwise(save("AutoApprove", ReportStatus.Approved)),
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
    logs: {
      destination: logGroup,
      level: LogLevel.ERROR,
      // The data includes the task token, which must not be in the logs. The name of the
      // execution is the report's id, which is enough to find the rest.
      includeExecutionData: false,
    },
  });
};

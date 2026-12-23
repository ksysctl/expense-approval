import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { BlockPublicAccess, Bucket, BucketEncryption, EventType, HttpMethods } from "aws-cdk-lib/aws-s3";
import { SqsDestination } from "aws-cdk-lib/aws-s3-notifications";
import { Queue } from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";
import { STATUS_INDEX } from "../types";
import { resourceName } from "./naming";
import { createNodeLambda } from "./node-lambda";
import { createReportsApi } from "./reports-api";
import { createReviewWorkflow } from "./review-workflow";
import { createSignIn } from "./sign-in";
import { createWebPage } from "./web-page";

/** What differs between deployments of the app. */
export interface ExpenseApprovalStackProps extends StackProps {
  readonly stage: string;
  /** Where MiniStack serves the page, such as "http://localhost:4566". Not set on AWS. */
  readonly localEndpoint?: string;
}

export const StackOutput = {
  TableName: "TableName",
  UploadsBucket: "UploadsBucketName",
  UploadsDlq: "UploadsDlqArn",
  WebBucket: "WebBucketName",
  PageUrl: "PageUrl",
  UserPoolId: "UserPoolId",
  ClientId: "ClientId",
  LoginUrl: "LoginUrl",
  ApiId: "ApiId",
  ApiUrl: "ApiUrl",
  LogGroup: "LogGroupName",
  Workflow: "WorkflowArn",
} as const;
export type StackOutput = (typeof StackOutput)[keyof typeof StackOutput];

const START_REVIEW_TIMEOUT = Duration.seconds(10);
// AWS recommends six times the consumer's timeout, so a message is not delivered again
// while a slow or throttled consumer still works on it.
const VISIBILITY_TIMEOUT = Duration.seconds(6 * START_REVIEW_TIMEOUT.toSeconds());
const MAX_RECEIVE_COUNT = 3;
const DLQ_RETENTION = Duration.days(14);

/** The whole app: page, sign-in, API, uploads, review workflow and table. */
export class ExpenseApprovalStack extends Stack {
  /**
   * Creates every resource. The page comes first, because CORS and the sign-in need its address.
   *
   * @param {Construct} scope - The CDK app.
   * @param {string} id - The name of the CloudFormation stack.
   * @param {ExpenseApprovalStackProps} props - The stage, and MiniStack's address if it runs there.
   */
  constructor(scope: Construct, id: string, props: ExpenseApprovalStackProps) {
    super(scope, id, props);
    const { stage, localEndpoint } = props;

    // One group for all Lambdas and the workflow, so one search follows a report through all of them.
    const logGroup = new LogGroup(this, "Logs", {
      logGroupName: resourceName({ stage, name: "expenses", type: "logs" }),
      retention: RetentionDays.ONE_MONTH,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const page = createWebPage(this, { stage, localEndpoint });
    const signIn = createSignIn(this, { stage, pageOrigin: page.origin, localEndpoint });

    const table = new Table(this, "ReportsTable", {
      tableName: resourceName({ stage, name: "reports", type: "table" }),
      partitionKey: { name: "pk", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      // Practice data only: `npm run destroy` must leave nothing behind.
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // Only items with both attributes are in the index, so it holds the reports and nothing else.
    table.addGlobalSecondaryIndex({
      indexName: STATUS_INDEX,
      partitionKey: { name: "status", type: AttributeType.STRING },
      sortKey: { name: "createdAt", type: AttributeType.STRING },
    });

    const uploads = new Bucket(this, "UploadsBucket", {
      // Bucket names are shared by all AWS accounts, so the account ID keeps this one unique.
      bucketName: resourceName({ stage, name: `uploads-${this.account}`, type: "bucket" }),
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      cors: [{
        allowedOrigins: [page.origin],
        allowedMethods: [HttpMethods.PUT],
        allowedHeaders: ["content-type", "if-none-match"],
      }],
      // Practice data only, like the table. `npm run destroy` empties the bucket first.
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const uploadsDlq = new Queue(this, "UploadsDlq", {
      queueName: resourceName({ stage, name: "uploads", type: "dlq" }),
      retentionPeriod: DLQ_RETENTION,
      enforceSSL: true,
    });
    const uploadsQueue = new Queue(this, "UploadsQueue", {
      queueName: resourceName({ stage, name: "uploads", type: "queue" }),
      visibilityTimeout: VISIBILITY_TIMEOUT,
      enforceSSL: true,
      deadLetterQueue: { queue: uploadsDlq, maxReceiveCount: MAX_RECEIVE_COUNT },
    });
    uploads.addEventNotification(EventType.OBJECT_CREATED, new SqsDestination(uploadsQueue));

    const workflow = createReviewWorkflow(this, { stage, table, uploads, logGroup });

    const startReview = createNodeLambda(this, "StartReview", {
      stage,
      name: "start-review",
      type: "queue",
      entry: "src/backend/queue/start-review.ts",
      environment: { TABLE_NAME: table.tableName, WORKFLOW_ARN: workflow.stateMachineArn },
      logGroup,
      timeout: START_REVIEW_TIMEOUT,
    });
    table.grant(startReview, "dynamodb:UpdateItem");
    workflow.grantStartExecution(startReview);
    startReview.addEventSource(new SqsEventSource(uploadsQueue, { reportBatchItemFailures: true }));

    const api = createReportsApi(this, {
      stage,
      table,
      uploads,
      logGroup,
      pageOrigin: page.origin,
      signIn,
    });

    new CfnOutput(this, StackOutput.TableName, { value: table.tableName });
    new CfnOutput(this, StackOutput.UploadsBucket, { value: uploads.bucketName });
    new CfnOutput(this, StackOutput.UploadsDlq, { value: uploadsDlq.queueArn });
    new CfnOutput(this, StackOutput.WebBucket, { value: page.bucket.bucketName });
    new CfnOutput(this, StackOutput.PageUrl, { value: page.origin });
    new CfnOutput(this, StackOutput.UserPoolId, { value: signIn.pool.userPoolId });
    new CfnOutput(this, StackOutput.ClientId, { value: signIn.client.userPoolClientId });
    new CfnOutput(this, StackOutput.LoginUrl, { value: signIn.loginUrl });
    new CfnOutput(this, StackOutput.ApiId, { value: api.apiId });
    new CfnOutput(this, StackOutput.ApiUrl, { value: api.apiEndpoint });
    new CfnOutput(this, StackOutput.LogGroup, { value: logGroup.logGroupName });
    new CfnOutput(this, StackOutput.Workflow, { value: workflow.stateMachineArn });
  }
}

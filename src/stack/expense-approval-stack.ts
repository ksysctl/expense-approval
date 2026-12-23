import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { HttpApi, HttpMethod } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import { SqsEventSource } from "aws-cdk-lib/aws-lambda-event-sources";
import { BlockPublicAccess, Bucket, BucketEncryption, EventType } from "aws-cdk-lib/aws-s3";
import { SqsDestination } from "aws-cdk-lib/aws-s3-notifications";
import { Queue } from "aws-cdk-lib/aws-sqs";
import type { Construct } from "constructs";
import { STATUS_INDEX } from "../types";
import { resourceName } from "./naming";
import { createNodeLambda } from "./node-lambda";
import { createReviewWorkflow } from "./review-workflow";

export interface ExpenseApprovalStackProps extends StackProps {
  readonly stage: string;
}

export const StackOutput = {
  TableName: "TableName",
  UploadsBucket: "UploadsBucketName",
  ApiId: "ApiId",
  ApiUrl: "ApiUrl",
} as const;
export type StackOutput = (typeof StackOutput)[keyof typeof StackOutput];

const START_REVIEW_TIMEOUT = Duration.seconds(10);
// AWS recommends six times the consumer's timeout, so a message is not delivered again
// while a slow or throttled consumer still works on it.
const VISIBILITY_TIMEOUT = Duration.seconds(6 * START_REVIEW_TIMEOUT.toSeconds());
const MAX_RECEIVE_COUNT = 3;
const DLQ_RETENTION = Duration.days(14);

export class ExpenseApprovalStack extends Stack {
  constructor(scope: Construct, id: string, props: ExpenseApprovalStackProps) {
    super(scope, id, props);
    const { stage } = props;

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
      // Practice data only, like the table. `npm run destroy` empties the bucket first.
      removalPolicy: RemovalPolicy.DESTROY,
    });

    const uploadsQueue = new Queue(this, "UploadsQueue", {
      queueName: resourceName({ stage, name: "uploads", type: "queue" }),
      visibilityTimeout: VISIBILITY_TIMEOUT,
      enforceSSL: true,
      deadLetterQueue: {
        queue: new Queue(this, "UploadsDlq", {
          queueName: resourceName({ stage, name: "uploads", type: "dlq" }),
          retentionPeriod: DLQ_RETENTION,
          enforceSSL: true,
        }),
        maxReceiveCount: MAX_RECEIVE_COUNT,
      },
    });
    uploads.addEventNotification(EventType.OBJECT_CREATED, new SqsDestination(uploadsQueue));

    const createReport = createNodeLambda(this, "CreateReport", {
      stage,
      name: "create-report",
      type: "post",
      entry: "src/backend/api/create-report.ts",
      environment: { TABLE_NAME: table.tableName, UPLOADS_BUCKET: uploads.bucketName },
    });
    table.grant(createReport, "dynamodb:PutItem");
    // A presigned URL carries the permissions of the function that signed it.
    createReport.addToRolePolicy(
      new PolicyStatement({ actions: ["s3:PutObject"], resources: [uploads.arnForObjects("*")] }),
    );

    const workflow = createReviewWorkflow(this, { stage, table, uploads });

    const startReview = createNodeLambda(this, "StartReview", {
      stage,
      name: "start-review",
      type: "queue",
      entry: "src/backend/queue/start-review.ts",
      environment: { TABLE_NAME: table.tableName, WORKFLOW_ARN: workflow.stateMachineArn },
      timeout: START_REVIEW_TIMEOUT,
    });
    table.grant(startReview, "dynamodb:UpdateItem");
    workflow.grantStartExecution(startReview);
    startReview.addEventSource(new SqsEventSource(uploadsQueue, { reportBatchItemFailures: true }));

    const api = new HttpApi(this, "ReportsApi", {
      apiName: resourceName({ stage, name: "reports", type: "api" }),
    });
    api.addRoutes({
      path: "/reports",
      methods: [HttpMethod.POST],
      integration: new HttpLambdaIntegration("CreateReportIntegration", createReport),
    });

    new CfnOutput(this, StackOutput.TableName, { value: table.tableName });
    new CfnOutput(this, StackOutput.UploadsBucket, { value: uploads.bucketName });
    new CfnOutput(this, StackOutput.ApiId, { value: api.apiId });
    new CfnOutput(this, StackOutput.ApiUrl, { value: api.apiEndpoint });
  }
}

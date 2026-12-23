import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, test } from "vitest";
import { ExpenseApprovalStack } from "../../src/stack";

const template = Template.fromStack(new ExpenseApprovalStack(new App(), "Test", { stage: "test" }));

describe("ExpenseApprovalStack", () => {
  describe("reports table", () => {
    test("is keyed by pk and sk, and is deleted with the stack", () => {
      template.hasResource("AWS::DynamoDB::Table", {
        DeletionPolicy: "Delete",
        Properties: {
          TableName: "ea-test-reports-table",
          BillingMode: "PAY_PER_REQUEST",
          KeySchema: [
            { AttributeName: "pk", KeyType: "HASH" },
            { AttributeName: "sk", KeyType: "RANGE" },
          ],
        },
      });
    });
  });

  test("the uploads bucket is private, encrypted and unique to the account", () => {
    template.hasResourceProperties("AWS::S3::Bucket", {
      BucketName: { "Fn::Join": ["", ["ea-test-uploads-", { Ref: "AWS::AccountId" }, "-bucket"]] },
      BucketEncryption: { ServerSideEncryptionConfiguration: Match.anyValue() },
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
  });

  describe("uploads queue", () => {
    test("moves a message to the dead-letter queue after three attempts", () => {
      template.hasResourceProperties("AWS::SQS::Queue", { QueueName: "ea-test-uploads-dlq" });
      template.hasResourceProperties("AWS::SQS::Queue", {
        QueueName: "ea-test-uploads-queue",
        RedrivePolicy: {
          deadLetterTargetArn: { "Fn::GetAtt": [Match.stringLikeRegexp("UploadsDlq"), "Arn"] },
          maxReceiveCount: 3,
        },
      });
    });

    test("receives an event for every new object in the bucket", () => {
      template.hasResourceProperties("Custom::S3BucketNotifications", {
        NotificationConfiguration: {
          QueueConfigurations: [
            {
              Events: ["s3:ObjectCreated:*"],
              QueueArn: { "Fn::GetAtt": [Match.stringLikeRegexp("UploadsQueue"), "Arn"] },
            },
          ],
        },
      });
    });
  });

  describe("create-report Lambda", () => {
    test("may only add items to the table and objects to the bucket", () => {
      template.hasResourceProperties("AWS::Lambda::Function", {
        FunctionName: "ea-test-create-report-post",
        Runtime: "nodejs24.x",
        Environment: { Variables: { TABLE_NAME: Match.anyValue(), UPLOADS_BUCKET: Match.anyValue() } },
      });
      template.hasResourceProperties("AWS::IAM::Policy", {
        PolicyDocument: {
          Statement: [
            Match.objectLike({ Action: "dynamodb:PutItem", Effect: "Allow" }),
            Match.objectLike({ Action: "s3:PutObject", Effect: "Allow" }),
          ],
        },
      });
    });

    test("has a named role that may write logs", () => {
      template.hasResourceProperties("AWS::IAM::Role", {
        RoleName: "ea-test-create-report-role",
        ManagedPolicyArns: [
          { "Fn::Join": ["", Match.arrayWith([Match.stringLikeRegexp("AWSLambdaBasicExecutionRole")])] },
        ],
      });
    });
  });

  describe("mark-uploaded Lambda", () => {
    test("may only update items and read the queue", () => {
      template.hasResourceProperties("AWS::IAM::Policy", {
        Roles: [{ Ref: Match.stringLikeRegexp("MarkUploadedRole") }],
        PolicyDocument: {
          Statement: [
            Match.objectLike({ Action: "dynamodb:UpdateItem", Effect: "Allow" }),
            Match.objectLike({
              Action: [
                "sqs:ReceiveMessage",
                "sqs:ChangeMessageVisibility",
                "sqs:GetQueueUrl",
                "sqs:DeleteMessage",
                "sqs:GetQueueAttributes",
              ],
              Effect: "Allow",
            }),
          ],
        },
      });
    });

    test("has a sixth of the queue's visibility timeout, and reports failed messages", () => {
      template.hasResourceProperties("AWS::Lambda::Function", {
        FunctionName: "ea-test-mark-uploaded-queue",
        Timeout: 10,
      });
      template.hasResourceProperties("AWS::SQS::Queue", {
        QueueName: "ea-test-uploads-queue",
        VisibilityTimeout: 60,
      });
      template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
        FunctionResponseTypes: ["ReportBatchItemFailures"],
      });
    });
  });

  describe("reports API", () => {
    test("has its name and exactly the expected routes", () => {
      template.hasResourceProperties("AWS::ApiGatewayV2::Api", { Name: "ea-test-reports-api" });
      template.resourceCountIs("AWS::ApiGatewayV2::Route", 1);
      template.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey: "POST /reports" });
    });
  });
});

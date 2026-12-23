import { App } from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { assert, describe, expect, test } from "vitest";
import { isRecord } from "../../src/types";
import { ExpenseApprovalStack } from "../../src/stack";

const template = Template.fromStack(new ExpenseApprovalStack(new App(), "Test", { stage: "test" }));

/**
 * The workflow's definition is text around references that CloudFormation fills in later.
 *
 * @returns {Readonly<Record<string, unknown>>} The workflow's states by name.
 */
const readStates = (): Readonly<Record<string, unknown>> => {
  const [machine] = Object.values(template.findResources("AWS::StepFunctions::StateMachine"));
  const parts: ReadonlyArray<unknown> = machine?.Properties.DefinitionString["Fn::Join"][1];
  const definition: unknown = JSON.parse(parts.map((part) => (typeof part === "string" ? part : "ref")).join(""));
  assert(isRecord(definition) && isRecord(definition.States));

  return definition.States;
};

const states = readStates();

const PAGE_ORIGIN = {
  "Fn::Join": ["", ["https://", { "Fn::GetAtt": [Match.stringLikeRegexp("WebDistribution"), "DomainName"] }]],
};

const ROUTES = ["POST /reports", "GET /reports", "GET /reports/{id}", "POST /reports/{id}/decision"] as const;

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

  test("reports can be listed by status, oldest first", () => {
    template.hasResourceProperties("AWS::DynamoDB::Table", {
      GlobalSecondaryIndexes: [
        Match.objectLike({
          IndexName: "by-status",
          KeySchema: [
            { AttributeName: "status", KeyType: "HASH" },
            { AttributeName: "createdAt", KeyType: "RANGE" },
          ],
        }),
      ],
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
        Environment: {
          Variables: { TABLE_NAME: Match.anyValue(), UPLOADS_BUCKET: Match.anyValue() },
        },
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

  describe("start-review Lambda", () => {
    test("may only update items, start the review and read the queue", () => {
      template.hasResourceProperties("AWS::IAM::Policy", {
        Roles: [{ Ref: Match.stringLikeRegexp("StartReviewRole") }],
        PolicyDocument: {
          Statement: [
            Match.objectLike({ Action: "dynamodb:UpdateItem", Effect: "Allow" }),
            Match.objectLike({ Action: "states:StartExecution", Effect: "Allow" }),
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
        FunctionName: "ea-test-start-review-queue",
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

  test("the decide-report Lambda may only read items and resume the workflow", () => {
    template.hasResourceProperties("AWS::IAM::Policy", {
      Roles: [{ Ref: Match.stringLikeRegexp("DecideReportRole") }],
      PolicyDocument: {
        Statement: [
          Match.objectLike({ Action: "dynamodb:GetItem", Effect: "Allow" }),
          // Not the workflow's ARN: AWS ignores a grant of this action on any resource but "*".
          { Action: "states:SendTaskSuccess", Effect: "Allow", Resource: "*" },
        ],
      },
    });
  });

  test("no other role may resume the workflow", () => {
    const policies = Object.values(template.findResources("AWS::IAM::Policy"));
    const allowed = policies.filter(({ Properties }) =>
      JSON.stringify(Properties.PolicyDocument).includes("states:SendTask"),
    );
    expect(allowed.map(({ Properties }) => Properties.Roles)).toEqual([
      [{ Ref: expect.stringContaining("DecideReportRole") }],
    ]);
  });

  describe("logs", () => {
    const LOG_GROUP = Match.stringLikeRegexp("^Logs");

    test("are kept for a month in one group, which is deleted with the stack", () => {
      template.hasResource("AWS::Logs::LogGroup", {
        DeletionPolicy: "Delete",
        Properties: { LogGroupName: "ea-test-expenses-logs", RetentionInDays: 30 },
      });
    });

    test("of every Lambda of the app go to the group", () => {
      const functions = Object.values(
        template.findResources("AWS::Lambda::Function", { Properties: { Runtime: "nodejs24.x" } }),
      );
      expect(functions).toHaveLength(11);
      functions.forEach(({ Properties }) =>
        expect(Properties.LoggingConfig).toEqual({ LogGroup: { Ref: expect.stringContaining("Logs") } }),
      );
    });

    test("of the workflow have its failures, without the data that holds the task token", () => {
      template.hasResourceProperties("AWS::StepFunctions::StateMachine", {
        LoggingConfiguration: {
          Level: "ERROR",
          IncludeExecutionData: false,
          Destinations: [{ CloudWatchLogsLogGroup: { LogGroupArn: { "Fn::GetAtt": [LOG_GROUP, "Arn"] } } }],
        },
      });
    });
  });

  describe("web page", () => {
    test("is served over HTTPS, from a bucket that only its distribution can read", () => {
      template.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: {
          Comment: "ea-test-expenses-web",
          Aliases: Match.absent(),
          DefaultCacheBehavior: { ViewerProtocolPolicy: "redirect-to-https" },
          Origins: [Match.objectLike({ OriginAccessControlId: Match.anyValue() })],
        },
      });
      template.hasResourceProperties("AWS::S3::BucketPolicy", {
        Bucket: { Ref: Match.stringLikeRegexp("WebBucket") },
        PolicyDocument: {
          Statement: [
            Match.objectLike({
              Effect: "Deny",
              Condition: { Bool: { "aws:SecureTransport": "false" } },
            }),
            Match.objectLike({
              Effect: "Allow",
              Action: "s3:GetObject",
              Principal: { Service: "cloudfront.amazonaws.com" },
            }),
          ],
        },
      });
    });

    test("gets a .localhost address on MiniStack", () => {
      const local = Template.fromStack(
        new ExpenseApprovalStack(new App(), "Local", {
          stage: "test",
          localEndpoint: "http://127.0.0.1:4566",
        }),
      );
      local.hasResourceProperties("AWS::CloudFront::Distribution", {
        DistributionConfig: { Aliases: ["ea-test-expenses-web.localhost"] },
      });
      local.hasOutput("PageUrl", { Value: "http://ea-test-expenses-web.localhost:4566" });
    });

    test("is the only site that may upload CSVs", () => {
      template.hasResourceProperties("AWS::S3::Bucket", {
        CorsConfiguration: {
          CorsRules: [
            {
              AllowedHeaders: ["content-type", "if-none-match"],
              AllowedMethods: ["PUT"],
              AllowedOrigins: [PAGE_ORIGIN],
            },
          ],
        },
      });
    });

    test("is the only site that may call the API", () => {
      template.hasResourceProperties("AWS::ApiGatewayV2::Api", {
        CorsConfiguration: Match.objectLike({ AllowOrigins: [PAGE_ORIGIN] }),
      });
    });
  });

  describe("sign-in", () => {
    test("nobody can create their own account", () => {
      template.hasResourceProperties("AWS::Cognito::UserPool", {
        UserPoolName: "ea-test-users-pool",
        AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
      });
      template.hasResourceProperties("AWS::Cognito::UserPoolGroup", { GroupName: "managers" });
    });

    test("the page's client has no secret, and uses only the code flow", () => {
      template.hasResourceProperties("AWS::Cognito::UserPoolClient", {
        ClientName: "ea-test-page-client",
        GenerateSecret: false,
        AllowedOAuthFlows: ["code"],
        AllowedOAuthScopes: ["openid"],
        CallbackURLs: [Match.anyValue()],
        ExplicitAuthFlows: ["ALLOW_ADMIN_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
      });
    });

    test("the domain is unique to the account", () => {
      template.hasResourceProperties("AWS::Cognito::UserPoolDomain", {
        Domain: { "Fn::Join": ["", ["ea-test-", { Ref: "AWS::AccountId" }, "-login"]] },
      });
    });
  });

  describe("review workflow", () => {
    const steps = Object.entries(states).filter(
      ([name, state]) =>
        !["MarkFailed", "DropApproval"].includes(name) &&
        isRecord(state) &&
        ["Task", "Map"].includes(String(state.Type)),
    );

    test("has its name", () => {
      template.hasResourceProperties("AWS::StepFunctions::StateMachine", {
        StateMachineName: "ea-test-review-report-workflow",
      });
    });

    test("leaves only reports over $500 for a manager", () => {
      expect(states.NeedsManager).toMatchObject({
        Choices: expect.arrayContaining([
          { Variable: "$.review.totalCents", NumericGreaterThan: 50_000, Next: "LeaveForManager" },
        ]),
        Default: "AutoApprove",
      });
    });

    test.each([
      "ParseCsv",
      "CheckExpenses",
      "Summarize",
      "RejectFile",
      "RejectExpenses",
      "AutoApprove",
      "LeaveForManager",
    ])("%s replaces the result before it, so the state never holds two copies", (name) => {
      expect(states[name]).toMatchObject({ ResultPath: "$.review" });
    });

    test("gives a manager 7 days, without a second try, and then rejects", () => {
      expect(states.WaitForManager).toMatchObject({
        TimeoutSeconds: 7 * 24 * 60 * 60,
        Retry: expect.arrayContaining([{ ErrorEquals: ["States.Timeout"], MaxAttempts: 0 }]),
        Catch: expect.arrayContaining([
          { ErrorEquals: ["States.Timeout"], ResultPath: "$.error", Next: "RejectExpired" },
        ]),
      });
    });

    test("saves an expired wait as a rejection by the system", () => {
      expect(states.RejectExpired).toMatchObject({
        Parameters: { decision: {
          status: "REJECTED",
          by: "system",
          comment: "no decision within 7 days",
        } },
        End: true,
      });
    });

    test("makes a report pending only when it has the token, not before", () => {
      expect(states.LeaveForManager).toMatchObject({
        Parameters: { status: "UPLOADED" },
        Next: "WaitForManager",
      });
      template.hasResourceProperties("AWS::IAM::Policy", {
        Roles: [{ Ref: Match.stringLikeRegexp("RequestApprovalRole") }],
        PolicyDocument: {
          Statement: [Match.objectLike({
            Action: ["dynamodb:PutItem", "dynamodb:UpdateItem"],
            Effect: "Allow",
          })],
        },
      });
    });

    test("a failure never overwrites a saved outcome", () => {
      const refused = ["DynamoDB.ConditionalCheckFailedException"];
      expect(states.MarkFailed).toMatchObject({
        Parameters: {
          ConditionExpression: "#status IN (:uploaded, :pending, :failed)",
          ExpressionAttributeValues: {
            ":uploaded": { S: "UPLOADED" },
            ":pending": { S: "PENDING" },
            ":failed": { S: "FAILED" },
          },
        },
        Retry: [{ ErrorEquals: refused, MaxAttempts: 0 }, { ErrorEquals: ["States.ALL"] }],
        Catch: [{ ErrorEquals: refused, Next: "OutcomeAlreadySaved" }],
      });
      expect(states.OutcomeAlreadySaved).toMatchObject({ Type: "Succeed" });
    });

    test("a failed report loses its approval, and then the workflow fails", () => {
      // Without a ResultPath of null, the next state would not know the report's id.
      expect(states.MarkFailed).toMatchObject({ ResultPath: null, Next: "DropApproval" });
      expect(states.DropApproval).toMatchObject({
        Parameters: { Key: { sk: { S: "APPROVAL" } } },
        Next: "ReviewFailed",
      });
      expect(states.ReviewFailed).toMatchObject({ Type: "Fail" });
    });

    test.each(steps)("marks the report as failed if %s fails", (_name, state) => {
      expect(state).toMatchObject({
        Catch: expect.arrayContaining([{
          ErrorEquals: ["States.ALL"],
          ResultPath: "$.error",
          Next: "MarkFailed",
        }]),
      });
    });
  });

  describe("reports API", () => {
    test("has its name and exactly the expected routes", () => {
      template.hasResourceProperties("AWS::ApiGatewayV2::Api", { Name: "ea-test-reports-api" });
      template.resourceCountIs("AWS::ApiGatewayV2::Route", ROUTES.length);
      ROUTES.forEach((RouteKey) => template.hasResourceProperties("AWS::ApiGatewayV2::Route", { RouteKey }));
    });

    test("every route needs an access token of the page's client", () => {
      template.allResourcesProperties("AWS::ApiGatewayV2::Route", {
        AuthorizationType: "JWT",
        AuthorizationScopes: ["openid", "aws.cognito.signin.user.admin"],
      });
      template.hasResourceProperties("AWS::ApiGatewayV2::Authorizer", {
        Name: "ea-test-users-authorizer",
        JwtConfiguration: { Audience: [{ Ref: Match.stringLikeRegexp("PageClient") }] },
      });
    });
  });
});

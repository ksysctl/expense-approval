import { CfnOutput, RemovalPolicy, Stack, type StackProps } from "aws-cdk-lib";
import { HttpApi, HttpMethod } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { ManagedPolicy, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { BlockPublicAccess, Bucket, BucketEncryption } from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import { resourceName } from "./naming";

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

export class ExpenseApprovalStack extends Stack {
  constructor(scope: Construct, id: string, props: ExpenseApprovalStackProps) {
    super(scope, id, props);
    const { stage } = props;

    const table = new Table(this, "ReportsTable", {
      tableName: resourceName({ stage: props.stage, name: "reports", type: "table" }),
      partitionKey: { name: "pk", type: AttributeType.STRING },
      sortKey: { name: "sk", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      // Practice data only: `npm run destroy` must leave nothing behind.
      removalPolicy: RemovalPolicy.DESTROY,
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

    const createReport = new NodejsFunction(this, "CreateReport", {
      functionName: resourceName({ stage: props.stage, name: "create-report", type: "post" }),
      role: new Role(this, "CreateReportRole", {
        roleName: resourceName({ stage: props.stage, name: "create-report", type: "role" }),
        assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
        managedPolicies: [ManagedPolicy.fromAwsManagedPolicyName("service-role/AWSLambdaBasicExecutionRole")],
      }),
      entry: "src/backend/api/create-report.ts",
      runtime: Runtime.NODEJS_24_X,
      environment: { TABLE_NAME: table.tableName },
      // MiniStack runs Lambdas as local processes, without the AWS SDK that the
      // real runtime provides, so the SDK has to be in the bundle.
      bundling: { externalModules: [] },
    });
    table.grant(createReport, "dynamodb:PutItem");

    const api = new HttpApi(this, "ReportsApi", {
      apiName: resourceName({ stage: props.stage, name: "reports", type: "api" }),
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

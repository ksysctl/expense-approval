import type { ITable } from "aws-cdk-lib/aws-dynamodb";
import { CorsHttpMethod, HttpApi, HttpMethod } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import type { IBucket } from "aws-cdk-lib/aws-s3";
import type { StateMachine } from "aws-cdk-lib/aws-stepfunctions";
import type { Construct } from "constructs";
import { resourceName } from "./naming";
import { createNodeLambda } from "./node-lambda";

export interface ReportsApiProps {
  readonly stage: string;
  readonly table: ITable;
  readonly uploads: IBucket;
  readonly workflow: StateMachine;
  readonly pageOrigin: string;
}

const METHODS = { get: HttpMethod.GET, post: HttpMethod.POST } as const;

interface Endpoint {
  readonly id: string;
  readonly name: string;
  readonly type: keyof typeof METHODS;
  readonly path: string;
  readonly environment?: Readonly<Record<string, string>>;
}

export const createReportsApi = (scope: Construct, props: ReportsApiProps): HttpApi => {
  const { stage, table, uploads, workflow, pageOrigin } = props;
  const api = new HttpApi(scope, "ReportsApi", {
    apiName: resourceName({ stage, name: "reports", type: "api" }),
    corsPreflight: {
      allowOrigins: [pageOrigin],
      allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST],
      allowHeaders: ["content-type"],
    },
  });

  const addEndpoint = ({ id, name, type, path, environment }: Endpoint): NodejsFunction => {
    const endpoint = createNodeLambda(scope, id, {
      stage,
      name,
      type,
      entry: `src/backend/api/${name}.ts`,
      environment: { TABLE_NAME: table.tableName, ...environment },
    });
    api.addRoutes({
      path,
      methods: [METHODS[type]],
      integration: new HttpLambdaIntegration(`${id}Integration`, endpoint),
    });
    return endpoint;
  };

  const createReport = addEndpoint({
    id: "CreateReport",
    name: "create-report",
    type: "post",
    path: "/reports",
    environment: { UPLOADS_BUCKET: uploads.bucketName },
  });
  table.grant(createReport, "dynamodb:PutItem");
  // A presigned URL carries the permissions of the function that signed it.
  createReport.addToRolePolicy(
    new PolicyStatement({ actions: ["s3:PutObject"], resources: [uploads.arnForObjects("*")] }),
  );

  const listReports = addEndpoint({ id: "ListReports", name: "list-reports", type: "get", path: "/reports" });
  table.grant(listReports, "dynamodb:Query");

  const viewReport = addEndpoint({ id: "ViewReport", name: "view-report", type: "get", path: "/reports/{id}" });
  table.grant(viewReport, "dynamodb:Query");

  const decideReport = addEndpoint({
    id: "DecideReport",
    name: "decide-report",
    type: "post",
    path: "/reports/{id}/decision",
  });
  table.grant(decideReport, "dynamodb:GetItem");
  workflow.grant(decideReport, "states:SendTaskSuccess");

  return api;
};

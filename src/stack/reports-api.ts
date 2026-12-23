import type { ITable } from "aws-cdk-lib/aws-dynamodb";
import { CorsHttpMethod, HttpApi, HttpMethod } from "aws-cdk-lib/aws-apigatewayv2";
import { HttpUserPoolAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { OAuthScope } from "aws-cdk-lib/aws-cognito";
import { PolicyStatement } from "aws-cdk-lib/aws-iam";
import type { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import type { ILogGroup } from "aws-cdk-lib/aws-logs";
import type { IBucket } from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";
import { resourceName } from "./naming";
import { createNodeLambda } from "./node-lambda";
import type { SignIn } from "./sign-in";

/** The resources that the endpoints use. */
export interface ReportsApiProps {
  readonly stage: string;
  readonly table: ITable;
  readonly uploads: IBucket;
  readonly logGroup: ILogGroup;
  readonly pageOrigin: string;
  readonly signIn: Pick<SignIn, "pool" | "client">;
}

// A token needs one of these. An ID token has no scopes, so only access tokens pass.
// The page's sign-in gives "openid", and the end-to-end check's gives the other one.
const ACCESS_SCOPES = [OAuthScope.OPENID, OAuthScope.COGNITO_ADMIN].map(({ scopeName }) => scopeName);

const METHODS = { get: HttpMethod.GET, post: HttpMethod.POST } as const;

/** One route and the Lambda behind it. `name` is also the name of the handler's file. */
interface Endpoint {
  readonly id: string;
  readonly name: string;
  readonly type: keyof typeof METHODS;
  readonly path: string;
  readonly environment?: Readonly<Record<string, string>>;
}

/**
 * Creates the HTTP API. Every route needs an access token, and each Lambda gets only the actions it
 * uses.
 *
 * @param {Construct} scope - The CDK construct that will contain the resources.
 * @param {ReportsApiProps} props - The stage, and the resources behind the API.
 * @returns {HttpApi} The API, with all its routes.
 */
export const createReportsApi = (scope: Construct, props: ReportsApiProps): HttpApi => {
  const { stage, table, uploads, logGroup, pageOrigin, signIn } = props;
  const api = new HttpApi(scope, "ReportsApi", {
    apiName: resourceName({ stage, name: "reports", type: "api" }),
    corsPreflight: {
      allowOrigins: [pageOrigin],
      allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST],
      allowHeaders: ["authorization", "content-type"],
    },
    defaultAuthorizer: new HttpUserPoolAuthorizer("SignedInUsers", signIn.pool, {
      authorizerName: resourceName({ stage, name: "users", type: "authorizer" }),
      userPoolClients: [signIn.client],
    }),
    defaultAuthorizationScopes: ACCESS_SCOPES,
  });

  /**
   * Adds a route with its own Lambda, which is returned so that it can get permissions.
   *
   * @param {Endpoint} endpoint - The route, and the handler that answers it.
   * @returns {NodejsFunction} The endpoint's function.
   */
  const addEndpoint = ({ id, name, type, path, environment }: Endpoint): NodejsFunction => {
    const endpoint = createNodeLambda(scope, id, {
      stage,
      name,
      type,
      entry: `src/backend/api/${name}.ts`,
      environment: { TABLE_NAME: table.tableName, ...environment },
      logGroup,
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

  const listReports = addEndpoint({
    id: "ListReports",
    name: "list-reports",
    type: "get",
    path: "/reports",
  });
  table.grant(listReports, "dynamodb:Query");

  const viewReport = addEndpoint({
    id: "ViewReport",
    name: "view-report",
    type: "get",
    path: "/reports/{id}",
  });
  table.grant(viewReport, "dynamodb:Query");

  const decideReport = addEndpoint({
    id: "DecideReport",
    name: "decide-report",
    type: "post",
    path: "/reports/{id}/decision",
  });
  table.grant(decideReport, "dynamodb:GetItem");
  // AWS has no resource type for this action, so a grant on the workflow's ARN allows nothing. The
  // task token says which execution resumes, and the handler checks the role and the owner first.
  // https://docs.aws.amazon.com/service-authorization/latest/reference/list_stepfunctions.html
  decideReport.addToRolePolicy(
    new PolicyStatement({ actions: ["states:SendTaskSuccess"], resources: ["*"] }),
  );

  return api;
};

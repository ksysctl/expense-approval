import type { Duration } from "aws-cdk-lib";
import { ManagedPolicy, Role, ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import type { ILogGroup } from "aws-cdk-lib/aws-logs";
import type { Construct } from "constructs";
import { resourceName, type LambdaType } from "./naming";

/** What differs between the app's Lambdas. */
export interface NodeLambdaProps {
  readonly stage: string;
  readonly name: string;
  readonly type: LambdaType;
  readonly entry: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly logGroup: ILogGroup;
  readonly timeout?: Duration;
}

/**
 * Each function gets its own role, so a grant to one never reaches another.
 *
 * @param {Construct} scope - The CDK construct that will contain the resources.
 * @param {string} id - The construct's id, unique in its scope.
 * @param {NodeLambdaProps} props - The name, code and settings of the function.
 * @returns {NodejsFunction} The function, without permissions except for its own logs.
 */
export const createNodeLambda = (scope: Construct, id: string, props: NodeLambdaProps): NodejsFunction => {
  const { stage, name, type, entry, environment, logGroup, timeout } = props;

  return new NodejsFunction(scope, id, {
    functionName: resourceName({ stage, name, type }),
    role: new Role(scope, `${id}Role`, {
      roleName: resourceName({ stage, name, type: "role" }),
      assumedBy: new ServicePrincipal("lambda.amazonaws.com"),
      managedPolicies: [ManagedPolicy.fromAwsManagedPolicyName("service-role/AWSLambdaBasicExecutionRole")],
    }),
    entry,
    runtime: Runtime.NODEJS_24_X,
    environment,
    logGroup,
    timeout,
    // MiniStack runs Lambdas as local processes, without the AWS SDK that the
    // real runtime provides, so the SDK has to be in the bundle.
    bundling: { externalModules: [] },
  });
};

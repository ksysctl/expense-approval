/** What a resource is. It ends the resource's name. */
export type ResourceType =
  | LambdaType
  | "api"
  | "authorizer"
  | "bucket"
  | "client"
  | "dlq"
  | "login"
  | "logs"
  | "oac"
  | "pool"
  | "queue"
  | "role"
  | "stack"
  | "table"
  | "web"
  | "workflow";

/**
 * What starts a Lambda: an HTTP method for a REST endpoint, "queue" for a queue reader,
 * "step" for a workflow, "trigger" for an event or a schedule.
 */
export type LambdaType = "get" | "post" | "queue" | "step" | "trigger";

/** The parts of a resource's name. */
export interface ResourceId {
  readonly stage: string;
  readonly name: string;
  readonly type: ResourceType;
}

const PREFIX = "ea";
const DEFAULT_STAGE = "dev";

// 1 to 10 lowercase letters or digits, starting with a letter. No dashes: they separate the
// parts of a name. Matches "dev" and "pr42"; rejects "Dev", "my-stage" and "42".
// https://regex101.com/?flavor=javascript&regex=%5E%5Ba-z%5D%5Ba-z0-9%5D%7B0%2C9%7D%24&flags=gm&testString=dev%0Apr42%0ADev%0Amy-stage%0A42
const STAGE_PATTERN = /^[a-z][a-z0-9]{0,9}$/;

/**
 * The stage from `STAGE`.
 *
 * @returns {string} The stage, or `dev` if `STAGE` is not set.
 * @throws {Error} If the stage could not be part of a resource name.
 */
export const currentStage = (): string => {
  const stage = process.env.STAGE || DEFAULT_STAGE;

  if (!STAGE_PATTERN.test(stage)) {
    throw new Error(`STAGE "${stage}" must be 1 to 10 lowercase letters or digits, starting with a letter`);
  }

  return stage;
};

/**
 * The only place that builds names: <prefix>-<stage>-<name>-<type>.
 *
 * @param {ResourceId} resource - The stage, name and type of the resource.
 * @returns {string} The full name, such as `ea-dev-reports-table`.
 */
export const resourceName = ({ stage, name, type }: ResourceId): string =>
  [PREFIX, stage, name, type].join("-");

/**
 * The name of the CloudFormation stack, which the scripts also need to find its outputs.
 *
 * @param {string} stage - The stage to deploy to.
 * @returns {string} The full name, such as `ea-dev-expense-approval-stack`.
 */
export const stackName = (stage: string): string =>
  resourceName({ stage, name: "expense-approval", type: "stack" });

import { CloudFormationClient, DescribeStacksCommand, type Stack } from "@aws-sdk/client-cloudformation";
import { currentStage, stackName, StackOutput } from "../src/stack";

const STACK = stackName(currentStage());

/**
 * Tells a stack that is not deployed from other failures. CloudFormation has no error of its own for
 * it.
 *
 * @param {unknown} err - What CloudFormation threw.
 * @returns {boolean} Whether there is no such stack.
 */
const isMissingStack = (err: unknown): boolean =>
  err instanceof Error && err.name === "ValidationError" && err.message.includes("does not exist");

/**
 * Finds the stack of the current stage, in the account and region of the current credentials.
 *
 * @returns {Promise<Stack | undefined>} The stack, or `undefined` if it is not deployed there.
 * @throws {Error} If CloudFormation cannot be asked.
 */
const findStack = async (): Promise<Stack | undefined> => {
  try {
    const { Stacks = [] } = await new CloudFormationClient().send(new DescribeStacksCommand({ StackName: STACK }));

    return Stacks[0];
  } catch (err) {
    if (isMissingStack(err)) return undefined;

    throw err;
  }
};

const stack = await findStack();

if (!stack) {
  throw new Error(
    `there is no ${STACK} in this account and region: check TARGET, STAGE and your credentials, or run "npm run deploy"`,
  );
}

// Asked from CloudFormation and never kept in a file: a file can be from another account, region or
// target, and `npm run destroy` would then empty the wrong buckets.
const { Outputs = [] } = stack;

/**
 * Reads an output of the deployed stack.
 *
 * @param {StackOutput} name - Which output to read.
 * @returns {string} The output's value.
 * @throws {Error} If the stack has no such output, because a deploy failed or is older than it.
 */
export const readOutput = (name: StackOutput): string => {
  const value = Outputs.find(({ OutputKey }) => OutputKey === name)?.OutputValue;

  if (!value) throw new Error(`${STACK} has no output ${name}: see "Missing outputs" in README.md`);

  return value;
};

/**
 * The amazonaws.com URL does not resolve to MiniStack, which serves the API under a path instead.
 *
 * @returns {string} The API's base URL, without a slash at the end.
 */
export const apiUrl = (): string => {
  const localEndpoint = process.env.AWS_ENDPOINT_URL;

  return localEndpoint
    ? new URL(`/_aws/execute-api/${readOutput(StackOutput.ApiId)}/$default`, localEndpoint).href
    : readOutput(StackOutput.ApiUrl);
};

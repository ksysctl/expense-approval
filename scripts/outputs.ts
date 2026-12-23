import { readFileSync } from "node:fs";
import { isRecord } from "../src/types";
import { currentStage, stackName, StackOutput } from "../src/stack";

/**
 * Reads a value that the last deploy of the current stage wrote to its outputs file.
 *
 * @param {StackOutput} name - Which output to read.
 * @returns {string} The output's value.
 * @throws {Error} If the stage has no such output, usually because it is not deployed.
 */
export const readOutput = (name: StackOutput): string => {
  const stage = currentStage();
  const file = `cdk-outputs.${stage}.json`;
  const outputs: unknown = JSON.parse(readFileSync(file, "utf8"));
  const stackOutputs = isRecord(outputs) ? outputs[stackName(stage)] : undefined;
  const value = isRecord(stackOutputs) ? stackOutputs[name] : undefined;

  if (typeof value !== "string") throw new Error(`${file} has no ${name}: run "npm run deploy" first`);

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

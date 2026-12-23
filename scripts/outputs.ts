import { readFileSync } from "node:fs";
import { STACK_NAME } from "../lib/expense-approval-stack";

type OutputName = "TableName" | "ApiId" | "ApiUrl";

const OUTPUTS_FILE = "cdk-outputs.json";

/** Read one stack output saved by `npm run deploy`. */
export function readOutput(name: OutputName): string {
  const outputs: unknown = JSON.parse(readFileSync(OUTPUTS_FILE, "utf8"));
  const value = [STACK_NAME, name].reduce<unknown>(
    (node, key) => (typeof node === "object" && node !== null ? Reflect.get(node, key) : undefined),
    outputs,
  );
  if (typeof value !== "string") throw new Error(`${OUTPUTS_FILE} has no ${name}: run "npm run deploy" first`);
  return value;
}

/** The amazonaws.com URL does not resolve to MiniStack, which serves the API under a path instead. */
export function apiUrl(): string {
  const localEndpoint = process.env.AWS_ENDPOINT_URL;
  return localEndpoint
    ? `${localEndpoint}/_aws/execute-api/${readOutput("ApiId")}/$default`
    : readOutput("ApiUrl");
}

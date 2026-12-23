import { readFileSync } from "node:fs";
import { currentStage, stackName } from "../src/stack/naming";

type OutputName = "TableName" | "ApiId" | "ApiUrl";

/** Read one stack output saved by `npm run deploy`. */
export function readOutput(name: OutputName): string {
  const stage = currentStage();
  const file = `cdk-outputs.${stage}.json`;
  const outputs: unknown = JSON.parse(readFileSync(file, "utf8"));
  const value = [stackName(stage), name].reduce<unknown>(
    (node, key) => (typeof node === "object" && node !== null ? Reflect.get(node, key) : undefined),
    outputs,
  );
  if (typeof value !== "string") throw new Error(`${file} has no ${name}: run "npm run deploy" first`);
  return value;
}

/** The amazonaws.com URL does not resolve to MiniStack, which serves the API under a path instead. */
export function apiUrl(): string {
  const localEndpoint = process.env.AWS_ENDPOINT_URL;
  return localEndpoint
    ? `${localEndpoint}/_aws/execute-api/${readOutput("ApiId")}/$default`
    : readOutput("ApiUrl");
}

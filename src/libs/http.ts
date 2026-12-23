import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { HttpStatus, isRecord } from "../types";

/** The caller's mistake: `message` is sent back to them. */
export class RequestError extends Error {
  override readonly name = "RequestError";

  /** Takes the status to answer with, and the message for the caller. */
  constructor(
    readonly status: HttpStatus,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** What an endpoint returns, before it becomes an API Gateway response. */
export interface ApiResult {
  readonly status: HttpStatus;
  readonly body: object;
}

/** Turns a result into the JSON response that API Gateway expects. */
const toResponse = ({ status, body }: ApiResult): APIGatewayProxyStructuredResultV2 => ({
  statusCode: status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** Runs an endpoint, and answers its request errors. */
export const respond = async (run: () => Promise<ApiResult>): Promise<APIGatewayProxyStructuredResultV2> => {
  try {
    return toResponse(await run());
  } catch (err) {
    // Anything else is our fault: rethrow, so it is logged and returned as a 500.
    if (!(err instanceof RequestError)) throw err;
    return toResponse({ status: err.status, body: { error: err.message } });
  }
};

export type JsonObject = Readonly<Record<string, unknown>>;

/** Parses JSON, and blames the caller with a 400 if it is broken. */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new RequestError(HttpStatus.BadRequest, "body must be valid JSON", { cause: err });
  }
};

/** Reads the body as a JSON object. API Gateway may deliver it in base64. */
export const readJsonBody = ({
  body = "",
  isBase64Encoded,
}: Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded">): JsonObject => {
  const parsed = parseJson(isBase64Encoded ? Buffer.from(body, "base64").toString() : body);
  if (!isRecord(parsed)) throw new RequestError(HttpStatus.BadRequest, "body must be a JSON object");
  return parsed;
};

/** Reads a trimmed text field, and throws a 400 if it is missing or blank. */
export const requireText = (source: JsonObject, field: string): string => {
  const value = source[field];
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new RequestError(HttpStatus.BadRequest, `"${field}" must be a non-empty string`);
  return text;
};

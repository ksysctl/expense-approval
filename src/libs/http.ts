import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { HttpStatus, isRecord } from "../types";

/** The caller's mistake: `message` is sent back to them. */
export class RequestError extends Error {
  override readonly name = "RequestError";

  /**
   * Takes the status to answer with, and the message for the caller.
   *
   * @param {HttpStatus} status - The HTTP status to answer with.
   * @param {string} message - Sent back to the caller.
   * @param {ErrorOptions} [options] - The `cause`, which is never sent.
   */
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

/**
 * Turns a result into the JSON response that API Gateway expects.
 *
 * @param {ApiResult} result - The status, and the body before it is JSON.
 * @returns {APIGatewayProxyStructuredResultV2} The response for API Gateway.
 */
const toResponse = ({ status, body }: ApiResult): APIGatewayProxyStructuredResultV2 => ({
  statusCode: status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/**
 * Runs an endpoint, and answers its request errors.
 *
 * @param {() => Promise<ApiResult>} run - The endpoint's work.
 * @returns {Promise<APIGatewayProxyStructuredResultV2>} The endpoint's result, or the answer to its
 *   `RequestError`.
 * @throws {Error} Anything unexpected, for Lambda to log it and API Gateway to answer 500.
 */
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

/**
 * Parses JSON, and blames the caller with a 400 if it is broken.
 *
 * @param {string} text - The JSON text.
 * @returns {unknown} The value, of any shape.
 * @throws {RequestError} A 400 if the text is not JSON.
 */
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new RequestError(HttpStatus.BadRequest, "body must be valid JSON", { cause: err });
  }
};

/**
 * Reads the body as a JSON object. API Gateway may deliver it in base64.
 *
 * @param {Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded">} event - The parts of the
 *   request that hold the body.
 * @returns {JsonObject} The body, with fields that are not checked yet.
 * @throws {RequestError} A 400 if the body is not a JSON object.
 */
export const readJsonBody = ({
  body = "",
  isBase64Encoded,
}: Pick<APIGatewayProxyEventV2, "body" | "isBase64Encoded">): JsonObject => {
  const parsed = parseJson(isBase64Encoded ? Buffer.from(body, "base64").toString() : body);

  if (!isRecord(parsed)) throw new RequestError(HttpStatus.BadRequest, "body must be a JSON object");

  return parsed;
};

/**
 * Reads a trimmed text field, and throws a 400 if it is missing or blank.
 *
 * @param {JsonObject} source - The object to read from.
 * @param {string} field - The field's name, also used in the error.
 * @returns {string} The text without spaces around it.
 * @throws {RequestError} A 400 if the field is not text, or is blank.
 */
export const requireText = (source: JsonObject, field: string): string => {
  const value = source[field];
  const text = typeof value === "string" ? value.trim() : "";

  if (!text) throw new RequestError(HttpStatus.BadRequest, `"${field}" must be a non-empty string`);

  return text;
};

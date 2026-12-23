import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import type { HttpStatus } from "../types";
import { RequestError } from "./http";
import { LocalHandler } from "./local-handler";
import type { Logger } from "./logger";
import { readRequestIds, type SignedInEvent } from "./users";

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

/** The handler that every REST endpoint extends. It turns results and request errors into responses. */
export abstract class ApiHandler<Event extends SignedInEvent> extends LocalHandler<
  Event,
  APIGatewayProxyStructuredResultV2
> {
  protected readonly readIds = readRequestIds;

  /**
   * Does the work of the endpoint.
   *
   * @param {Event} event - The request.
   * @param {Logger} logger - A logger that knows the request.
   * @returns {Promise<ApiResult>} What to answer.
   * @throws {RequestError} If the caller made a mistake. It becomes the answer.
   */
  protected abstract answer(event: Event, logger: Logger): Promise<ApiResult>;

  /**
   * Answers the request, and logs the outcome.
   *
   * @param {Event} event - The request.
   * @param {Logger} logger - A logger that knows the request.
   * @returns {Promise<APIGatewayProxyStructuredResultV2>} The response for API Gateway, also for the
   *   caller's mistakes.
   * @throws {Error} Anything unexpected, for `LocalHandler` to log it and API Gateway to answer 500.
   */
  protected async run(event: Event, logger: Logger): Promise<APIGatewayProxyStructuredResultV2> {
    try {
      const result = await this.answer(event, logger);
      logger.info("request answered", { status: result.status });

      return toResponse(result);
    } catch (err) {
      // Anything else is our fault: rethrow, so it is logged and returned as a 500.
      if (!(err instanceof RequestError)) throw err;

      logger.warn("request refused", { status: err.status, reason: err.message });

      return toResponse({
        status: err.status,
        body: { error: err.message },
      });
    }
  }
}

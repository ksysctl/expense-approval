import type { Context } from "aws-lambda";
import { Logger, type LogFields } from "./logger";

/** The parts of Lambda's context that identify an invocation. */
export type InvocationContext = Readonly<Pick<Context, "awsRequestId" | "functionName">>;

/**
 * The identifiers for the logs of a workflow step.
 *
 * @param {{ readonly reportId: string }} input - The step's input.
 * @returns {LogFields} The report's id.
 */
export const readStepIds = ({ reportId }: { readonly reportId: string }): LogFields => ({ reportId });

/**
 * The default handler, which every Lambda extends. One instance serves all invocations, so a
 * subclass must not keep anything about a single one in its fields.
 */
export abstract class LocalHandler<Event, Result> {
  /** Picks the identifiers for the logs from the event. It must not throw. */
  protected abstract readonly readIds: (event: Event) => LogFields;

  /**
   * Does the work of the Lambda.
   *
   * @param {Event} event - What started the Lambda.
   * @param {Logger} logger - A logger that knows the invocation.
   * @returns {Promise<Result>} What the Lambda answers.
   */
  protected abstract run(event: Event, logger: Logger): Promise<Result>;

  /**
   * What Lambda calls. Runs the work, and logs any error that it throws. An arrow function, so that
   * it keeps its `this` when it is exported on its own.
   *
   * @param {Event} event - What started the Lambda.
   * @param {InvocationContext} context - What Lambda says about this invocation.
   * @returns {Promise<Result>} The result of `run`.
   * @throws {Error} Whatever `run` throws, so that AWS still retries or answers with a 500.
   */
  readonly handle = async (event: Event, { awsRequestId, functionName }: InvocationContext): Promise<Result> => {
    const logger = new Logger({
      function: functionName,
      requestId: awsRequestId,
      ...this.readIds(event),
    });

    try {
      return await this.run(event, logger);
    } catch (err) {
      logger.error("unexpected error", err);

      throw err;
    }
  };
}

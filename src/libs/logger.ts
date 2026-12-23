/** Identifiers and details of a log line. Never put a token or a presigned URL in one. */
export type LogFields = Readonly<Record<string, unknown>>;

type LogLevel = "info" | "warn" | "error";

/**
 * The parts of an error worth logging: JSON leaves all of them out by itself. The `cause` is left
 * out on purpose, because it can quote what the caller sent.
 *
 * @param {unknown} err - Whatever was thrown.
 * @returns {LogFields} The error's name, message and stack, or its text if it is not an `Error`.
 */
const describeError = (err: unknown): LogFields =>
  err instanceof Error ? {
    name: err.name,
    message: err.message,
    stack: err.stack,
  } : { message: String(err) };

/** Writes one line of JSON per event, so CloudWatch can search by any field. */
export class Logger {
  /**
   * Takes the identifiers that every line of this logger repeats.
   *
   * @param {LogFields} ids - Such as `requestId` and `reportId`.
   */
  constructor(private readonly ids: LogFields) {}

  /**
   * Makes a logger for a part of the work, such as one message of a batch.
   *
   * @param {LogFields} ids - Added to the identifiers of this logger.
   * @returns {Logger} The new logger. This one does not change.
   */
  with(ids: LogFields): Logger {
    return new Logger({ ...this.ids, ...ids });
  }

  /**
   * Logs a normal event.
   *
   * @param {string} message - What happened. Keep it constant, and put what varies in the fields.
   * @param {LogFields} [fields] - Details of this event only.
   */
  info(message: string, fields?: LogFields): void {
    this.write("info", message, fields);
  }

  /**
   * Logs something refused or unusual that needs no fix, such as a caller's mistake.
   *
   * @param {string} message - What happened.
   * @param {LogFields} [fields] - Details of this event only.
   */
  warn(message: string, fields?: LogFields): void {
    this.write("warn", message, fields);
  }

  /**
   * Logs a failure that somebody has to look at.
   *
   * @param {string} message - What failed.
   * @param {unknown} err - What was thrown.
   */
  error(message: string, err: unknown): void {
    this.write("error", message, { error: describeError(err) });
  }

  /**
   * Writes the line.
   *
   * @param {LogLevel} level - How serious it is.
   * @param {string} message - What happened.
   * @param {LogFields} [fields] - Details of this event only.
   */
  private write(level: LogLevel, message: string, fields?: LogFields): void {
    const line = { timestamp: new Date().toISOString(), level, message, ...this.ids, ...fields };
    // Not "console": on AWS it puts text before the JSON, which breaks CloudWatch's JSON filters.
    process.stdout.write(`${JSON.stringify(line)}\n`);
  }
}

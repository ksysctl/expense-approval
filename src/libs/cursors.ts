import { HttpStatus, isRecord, type ReportItem, type ReportStatus } from "../types";
import { RequestError, type JsonObject } from "./http";
import { reportIdFromPk, reportKey } from "./reports";

/** Where a page of the `by-status` index ended: the keys of the index and of the table. */
export type StatusIndexKey = Pick<ReportItem, "pk" | "sk" | "status" | "createdAt">;

// The form of `randomUUID`, which makes the ids of reports. Also keeps the key short enough for
// DynamoDB. Matches "3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f"; rejects "42" and
// "3F2B8C1E-9A4D-4C6B-8E2F-1A2B3C4D5E6F".
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5Cda-f%5D%7B8%7D%28-%5B%5Cda-f%5D%7B4%7D%29%7B3%7D-%5B%5Cda-f%5D%7B12%7D%24&flags=gm&testString=3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f%0A42%0A3F2B8C1E-9A4D-4C6B-8E2F-1A2B3C4D5E6F
const ID_PATTERN = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/**
 * Accepts only times as `createdAt` has them.
 *
 * @param {string} text - The time to check.
 * @returns {boolean} Whether it is what `toISOString` would write.
 */
const isIsoTime = (text: string): boolean => {
  const time = new Date(text);

  return !Number.isNaN(time.getTime()) && time.toISOString() === text;
};

/**
 * Decodes a cursor without trusting it.
 *
 * @param {string} cursor - The text from the caller.
 * @returns {unknown} The value, of any shape, or `undefined` if the text holds no JSON.
 */
const decode = (cursor: string): unknown => {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString());
  } catch {
    return undefined;
  }
};

/**
 * Turns the end of a page into text for the caller, who sends it back to get the next page. It is
 * not a secret: it only holds what the last report of the page shows.
 *
 * @param {JsonObject} lastKey - The `LastEvaluatedKey` of a query on the `by-status` index.
 * @returns {string} The cursor, safe to use in a URL.
 */
export const toCursor = ({ pk, status, createdAt }: JsonObject): string =>
  Buffer.from(JSON.stringify({
    status,
    createdAt,
    id: reportIdFromPk(String(pk)),
  })).toString("base64url");

/**
 * Checks a cursor from a caller, and turns it back into the key where the next page starts.
 *
 * @param {string} cursor - The text from the caller.
 * @param {ReportStatus} status - The status that the caller lists. A cursor works for one only.
 * @returns {StatusIndexKey} The key for `ExclusiveStartKey`.
 * @throws {RequestError} A 400 if the cursor is broken, or belongs to another status.
 */
export const readCursor = (cursor: string, status: ReportStatus): StatusIndexKey => {
  const position = decode(cursor);

  if (
    !isRecord(position) ||
    typeof position.id !== "string" ||
    typeof position.createdAt !== "string" ||
    !ID_PATTERN.test(position.id) ||
    !isIsoTime(position.createdAt)
  ) {
    throw new RequestError(HttpStatus.BadRequest, '"cursor" must be the "nextCursor" of an earlier answer');
  }
  if (position.status !== status) {
    throw new RequestError(HttpStatus.BadRequest, '"cursor" belongs to a list with another status');
  }

  return { ...reportKey(position.id), status, createdAt: position.createdAt };
};

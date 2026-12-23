import { DECISION_STATUSES, HttpStatus, type Decision } from "../types";
import { RequestError, requireText, type JsonObject } from "./http";

// The comment passes through the workflow, whose whole state must stay below 256 KiB.
const MAX_COMMENT_LENGTH = 1000;

/**
 * Validates a decision. Who and when come from the caller, never from the request body.
 *
 * @param {JsonObject} body - The request body.
 * @param {Pick<Decision, "by" | "at">} author - Who decides, and when.
 * @returns {Decision} The decision, with a comment only if the body has one.
 * @throws {RequestError} A 400 if the decision or the comment is not valid.
 */
export const parseDecision = (body: JsonObject, { by, at }: Pick<Decision, "by" | "at">): Decision => {
  const status = DECISION_STATUSES.find((allowed) => allowed === body.decision);

  if (!status) {
    throw new RequestError(HttpStatus.BadRequest, `"decision" must be one of: ${DECISION_STATUSES.join(", ")}`);
  }

  const decision = { status, by, at };

  return body.comment === undefined
    ? decision
    : { ...decision, comment: requireText(body, "comment", MAX_COMMENT_LENGTH) };
};

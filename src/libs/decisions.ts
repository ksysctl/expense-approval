import { DECISION_STATUSES, HttpStatus, type Decision } from "../types";
import { RequestError, requireText, type JsonObject } from "./http";

/** Validates a decision. Who and when come from the caller, never from the request body. */
export const parseDecision = (body: JsonObject, { by, at }: Pick<Decision, "by" | "at">): Decision => {
  const status = DECISION_STATUSES.find((allowed) => allowed === body.decision);
  if (!status) {
    throw new RequestError(HttpStatus.BadRequest, `"decision" must be one of: ${DECISION_STATUSES.join(", ")}`);
  }
  const decision = { status, by, at };
  return body.comment === undefined ? decision : { ...decision, comment: requireText(body, "comment") };
};

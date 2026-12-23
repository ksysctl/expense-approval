import type { SignedInEvent } from "../../../src/libs";

/** The part of a request that API Gateway adds for a signed-in person. */
export const signedInAs = (username: string, ...groups: readonly string[]): SignedInEvent => ({
  requestContext: {
    authorizer: {
      jwt: { claims: { username, ...(groups.length ? { "cognito:groups": `[${groups.join(" ")}]` } : {}) } },
    },
  },
});

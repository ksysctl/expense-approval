import { describe, expect, test } from "vitest";
import { canView, readUser, requireManager } from "../../src/libs";

/**
 * Reads the user from a request whose token has these claims.
 *
 * @param {Readonly<Record<string, unknown>>} claims - The claims in the token.
 * @returns {ReturnType<typeof readUser>} The user that `readUser` finds.
 */
const readClaims = (claims: Readonly<Record<string, unknown>>): ReturnType<typeof readUser> =>
  readUser({
    requestContext: {
      requestId: "api-request-1",
      authorizer: { jwt: { claims } },
    },
  });

describe("users", () => {
  describe("readUser", () => {
    test.each([
      { groups: undefined, isManager: false },
      { groups: "[managers]", isManager: true },
      { groups: "[auditors managers]", isManager: true },
      { groups: "[managers-in-training]", isManager: false },
      { groups: "managers", isManager: false },
    ])("reads the groups $groups", ({ groups, isManager }) => {
      expect(readClaims({
        username: "ana",
        "cognito:groups": groups,
      })).toEqual({ name: "ana", isManager });
    });

    test("fails without a username, so a wrong setup never lets somebody in", () => {
      expect(() => readClaims({})).toThrow("the token has no username");
    });
  });

  describe("requireManager", () => {
    test("refuses only employees", () => {
      expect(() => requireManager({
        name: "ana",
        isManager: false,
      })).toThrow("only managers can do this");
      expect(() => requireManager({ name: "luis", isManager: true })).not.toThrow();
    });
  });

  describe("canView", () => {
    test.each([
      { user: { name: "ana", isManager: false }, expected: true },
      { user: { name: "eva", isManager: false }, expected: false },
      { user: { name: "luis", isManager: true }, expected: true },
    ])("$user.name can view ana's report: $expected", ({ user, expected }) => {
      expect(canView(user, { employee: "ana" })).toBe(expected);
    });
  });
});

import { createHash } from "node:crypto";
import { afterEach, assert, beforeEach, describe, expect, test, vi } from "vitest";
import { clearSession, finishSignIn, readSession, signOut, startSignIn } from "../../src/web/session";

const CONFIG = { loginUrl: "https://login", clientId: "client", pageUrl: "https://page/" };
const IN_AN_HOUR = Date.now() / 1000 + 3600;

const fetchMock = vi.spyOn(globalThis, "fetch");

/**
 * An access token with these claims. Its signature is fake, because the page does not check it.
 *
 * @param {object} claims - The content of the token.
 * @returns {string} The token.
 */
const tokenWith = (claims: object): string => `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

/**
 * Fakes Cognito's next answer.
 *
 * @param {object} body - Sent as JSON.
 * @param {number} [status=200] - The HTTP status.
 */
const answer = (body: object, status = 200): void => {
  fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status }));
};

/**
 * Starts a sign-in, and returns the query that Cognito's page would get.
 *
 * @returns {Promise<URLSearchParams>} The query, with the state and the PKCE challenge.
 */
const beginSignIn = async (): Promise<URLSearchParams> =>
  new URL(await startSignIn(CONFIG, "#/reports/42")).searchParams;

/**
 * Goes through a whole sign-in that ends with this token.
 *
 * @param {string} token - The token that Cognito answers with.
 * @returns {Promise<string>} The hash that the person returns to.
 */
const signInWith = async (token: string): Promise<string> => {
  const state = (await beginSignIn()).get("state") ?? "";
  answer({ access_token: token });

  return finishSignIn(CONFIG, new URLSearchParams({ code: "code", state }));
};

describe("session", () => {
  beforeEach(() => {
    const items = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
  });

  describe("finishSignIn", () => {
    test("signs in with PKCE, and returns to where the person was", async () => {
      const query = await beginSignIn();
      const token = tokenWith({
        username: "josé",
        exp: IN_AN_HOUR,
        "cognito:groups": ["managers"],
      });
      answer({ access_token: token });
      const returned = new URLSearchParams({ code: "code", state: query.get("state") ?? "" });

      expect(await finishSignIn(CONFIG, returned)).toBe("#/reports/42");
      expect(readSession()).toEqual({
        token,
        user: { name: "josé", isManager: true },
      });
      const sent = fetchMock.mock.calls[0]?.[1]?.body;
      assert(sent instanceof URLSearchParams);
      const challenge = createHash("sha256").update(sent.get("code_verifier") ?? "").digest("base64url");
      expect(query.get("code_challenge")).toBe(challenge);
    });

    test.each([
      { name: "another state", returned: "code=code&state=other" },
      { name: "no code", returned: "error=access_denied" },
    ])("refuses a return with $name", async ({ returned }) => {
      await beginSignIn();
      await expect(finishSignIn(CONFIG, new URLSearchParams(returned))).rejects.toThrow("did not finish");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    test("refuses a return that this tab did not start", async () => {
      await expect(finishSignIn(CONFIG, new URLSearchParams({ code: "code" }))).rejects.toThrow("did not finish");
    });

    test("fails when Cognito refuses the code", async () => {
      const state = (await beginSignIn()).get("state") ?? "";
      answer({ error: "invalid_grant" }, 400);
      await expect(finishSignIn(CONFIG, new URLSearchParams({
        code: "code",
        state,
      }))).rejects.toThrow("did not finish");
    });
  });

  describe("readSession", () => {
    test("an employee is not a manager", async () => {
      await signInWith(tokenWith({ username: "ana", exp: IN_AN_HOUR }));
      expect(readSession()?.user).toEqual({ name: "ana", isManager: false });
    });

    test("is undefined when the token has expired", async () => {
      await signInWith(tokenWith({ username: "ana", exp: 1 }));
      expect(readSession()).toBeUndefined();
    });
  });

  describe("signOut", () => {
    test("ends the session here and in Cognito", async () => {
      await signInWith(tokenWith({ username: "ana", exp: IN_AN_HOUR }));
      expect(signOut(CONFIG)).toBe("https://login/logout?client_id=client&logout_uri=https%3A%2F%2Fpage%2F");
      expect(readSession()).toBeUndefined();
    });
  });

  describe("clearSession", () => {
    test("forgets the token", async () => {
      await signInWith(tokenWith({ username: "ana", exp: IN_AN_HOUR }));
      clearSession();
      expect(readSession()).toBeUndefined();
    });
  });
});

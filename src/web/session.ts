import { isRecord, MANAGERS_GROUP, type User } from "../types";

/** What the page needs to know to sign people in with Cognito. */
export interface SignInConfig {
  /** Where Cognito serves its sign-in page. */
  readonly loginUrl: string;
  readonly clientId: string;
  /** Has to be exactly the address that the user pool client allows. */
  readonly pageUrl: string;
}

/** The person who is signed in on this tab. */
export interface Session {
  readonly token: string;
  readonly user: User;
}

const TOKEN_KEY = "token";
const PENDING_KEY = "pending-sign-in";
const RANDOM_BYTES = 32;
const MS_PER_SECOND = 1000;

/**
 * Encodes bytes as PKCE requires: base64 for URLs, without padding.
 *
 * @param {Uint8Array} bytes - The bytes to encode.
 * @returns {string} The encoded text.
 */
const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/**
 * Decodes a part of a token. As UTF-8, or names with accents would break.
 *
 * @param {string} text - The encoded text.
 * @returns {string} The decoded text.
 */
const fromBase64Url = (text: string): string =>
  new TextDecoder().decode(
    Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0)),
  );

/**
 * A value that nobody can guess, for the PKCE verifier and the state.
 *
 * @returns {string} 32 random bytes, encoded for a URL.
 */
const randomText = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(RANDOM_BYTES)));

/**
 * Parses JSON that should be an object. Anything else becomes an empty one.
 *
 * @param {string} json - The JSON text.
 * @returns {Readonly<Record<string, unknown>>} The object, with fields that are not checked yet.
 * @throws {SyntaxError} If the text is not JSON.
 */
const parseRecord = (json: string): Readonly<Record<string, unknown>> => {
  const value: unknown = JSON.parse(json);

  return isRecord(value) ? value : {};
};

/** Forgets the token of this tab. The person stays signed in to Cognito. */
export const clearSession = (): void => sessionStorage.removeItem(TOKEN_KEY);

/**
 * Who signed in, until the token expires. Nothing checks the signature here: this only decides what
 * the page shows, and the API checks every request itself.
 *
 * @returns {Session | undefined} The session, or `undefined` if there is none or it expired.
 */
export const readSession = (): Session | undefined => {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const [, payload] = token?.split(".") ?? [];

  if (!token || !payload) return undefined;

  const { username, exp, "cognito:groups": groups } = parseRecord(fromBase64Url(payload));

  if (typeof username !== "string" || typeof exp !== "number" || exp * MS_PER_SECOND <= Date.now()) return undefined;

  return {
    token,
    user: { name: username, isManager: Array.isArray(groups) && groups.includes(MANAGERS_GROUP) },
  };
};

/**
 * The address of the sign-in page. Remembers what `finishSignIn` needs when the person returns.
 *
 * @param {SignInConfig} config - The addresses, and the client id.
 * @param {string} hash - Where the person was, to return there afterwards.
 * @returns {Promise<string>} The full address to send the person to.
 */
export const startSignIn = async ({ loginUrl, clientId, pageUrl }: SignInConfig, hash: string): Promise<string> => {
  const verifier = randomText();
  const state = randomText();
  sessionStorage.setItem(PENDING_KEY, JSON.stringify({ verifier, state, hash }));
  const challenge = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: pageUrl,
    scope: "openid",
    state,
    code_challenge: toBase64Url(challenge),
    code_challenge_method: "S256",
  });

  return `${loginUrl}/oauth2/authorize?${query}`;
};

/**
 * Trades the code that Cognito put in the address for a token.
 *
 * @param {SignInConfig} config - The addresses, and the client id.
 * @param {URLSearchParams} returned - The query that Cognito added to the page's address.
 * @returns {Promise<string>} The hash to go back to, or empty text.
 * @throws {Error} If the code is missing, is not for this tab, or is refused.
 */
export const finishSignIn = async (
  { loginUrl, clientId, pageUrl }: SignInConfig,
  returned: URLSearchParams,
): Promise<string> => {
  const { verifier, state, hash } = parseRecord(sessionStorage.getItem(PENDING_KEY) ?? "{}");
  sessionStorage.removeItem(PENDING_KEY);
  const code = returned.get("code");

  // Another site could send someone here with its own code. Only this tab knows the state.
  if (!code || typeof verifier !== "string" || returned.get("state") !== state) {
    throw new Error("The sign-in did not finish. Try again.");
  }

  const response = await fetch(`${loginUrl}/oauth2/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      redirect_uri: pageUrl,
      code,
      code_verifier: verifier,
    }),
  });
  const { access_token: token } = parseRecord(await response.text());

  if (!response.ok || typeof token !== "string") throw new Error("The sign-in did not finish. Try again.");

  sessionStorage.setItem(TOKEN_KEY, token);

  return typeof hash === "string" ? hash : "";
};

/**
 * Signs out of this page. The address that is returned also signs out of Cognito.
 *
 * @param {SignInConfig} config - The addresses, and the client id.
 * @returns {string} The full address to send the person to.
 */
export const signOut = ({ loginUrl, clientId, pageUrl }: SignInConfig): string => {
  clearSession();

  return `${loginUrl}/logout?${new URLSearchParams({ client_id: clientId, logout_uri: pageUrl })}`;
};

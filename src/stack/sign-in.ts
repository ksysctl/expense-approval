import { RemovalPolicy, Stack } from "aws-cdk-lib";
import {
  AccountRecovery,
  CfnUserPoolGroup,
  OAuthScope,
  UserPool,
  type UserPoolClient,
  UserPoolClientIdentityProvider,
} from "aws-cdk-lib/aws-cognito";
import type { Construct } from "constructs";
import { MANAGERS_GROUP } from "../types";
import { resourceName } from "./naming";

/** Where the page is served, which is the only address that Cognito returns people to. */
export interface SignInProps {
  readonly stage: string;
  readonly pageOrigin: string;
  readonly localEndpoint?: string;
}

/** What the API and the page need to know about the sign-in. */
export interface SignIn {
  readonly pool: UserPool;
  readonly client: UserPoolClient;
  /** Where Cognito serves its sign-in page. */
  readonly loginUrl: string;
}

/**
 * Creates the user pool, its managers group, and the public client that the page signs in with.
 *
 * @param {Construct} scope - The CDK construct that will contain the resources.
 * @param {SignInProps} props - The stage, the page's address, and MiniStack's address if it runs
 *   there.
 * @returns {SignIn} The pool and client, and the address of the sign-in page.
 */
export const createSignIn = (scope: Construct, { stage, pageOrigin, localEndpoint }: SignInProps): SignIn => {
  const pool = new UserPool(scope, "UsersPool", {
    userPoolName: resourceName({ stage, name: "users", type: "pool" }),
    // People are added with `npm run add-user`. Nobody can create their own account.
    selfSignUpEnabled: false,
    // The access token has the username but no email, so the username is what history shows.
    signInAliases: { username: true },
    signInCaseSensitive: false,
    // There is no email or phone number to send a code to.
    accountRecovery: AccountRecovery.NONE,
    // Practice data only: `npm run destroy` must leave nothing behind.
    removalPolicy: RemovalPolicy.DESTROY,
  });

  new CfnUserPoolGroup(scope, "ManagersGroup", {
    userPoolId: pool.userPoolId,
    groupName: MANAGERS_GROUP,
  });

  const pageUrls = [`${pageOrigin}/`];
  const client = pool.addClient("PageClient", {
    userPoolClientName: resourceName({ stage, name: "page", type: "client" }),
    // A browser cannot keep a secret. PKCE protects the sign-in instead.
    generateSecret: false,
    preventUserExistenceErrors: true,
    supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
    // For the end-to-end check. It needs AWS credentials, so the page cannot use it.
    authFlows: { adminUserPassword: true },
    oAuth: {
      flows: { authorizationCodeGrant: true },
      scopes: [OAuthScope.OPENID],
      callbackUrls: pageUrls,
      logoutUrls: pageUrls,
    },
  });

  // Domains are shared by all accounts in a region, so the account ID keeps this one unique.
  const domain = pool.addDomain("LoginDomain", {
    cognitoDomain: {
      domainPrefix: resourceName({ stage, name: Stack.of(scope).account, type: "login" }),
    },
  });

  return { pool, client, loginUrl: localEndpoint ?? domain.baseUrl() };
};

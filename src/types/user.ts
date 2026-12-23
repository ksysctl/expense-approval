/** The Cognito group whose members decide on reports. */
export const MANAGERS_GROUP = "managers";

/** A signed-in person, as their access token describes them. */
export interface User {
  readonly name: string;
  readonly isManager: boolean;
}

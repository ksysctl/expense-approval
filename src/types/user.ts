/** The Cognito group whose members decide on reports. */
export const MANAGERS_GROUP = "managers";

export interface User {
  readonly name: string;
  readonly isManager: boolean;
}

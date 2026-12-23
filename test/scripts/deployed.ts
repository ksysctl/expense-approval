import type { Stack } from "@aws-sdk/client-cloudformation";

/**
 * What CloudFormation answers for a stack that has these outputs.
 *
 * @param {Readonly<Record<string, string>>} outputs - The names and values.
 * @returns {{ readonly Stacks: ReadonlyArray<Pick<Stack, "Outputs">> }} The parts of the answer that the scripts
 *   read.
 */
export const deployedWith = (
  outputs: Readonly<Record<string, string>>,
): { readonly Stacks: ReadonlyArray<Pick<Stack, "Outputs">> } => ({
  Stacks: [{ Outputs: Object.entries(outputs).map(([OutputKey, OutputValue]) => ({
    OutputKey,
    OutputValue,
  })) }],
});

/**
 * The error of CloudFormation for a stack that is not in the account and region.
 *
 * @returns {Error} The error, for a mock to throw.
 */
export const missingStack = (): Error =>
  Object.assign(new Error("Stack with id x does not exist"), { name: "ValidationError" });

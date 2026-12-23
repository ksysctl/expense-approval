/**
 * Reads an environment variable, and throws if it is missing or empty.
 *
 * @param {string} name - The variable's name.
 * @returns {string} The variable's value.
 * @throws {Error} If the variable is missing or empty.
 */
export const requireEnv = (name: string): string => {
  const value = process.env[name];

  if (!value) throw new Error(`environment variable ${name} is not set`);

  return value;
};

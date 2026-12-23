/**
 * Narrows unknown input to something with readable properties. Arrays pass too.
 *
 * @param {unknown} value - Anything, usually parsed JSON.
 * @returns {value is Readonly<Record<string, unknown>>} Whether it is an object. Its fields are
 *   still unknown.
 */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

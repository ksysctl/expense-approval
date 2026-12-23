/** Narrows unknown input to something with readable properties. Arrays pass too. */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;

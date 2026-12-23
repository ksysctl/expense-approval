import { describe, expect, test } from "vitest";
import { readCursor, toCursor } from "../../src/libs";
import { ReportStatus } from "../../src/types";

const ID = "3f2b8c1e-9a4d-4c6b-8e2f-1a2b3c4d5e6f";
const POSITION = { status: "PENDING", createdAt: "2026-12-23T10:00:00.000Z", id: ID };
const KEY = { pk: `REPORT#${ID}`, sk: "META", status: "PENDING", createdAt: POSITION.createdAt };

/**
 * Encodes a value as a cursor, without any check.
 *
 * @param {unknown} value - What to put in the cursor.
 * @returns {string} The cursor.
 */
const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("toCursor", () => {
  test("makes a cursor that readCursor turns back into the key", () => {
    const cursor = toCursor(KEY);

    expect(encodeURIComponent(cursor)).toBe(cursor);
    expect(readCursor(cursor, ReportStatus.Pending)).toEqual(KEY);
  });
});

describe("readCursor", () => {
  test("refuses the cursor of another status", () => {
    expect(() => readCursor(toCursor(KEY), ReportStatus.Approved)).toThrow("another status");
  });

  test.each([
    { name: "empty text", cursor: "" },
    { name: "no JSON", cursor: "broken" },
    { name: "no object", cursor: encode(null) },
    { name: "no fields", cursor: encode({}) },
    { name: "an id that is not text", cursor: encode({ ...POSITION, id: 5 }) },
    { name: "an id of another form", cursor: encode({ ...POSITION, id: `${ID}#META` }) },
    { name: "a time that is not text", cursor: encode({ ...POSITION, createdAt: 5 }) },
    { name: "a time that does not exist", cursor: encode({ ...POSITION, createdAt: "yesterday" }) },
    { name: "a time of another form", cursor: encode({ ...POSITION, createdAt: "2026-12-23" }) },
  ])("refuses $name", ({ cursor }) => {
    expect(() => readCursor(cursor, ReportStatus.Pending)).toThrow('"cursor" must be');
  });
});

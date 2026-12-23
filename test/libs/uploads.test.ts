import { describe, expect, test } from "vitest";
import { parseUploadedKeys, reportIdFromKey, uploadKey } from "../../src/libs";

/**
 * The body of a message from S3, with one record for each key.
 *
 * @param {...string} keys - The object keys, encoded as S3 does.
 * @returns {string} The JSON text.
 */
const s3Event = (...keys: readonly string[]): string =>
  JSON.stringify({ Records: keys.map((key) => ({ s3: { object: { key } } })) });

describe("uploads", () => {
  describe("uploadKey", () => {
    test("names the file after the report", () => {
      expect(uploadKey("42")).toBe("42.csv");
    });
  });

  describe("reportIdFromKey", () => {
    test("reverses uploadKey", () => {
      expect(reportIdFromKey(uploadKey("42"))).toBe("42");
    });

    test.each(["42.txt", ".csv", ""])("rejects the key '%s'", (key) => {
      expect(() => reportIdFromKey(key)).toThrow("is not the key of an upload");
    });
  });

  describe("parseUploadedKeys", () => {
    test.each([
      { name: "every record", body: s3Event("1.csv", "2.csv"), keys: ["1.csv", "2.csv"] },
      { name: "encoded keys", body: s3Event("my+report%281%29.csv"), keys: ["my report(1).csv"] },
      { name: "nothing from the S3 test event", body: '{"Event":"s3:TestEvent"}', keys: [] },
    ])("reads $name", ({ body, keys }) => {
      expect(parseUploadedKeys(body)).toEqual(keys);
    });

    test.each([
      { name: "broken JSON", body: "{", error: SyntaxError },
      { name: "a message that is not an object", body: "null", error: "not an S3 event" },
      { name: "a message without records", body: "{}", error: "not an S3 event" },
      { name: "a record without a key", body: '{"Records":[{"s3":{}}]}', error: "no object key" },
    ])("rejects $name", ({ body, error }) => {
      expect(() => parseUploadedKeys(body)).toThrow(error);
    });
  });
});

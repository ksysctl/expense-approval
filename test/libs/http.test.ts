import { describe, expect, test } from "vitest";
import { readJsonBody, RequestError, respond } from "../../src/libs";
import { HttpStatus } from "../../src/types";

describe("http", () => {
  describe("readJsonBody", () => {
    test("accepts a base64 body, as API Gateway sends for some content types", () => {
      const body = Buffer.from('{"a":1}').toString("base64");
      expect(readJsonBody({ body, isBase64Encoded: true })).toEqual({ a: 1 });
    });

    test.each([
      { name: "no body", body: undefined, error: "body must be valid JSON" },
      { name: "broken JSON", body: "{", error: "body must be valid JSON" },
      { name: "a body that is not an object", body: "null", error: "body must be a JSON object" },
    ])("rejects $name", ({ body, error }) => {
      expect(() => readJsonBody({ body, isBase64Encoded: false })).toThrow(
        new RequestError(HttpStatus.BadRequest, error),
      );
    });
  });

  describe("respond", () => {
    test("answers a request error with its status and message", async () => {
      const response = await respond(async () => {
        throw new RequestError(HttpStatus.Conflict, "too late");
      });
      expect(response).toMatchObject({ statusCode: 409, body: '{"error":"too late"}' });
    });

    test("lets other errors through, so they are logged and become a 500", async () => {
      const response = respond(async () => {
        throw new Error("table is down");
      });
      await expect(response).rejects.toThrow("table is down");
    });
  });
});

import { afterEach, describe, expect, test, vi } from "vitest";
import { ApiHandler, RequestError, type ApiResult, type SignedInEvent } from "../../src/libs";
import { HttpStatus } from "../../src/types";
import { signedInAs } from "../backend/api/signed-in-as";
import { CONTEXT, readLogs } from "../backend/logs";

const answer = vi.fn<() => Promise<ApiResult>>();

/** An endpoint whose answer each test decides. */
class TestEndpoint extends ApiHandler<SignedInEvent> {
  protected readonly answer = answer;
}

const { handle } = new TestEndpoint();

describe("ApiHandler", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  test("answers with the result as JSON", async () => {
    answer.mockResolvedValue({
      status: HttpStatus.Ok,
      body: { id: "42" },
    });

    expect(await handle(signedInAs("ana"), CONTEXT)).toEqual({
      statusCode: 200,
      headers: { "content-type": "application/json" },
      body: '{"id":"42"}',
    });
    expect(readLogs()).toMatchObject([{ level: "info", user: "ana", status: 200 }]);
  });

  test("answers a request error with its status and message", async () => {
    answer.mockRejectedValue(new RequestError(HttpStatus.Conflict, "too late"));

    expect(await handle(signedInAs("ana"), CONTEXT)).toMatchObject({
      statusCode: 409,
      body: '{"error":"too late"}',
    });
    expect(readLogs()).toMatchObject([{
      level: "warn",
      user: "ana",
      status: 409,
      reason: "too late",
    }]);
  });

  test("lets other errors through, so they are logged and become a 500", async () => {
    answer.mockRejectedValue(new Error("table is down"));

    await expect(handle(signedInAs("ana"), CONTEXT)).rejects.toThrow("table is down");
    expect(readLogs()).toMatchObject([{
      level: "error",
      user: "ana",
      error: { message: "table is down" },
    }]);
  });
});

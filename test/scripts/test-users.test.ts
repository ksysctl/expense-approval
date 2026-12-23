import { setTimeout } from "node:timers/promises";
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminInitiateAuthCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  UsernameExistsException,
} from "@aws-sdk/client-cognito-identity-provider";
import { afterAll, beforeEach, describe, expect, test, vi } from "vitest";
import { withTestUsers } from "../../scripts/test-users";

// The real one reads the file of the last deploy.
vi.mock("../../scripts/outputs", () => ({ readOutput: (name: string): string => name }));

/** What Cognito does with the requests, by `<command> <username>`. The others succeed. */
type Answers = Readonly<Record<string, () => Promise<object>>>;

const ANA = { name: "ana", isManager: false };
const LUIS = { name: "luis", isManager: true };

const SLOW_MS = 20;

const send = vi.spyOn(CognitoIdentityProviderClient.prototype, "send");
const work = vi.fn(async () => {});

/**
 * Names a request in a way that tests can compare.
 *
 * @param {unknown} command - What the client was asked to send.
 * @returns {string} The command and its user, such as `create ana`.
 */
const describeCommand = (command: unknown): string => {
  if (command instanceof AdminCreateUserCommand) return `create ${command.input.Username}`;
  if (command instanceof AdminSetUserPasswordCommand) return `password ${command.input.Username}`;
  if (command instanceof AdminAddUserToGroupCommand) return `group ${command.input.Username}`;
  if (command instanceof AdminInitiateAuthCommand) return `auth ${command.input.AuthParameters?.USERNAME}`;
  if (command instanceof AdminDeleteUserCommand) return `delete ${command.input.Username}`;

  return "unknown";
};

/**
 * Fakes Cognito.
 *
 * @param {Answers} answers - The requests that do not simply succeed.
 */
const answerWith = (answers: Answers): void => {
  send.mockImplementation(
    async (command) =>
      answers[describeCommand(command)]?.() ?? { AuthenticationResult: { AccessToken: "token" } },
  );
};

/**
 * Lists the requests of one kind, or all of them.
 *
 * @param {string} [kind] - How the request starts, such as `delete`.
 * @returns {readonly string[]} The requests, in the order they were sent.
 */
const sent = (kind = ""): readonly string[] =>
  send.mock.calls.map(([command]) => describeCommand(command)).filter((name) => name.startsWith(kind));

/**
 * Builds a request that fails.
 *
 * @param {Error} err - What it fails with.
 * @returns {() => Promise<object>} The answer for `answerWith`.
 */
const failWith = (err: Error) => async (): Promise<object> => {
  throw err;
};

/**
 * The error for a name that is taken.
 *
 * @param {number} attempts - How often the SDK sent the request.
 * @returns {UsernameExistsException} The error, as the SDK throws it.
 */
const nameTaken = (attempts: number): UsernameExistsException =>
  new UsernameExistsException({
    message: "taken",
    $metadata: { attempts },
  });

/**
 * Runs `withTestUsers`, which has to fail.
 *
 * @returns {Promise<unknown>} What it threw.
 */
const failure = async (): Promise<unknown> => {
  try {
    await withTestUsers([ANA, LUIS], work);
  } catch (err) {
    return err;
  }

  throw new Error("withTestUsers did not fail");
};

describe("withTestUsers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    work.mockImplementation(async () => {});
    answerWith({});
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  test("runs the work with signed-in users, and deletes them afterwards", async () => {
    work.mockImplementation(async () => {
      expect(sent("delete")).toEqual([]);
    });
    await withTestUsers([ANA, LUIS], work);

    expect(work).toHaveBeenCalledExactlyOnceWith([
      { ...ANA, token: "token" },
      { ...LUIS, token: "token" },
    ]);
    expect(sent("group")).toEqual(["group luis"]);
    expect(sent("delete")).toEqual(["delete ana", "delete luis"]);
  });

  test("leaves a user alone that existed before", async () => {
    const taken = nameTaken(1);
    answerWith({ "create ana": failWith(taken) });

    expect(await failure()).toBe(taken);
    expect(sent()).toEqual(["create ana", "create luis", "delete luis"]);
    expect(work).not.toHaveBeenCalled();
  });

  test.each([
    { name: "a retry finds the name taken", err: nameTaken(2) },
    { name: "the answer is lost", err: new Error("socket hang up") },
  ])("reports a user that it may have created, but does not delete it, when $name", async ({ err }) => {
    answerWith({ "create ana": failWith(err) });

    expect(await failure()).toMatchObject({
      message: expect.stringContaining("ana may be left in the user pool"),
      cause: err,
    });
    expect(sent("delete")).toEqual(["delete luis"]);
  });

  test.each([
    { name: "creation", failing: "create ana", slow: "create luis", deleted: ["delete luis"] },
    {
      name: "sign-in",
      failing: "password ana",
      slow: "password luis",
      deleted: ["delete ana", "delete luis"],
    },
  ])("waits for a slow $name before the cleanup, when another one failed", async ({ failing, slow, deleted }) => {
    const err = nameTaken(1);
    const finish = vi.fn();
    answerWith({
      [failing]: failWith(err),
      [slow]: async () => {
        await setTimeout(SLOW_MS);
        finish(sent("delete"));

        return {};
      },
    });

    expect(await failure()).toBe(err);
    // Finished, and before any deletion.
    expect(finish).toHaveBeenCalledExactlyOnceWith([]);
    expect(sent("delete")).toEqual(deleted);
  });

  test.each(["password luis", "group luis", "auth luis"])(
    "deletes the users that it created when %s fails",
    async (request) => {
      const err = new Error("refused");
      answerWith({ [request]: failWith(err) });

      expect(await failure()).toBe(err);
      expect(sent("delete")).toEqual(["delete ana", "delete luis"]);
      expect(work).not.toHaveBeenCalled();
    },
  );

  test("reports a failed deletion, and still deletes the others", async () => {
    const err = new Error("throttled");
    answerWith({ "delete ana": failWith(err) });

    expect(await failure()).toMatchObject({
      message: "could not delete ana from the user pool",
      cause: err,
    });
    expect(sent("delete")).toEqual(["delete ana", "delete luis"]);
  });

  test("keeps the original error when a deletion fails too", async () => {
    const original = new Error("the check failed");
    work.mockImplementation(async () => {
      throw original;
    });
    answerWith({ "delete ana": failWith(new Error("throttled")) });

    expect(await failure()).toMatchObject({
      cause: original,
      errors: [original, { message: "could not delete ana from the user pool" }],
      message: expect.stringContaining("the check failed"),
    });
  });
});

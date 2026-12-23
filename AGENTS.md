# AGENTS.md

Rules for coding agents in this repo. `README.md` explains how to use the app; the build order
is in `PLAN.md` in the local `aws-local` folder. That file is not in git: never commit it.

**Tradeoff:** these rules favour caution over speed. For trivial tasks, use judgment.

## 1. Think before coding

- State your assumptions. If a request has several meanings, show them instead of picking one
  silently.
- If a simpler approach exists, say so.
- Ask before anything hard to undo: deleting data, replacing a table, deploying to real AWS.

## 2. Keep it simple

- Write the minimum code that solves the problem. No unrequested features or options.
- No abstraction for code used once. No handling for errors that cannot happen.
- Add a resource, permission or dependency in the step that needs it, not earlier.

## 3. Make surgical changes

- Every changed line should trace to the request. Match the existing style.
- Remove what your change made unused. Mention other dead code, but leave it.

## 4. Work toward a check

- Turn the task into something you can verify, then loop until it passes. For a bug, write a
  failing test first.
- Report what you ran and what you did not. "Works on MiniStack" is not "works on AWS".

## 5. How we work

- Build one plan step at a time, then stop for review. Give a short summary: what was done, how
  to test it, and what comes next.
- Commit directly to `master`, one commit per AWS service: `DynamoDB: add the reports table`.
  Every commit must pass the lint, typecheck and tests on its own. Push only when asked.
- A change includes its tests and its documentation: `README.md`, and `PLAN.md` when a step is
  done or a decision changes.

Before each commit:

```bash
npm run lint
npm run typecheck
npm test
```

Before calling a step done, check it deployed. Use your own stage, so `dev` is left alone:

```bash
STAGE=agent npm run deploy
STAGE=agent npm run e2e
STAGE=agent npm run destroy
```

Extend `scripts/e2e.ts` whenever a step adds behaviour. `aws-local stop` and `aws-local reset`
affect every project on the machine: ask first.

## 6. Names

Every name is `<prefix>-<stage>-<name>-<type>`, built by `resourceName` in `src/stack/naming.ts`.
Never write one by hand. The prefix is `ea`; `STAGE` defaults to `dev`.

| Resource                  | Type            | Example                         |
|---------------------------|-----------------|---------------------------------|
| REST endpoint Lambda      | its HTTP method | `ea-dev-create-report-post`     |
| Lambda that reads a queue | `queue`         | `ea-dev-start-review-queue`     |
| Workflow step Lambda      | `step`          | `ea-dev-parse-report-step`      |
| CloudFront distribution   | `web`           | `ea-dev-expenses-web`           |
| Cognito user pool         | `pool`          | `ea-dev-users-pool`             |
| Event or scheduled Lambda | `trigger`       | `ea-dev-<name>-trigger`         |
| Anything else             | what it is      | `ea-dev-reports-table`          |
| CloudFormation stack      | `stack`         | `ea-dev-expense-approval-stack` |

- A new kind of resource needs a new entry in `ResourceType`.
- CloudFormation cannot replace a resource that keeps its fixed name. Say so before changing
  something that forces a replacement, such as table keys.

## 7. Folders

`src/` and `test/` have the same groups, and a test has the same path as the file it covers:
`src/libs/reports.ts` is tested by `test/libs/reports.test.ts`.

- `stack/`: CDK only. Nothing in the other folders imports it.
- `backend/`: one folder per way to start a Lambda: `api/`, `queue/`, `triggers/`,
  `step-functions/`. Handlers do not import each other.
- `libs/`: code shared by the Lambdas.
- `web/`: the web page. It imports from `types/`, never from `libs/`: that pulls in server
  packages that stop the page in a browser. Show text with `element`, never with `innerHTML`.
- `lint/`: our own lint rules, at the top level. Oxlint loads each file as a plugin.
- `types/`: shared types and the constants they derive from. Types used by one file stay in it.
  The typecheck covers them, so they need no tests of their own.

Create a folder when its first file needs it.

`stack/`, `libs/` and `types/` are modules: import them through their `index.ts`, also in tests
and scripts. Files in `backend/` are Lambda entry points, so they have no `index.ts`.

## 8. AWS

**Infrastructure**
- Everything is defined in CDK. Never create or change a resource in a console or with a
  one-off CLI command.
- The same code runs on MiniStack and on AWS; only `TARGET` and the credentials change. Keep
  local workarounds in `scripts/`, or explain them in a comment.
- Never hardcode an account ID, region, ARN or endpoint. Pass names to Lambdas through
  environment variables.
- `RemovalPolicy.DESTROY` is for practice data only. Revisit it before storing real data.

**Security**
- Grant each Lambda its own role and only the actions it uses: `table.grant(fn,
  "dynamodb:PutItem")`, not `grantReadWriteData`. Avoid `*` in actions and resources.
  The exception is `states:SendTaskSuccess`: AWS supports no resource for it, so `decide-report` has
  it on `*`, and no other Lambda has it.
- MiniStack may not show IAM mistakes. Assert permissions in `test/stack/`.
- Never commit secrets, and never log them, tokens or presigned URLs.
- Buckets block public access. Clients upload through short-lived presigned URLs.
- Every route needs an access token; API Gateway checks it. The Lambda checks the role and the owner
  with the helpers in `src/libs/users.ts`. Hiding a button on the page protects nothing.
- Names of people come from the token, never from a request body.

**Lambda**
- One handler per file in `src/backend/<group>/`. Keep parsing and rules in plain functions in
  `src/libs/`.
- Every handler is a class, exported as `new CreateReport().handle`. REST endpoints extend
  `ApiHandler`, and the others `LocalHandler`. Its one instance serves all invocations, so keep
  nothing about a single one in its fields.
- Log through the `Logger` that the method gets, never through `console`. Pass identifiers such as
  `reportId` as fields, not inside the message.
- Create SDK clients outside the handler, so warm starts reuse them.
- Create S3 clients with `createS3Client` in `src/libs/`. MiniStack needs its settings.
- Handlers read and save reports through `ReportStore` in `src/libs/`. Keys and expressions stay in
  it, and it uses `Table`, the only place with a DynamoDB client.
- Bad input returns a 400 with a clear message. Rethrow anything unexpected, so it is logged
  and retried or returned as a 500.
- Bundle with esbuild, including the AWS SDK: MiniStack does not provide it. No Docker.

**Queues and workflows**
- Messages can arrive twice or out of order. Make consumers idempotent, with conditional writes.
- Every queue has a dead-letter queue. Consumers report partial batch failures.
- The queue's visibility timeout is at least six times its consumer's timeout.
- Workflow steps that call a service have Retry and Catch. Waiting for a person has a timeout.

**DynamoDB**
- One table. Items of a report share `pk` (`REPORT#<id>`), and `sk` tells them apart.
- Start from the access pattern. Use a query or an index, never a scan, in request paths.

## 9. TypeScript

`npm run lint` (oxlint, `.oxlintrc.json`) checks what it can of these rules. Fix the code instead of
disabling a rule. If a rule must be disabled, do it for one line, with a comment that says why.

- **Strict Type Safety:** No `any`, `@ts-ignore`, or non-null assertions (`!`). Validate untrusted input (API responses, `JSON.parse`, `process.env`, user payloads) once at the entry boundary. Only use `as` when `satisfies` or type guards cannot apply, and add a comment explaining why the cast is guaranteed safe at runtime.
- **Functions & Syntax:** Use `const` arrow functions (`export const fn = (params): ReturnType => { ... }`) rather than `function` declarations. Declare explicit return types on all exported functions.
- **Blank Lines:** Leave one before and after an `if` or any other block, and before a `return`, unless it is the first or last statement. `if` statements in a row may stay together. `npx oxlint --fix` adds them.
- **Object Literals:** `npx oxlint --fix` applies these rules. They are our own, in `lint/object-lines.ts`:
  - Flat, and the whole line fits in 100 characters: one line. `return { status: HttpStatus.Ok, body: report };`
  - Several properties, and one of them is a non-empty object: one property per line, also when it is short. The inner object stays on one line if it is flat and fits:
    ```ts
    return {
      status: HttpStatus.Ok,
      body: { reports },
    };
    ```
  - Line over 100 characters: one property per line.
  - Items of an array, such as `test.each` rows: only the length limit counts.
  - With a comment inside, or a property that takes several lines: it may stay expanded.
- **Module Boundaries & Exports:** Organize features into module directories (e.g., `moduleX/`) with an `index.ts` barrel file that explicitly re-exports the module's public functions and types (avoid `export *`). Consumers outside the module must import from the module root (`./moduleX`), never deep-importing internal files (`./moduleX/internal`). Use named exports exclusively (no `export default`).
- **Immutability & Async:** Use `readonly` properties and `ReadonlyArray` by default. Use `async`/`await` exclusively for promises (no `.then()` or `.catch()` chains).
- **Single Source of Truth:** Derive types from one canonical source (`as const`, validation schemas, or `typeof`) rather than duplicating literal unions. Use exhaustive lookup tables (`satisfies Record<Key, Value>`) instead of `switch` statements.
- **State Modeling:** Model mutually exclusive states as discriminated unions with a literal `kind` or `status` field—never bags of optional properties.
- **JSDoc:** Every class, constructor, method, interface and named function has a `/** ... */` comment, also when it is private, nested or in a test. So does every function that an interface declares; its implementation in an object literal does not repeat it. Anonymous callbacks need none. Say what the signature cannot: the purpose, a limit, what it throws, or why it exists. Do not leave out the tags where they apply, also on functions that an interface declares:
  - `@param {Type} name - meaning` for every parameter; `[name=DEFAULT]` if it has a default, `[name]` if it is optional. A destructured parameter gets one tag, with a name that says what it is.
  - `@returns {Type} meaning`, unless the function returns `void` or `Promise<void>`.
  - `@throws {ErrorType} when` for errors that callers should expect.
  - Copy the types from the signature, and update them together: the linter checks that they are there, not that they match.
- **Other Comments & Regex:** Comments inside the code must explain *why* a decision was made, never *what* the code already states. Every regular expression requires a comment with an example match, an example non-match, and a regex tester URL.
- **Test Structure:** Always group tests inside a top-level `describe` block named after the function, module, or resource under test (use nested `describe` blocks per function when a file covers multiple functions). Use `test.each` for test cases that differ only in input and expected data.

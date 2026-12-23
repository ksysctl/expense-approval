# expense-approval

Expense report approval on AWS: DynamoDB, S3, SQS, Lambda, Step Functions, API Gateway,
Cognito and CDK. Runs on local AWS (MiniStack) or on a real account with the same code.

An employee creates a report and uploads its expenses as a CSV. A workflow checks every expense,
approves reports up to $500, and makes larger ones wait for a manager. Both sign in
with Cognito and use a small web page, served by CloudFront.

```
Page: CloudFront -> S3. Sign-in: Cognito. API Gateway checks the token of every request.

Employee -> API Gateway -> Lambda (create-report) -> DynamoDB
   \- uploads CSV -> S3 -> SQS (+ DLQ) -> Lambda (start-review) -> Step Functions
                                                                    |- parse the CSV
                                                                    |- check each expense
                                                                    |- add up the total
                                                                    |- over $500: wait for a manager
                                                                    \- save the result -> DynamoDB
Manager -> API Gateway -> Lambda (decide-report) -> resumes the workflow
```

## Use

Needs Node 24 or later and [aws-local](https://github.com/ksysctl/aws-local) on the `PATH`.

```bash
npm install
npm run deploy    # bootstrap CDK, create or update the stack, publish the page, print the URLs
npm run add-user -- ana              # add an employee, and print a temporary password
npm run add-user -- luis --manager   # add a manager
npm run e2e       # check the deployed stack
npm run redrive   # retry the uploads in the dead-letter queue
npm run destroy   # remove the stack and all its data
```

Then open the page that `deploy` printed, in the `dev` stage
http://ea-dev-expenses-web.localhost:4566. Sign in with a user that you added;
the first time, it asks for a new password. "New report" has an example CSV to download.

`deploy` starts `aws-local` if MiniStack is down. If Lambdas fail with
`No such file or directory: 'node'`, run `aws-local stop` and `aws-local start` from a shell
that has `node`.

`e2e` adds temporary users, and deletes only those that it created. If it reports that a user may be
left in the user pool, check who that user is before you delete it.

To use the AWS account of your current credentials instead, which can cost money, set
`TARGET=aws`: `TARGET=aws npm run deploy`. This has not been tested yet.

### Missing outputs

The scripts ask CloudFormation for the names and addresses of the deployed stack, in the account and
region of the current credentials. They never use a saved copy, so a local and an AWS deployment of
the same stage cannot be mixed up. Files named `cdk-outputs.<stage>.json` are from older versions:
they are not read any more, and can be deleted.

If the stack or one of its outputs is missing, `npm run destroy` stops before it deletes anything:

- `there is no ea-<stage>-expense-approval-stack`: it is not deployed there, or `TARGET`, `STAGE`,
  the credentials or the region are not the ones of the deployment. Correct them and try again.
- `has no output`: a deploy failed, or was made by an older version. Run `npm run deploy` again, and
  then `npm run destroy`. If the deploy cannot succeed, remove the stack without emptying its buckets:
  `npm exec -- scripts/with-target.sh cdk destroy`, with the same `STAGE` and `TARGET`. It asks first.
  If a bucket still has files, CloudFormation keeps that bucket but deletes the rest, also the table.
- `The specified bucket does not exist`: an earlier `destroy` stopped halfway, after its buckets were
  deleted. Use the same command to delete what is left.

## Stages

`STAGE` selects a separate copy of everything, and defaults to `dev`:

```bash
STAGE=test npm run deploy
STAGE=test npm run e2e
STAGE=test npm run destroy
```

A stage is 1 to 10 lowercase letters or digits, starting with a letter.

## Names

Every name is `<prefix>-<stage>-<name>-<type>`, built by `resourceName` in `src/stack/naming.ts`.
The prefix is `ea`.

For Lambdas, the type says what starts them:

| Type          | Lambda                       |
|---------------|------------------------------|
| `post`, `get` | REST endpoint, by its method |
| `queue`       | reads a queue                |
| `step`        | is a step of a workflow      |
| `trigger`     | runs on an event or schedule |

For everything else, the type is the kind of resource. In the `dev` stage:

| Resource              | Name                                                   |
|-----------------------|--------------------------------------------------------|
| CloudFormation stack  | `ea-dev-expense-approval-stack`                        |
| DynamoDB table        | `ea-dev-reports-table`                                 |
| Lambda                | `ea-dev-create-report-post`                            |
| Lambda                | `ea-dev-list-reports-get`                              |
| Lambda                | `ea-dev-view-report-get`                               |
| Lambda                | `ea-dev-decide-report-post`                            |
| Lambda                | `ea-dev-start-review-queue`                            |
| Lambda                | `ea-dev-parse-report-step`                             |
| Lambda                | `ea-dev-check-expense-step`                            |
| Lambda                | `ea-dev-summarize-report-step`                         |
| Lambda                | `ea-dev-save-result-step`                              |
| Lambda                | `ea-dev-request-approval-step`                         |
| Lambda                | `ea-dev-save-decision-step`                            |
| CloudWatch log group  | `ea-dev-expenses-logs`                                 |
| Workflow              | `ea-dev-review-report-workflow`                        |
| IAM role              | `ea-dev-<name>-role`, one for each Lambda and workflow |
| HTTP API              | `ea-dev-reports-api`                                   |
| Authorizer            | `ea-dev-users-authorizer`                              |
| Cognito user pool     | `ea-dev-users-pool`                                    |
| Cognito client        | `ea-dev-page-client`                                   |
| Cognito domain        | `ea-dev-<account>-login`                               |
| CloudFront            | `ea-dev-expenses-web`, as the distribution's comment   |
| Origin access control | `ea-dev-web-oac`                                       |
| S3 bucket             | `ea-dev-web-<account>-bucket`                          |
| S3 bucket             | `ea-dev-uploads-<account>-bucket`                      |
| SQS queue             | `ea-dev-uploads-queue`                                 |
| Dead-letter queue     | `ea-dev-uploads-dlq`                                   |

Bucket names and Cognito domains are shared by all AWS accounts, so theirs include the account ID.
Helpers that CDK adds, such as the one that sets up S3 notifications, keep generated names.

Fixed names have two limits:

- Only one copy of a stage fits in an account and region.
- A change that makes CloudFormation replace a named resource, such as new table keys, can
  fail. Run `npm run destroy` first, or change the name. Both lose the table's data.

## Users

There is no public sign-up: people are added with `npm run add-user`. Managers are the members of
the `managers` group.

| Action                 | Employee | Manager               |
|------------------------|----------|-----------------------|
| Create a report        | yes      | yes                   |
| View a report          | own only | all                   |
| List reports by status | no       | yes                   |
| Decide on a report     | no       | yes, except their own |

A new group membership counts from the next sign-in, because the token holds the groups.
`npm run destroy` also deletes all users.

There is no second factor. Add one, at least for managers, before using real data.

## API

Every request needs an access token. API Gateway refuses a missing or invalid one with `401`, and
the Lambdas answer `403` when the person's role does not allow the action. To try the API with
`curl`, sign in on the page and copy the token from the browser's console:
`sessionStorage.getItem("token")`. It works for an hour. Do not share it.


### POST /reports

```bash
curl -X POST "$API/reports" -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"title":"Trip to Lima"}'
```

`201` returns the report: `id`, `employee`, `title`, `status` (`AWAITING_UPLOAD`), `createdAt`
and `uploadUrl`. `employee` is the username of the token. `400` returns `{"error": "..."}` when
the title is missing, blank or longer than 200 characters.

### Upload the CSV

Send the file to `uploadUrl` within 15 minutes. Anyone who has the link can use it, so do not
log or share it.

```bash
curl -X PUT -H 'if-none-match: *' --upload-file expenses.csv "$UPLOAD_URL"
```

The `if-none-match: *` header is required. With it, S3 keeps the first file and answers `412` to
every later upload, so the stored CSV is always the one that was reviewed. The header is part of the
link's signature, so AWS answers `403` if it is missing. MiniStack does not check signatures: there,
an upload without the header replaces the file.

S3 then sends an event through the queue, which starts the review. A message that fails three
times moves to the dead-letter queue, and stays there for 14 days. After fixing the cause, send
the failed messages through again:

```bash
npm run redrive
```

### GET /reports?status=PENDING

For managers. `status` is required, and can be any status from the table below. `200` returns one
page of the reports with that status, oldest first:

```json
{ "reports": [], "nextCursor": "eyJzdGF0dXMi..." }
```

A page has up to 100 reports. It can have fewer, or none, and still not be the last one: only a
missing `nextCursor` means that there are no more. To get the next page, send the cursor back with
the same status:

```bash
curl "$API/reports?status=PENDING&cursor=$NEXT_CURSOR" -H "authorization: Bearer $TOKEN"
```

`400` means that the status is unknown, or that the cursor is broken or belongs to another status. The
list follows a change of status with a short delay, usually less than a second.

### GET /reports/{id}

`200` returns the report with its `expenses` and its `history` of decisions. `404` if there is
no such report, or if it is another person's and the caller is not a manager.

### POST /reports/{id}/decision

```bash
curl -X POST "$API/reports/$ID/decision" -H "authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' -d '{"decision":"APPROVED","comment":"ok"}'
```

For managers, but not for their own reports. `decision` is `APPROVED` or `REJECTED`, and `comment` is optional, with up to
1000 characters. `202` means that the decision
was accepted; the status changes a moment later. `409` means that the report does not wait for a
decision, for example because another manager was faster. The history shows the username of the token.

## Web page

Plain TypeScript, HTML and CSS in `src/web/`. `npm run deploy` bundles it with the addresses of
the API and the sign-in page,
and uploads it to a private bucket that only CloudFront can read.

"Approvals" shows one page of pending reports, with links to the first and the next page. The browser's
back button returns to the page before.

The page calls the API directly, so the API and the uploads bucket allow requests from the page's
address (CORS). This does not protect them: CORS only binds browsers.

Sign-in uses Cognito's own page, with the authorization code flow and PKCE, so our page never sees
a password. The token stays in `sessionStorage`: it belongs to one tab, and lasts an hour.

Answers that arrive after the person opened another view are ignored, also errors. A report that was
sent or a decision that was made still counts, but the page does not move to it.

On MiniStack the page has a `.localhost` address and no HTTPS. A browser opens it on this
computer only.

## Review

The CSV needs this header, and 1 to 99 expenses in US dollars:

```csv
date,category,description,amount
2026-12-01,taxi,Airport,25.50
2026-12-02,hotel,"Lima, 2 nights",474.50
```

Dates are `YYYY-MM-DD`, amounts are more than 0 with up to 2 decimals, and no field is empty
or blank. The file can be up to 100 KB, and its expenses up to 200,000 bytes as JSON. A file with
many control characters or bytes that are not UTF-8 can reach the second limit first: each
takes 1 byte in the file, and up to 6 in JSON. One invalid line rejects the whole report.

The second limit exists because Step Functions allows 256 KiB for the state of a workflow. The state
holds the expenses once: each step replaces the result of the one before it, and saving drops it.

| Status            | Meaning                                                                 |
|-------------------|-------------------------------------------------------------------------|
| `AWAITING_UPLOAD` | created, without a CSV                                                  |
| `UPLOADED`        | the review is running; it can have a total and expenses already         |
| `APPROVED`        | up to $500, or a manager agreed; `totalCents` has the total             |
| `PENDING`         | more than $500, and ready for a manager; `totalCents` has the total     |
| `REJECTED`        | the CSV is invalid (`errors` lists every problem), or a manager refused |
| `FAILED`          | a workflow step broke, also after its retries; see [Logs](#logs)        |

A report becomes `PENDING` together with the token that resumes the workflow, so a manager can decide
as soon as it is in the list. If a step breaks after the outcome was saved, the report keeps that
outcome, and does not become `FAILED`.

A manager has 7 days to decide. After that, the workflow rejects the report.

A report is reviewed once. To correct a CSV, create a new report.

## Data

One DynamoDB table, `ea-<stage>-reports-table`. All items of a report share `pk`.

| Item     | pk            | sk               |
|----------|---------------|------------------|
| Report   | `REPORT#<id>` | `META`           |
| Expense  | `REPORT#<id>` | `EXPENSE#<line>` |
| Approval | `REPORT#<id>` | `APPROVAL`       |
| History  | `REPORT#<id>` | `HISTORY#<time>` |

The approval item exists only while the workflow waits for a manager; a failed review deletes it too.
It holds the token that resumes the workflow, so the API never returns it. The history has who
decided, when and why.

The `by-status` index lists reports by `status`, oldest first.

Expenses are saved for reports without errors, before a large one becomes pending, with the amount in
cents. The line is padded to 6 digits, which keeps the order of the file.

The CSV of a report is stored in the uploads bucket as `<id>.csv`, and is never replaced.

## Logs

All Lambdas write to one CloudWatch log group, `ea-<stage>-expenses-logs`, which keeps 30 days. Each
line is a JSON object with a `timestamp`, a `level` (`info`, `warn` or `error`), a `message` and
these identifiers:

| Field          | Identifies                                                                | In the lines of      |
|----------------|---------------------------------------------------------------------------|----------------------|
| `reportId`     | the report, from its creation to the decision                             | all, if there is one |
| `function`     | the Lambda                                                                | all                  |
| `requestId`    | one run of the Lambda, also in the lines that AWS adds                    | all                  |
| `apiRequestId` | the API request, also in the response as the `apigw-requestid` header     | API                  |
| `user`         | who sent the request, by username                                         | API                  |
| `messageId`    | the queue message; `attempt` counts its deliveries                        | `start-review`       |
| `line`         | the line of the CSV                                                       | `check-expense`      |

`warn` is a request that was refused, or a file that is too large. `error` is a failure to look at,
with its stack in `error`. The rest of a failed request or step is found by its `requestId`.

To follow one report, or to see the latest errors, use CloudWatch Logs Insights on AWS:

```
filter reportId = "<id>" | sort @timestamp | display @timestamp, level, function, message, error.message
filter level = "error" or @message like "Task timed out" | sort @timestamp desc
```

MiniStack does not filter by JSON fields, so there, search for text from a terminal. This also works on
AWS, without `aws-local run --`. Use `'"level" "error"'` as the pattern to see the errors:

```bash
aws-local run -- aws logs filter-log-events --log-group-name ea-dev-expenses-logs \
  --filter-pattern '"<report id>"' --query 'events[].[message]' --output text
```

A Lambda that runs out of time or memory cannot log that itself. AWS adds a plain text line instead,
such as `Task timed out`. On AWS, the workflow also logs its failed executions to the group, under
`execution_arn`, which ends with the report's id. MiniStack does not write those.

Tokens and presigned URLs are never logged.

## Develop

```bash
npm test            # handler and stack tests; no AWS needed
npm run typecheck
npm run lint        # code conventions, with a JSDoc comment on everything named
```

`src/` and `test/` have the same groups. A folder is added when a step first needs it.

| Folder                    | Contents                              |
|---------------------------|---------------------------------------|
| `stack/`                  | CDK app, stack and names              |
| `backend/api/`            | Lambdas behind REST endpoints         |
| `backend/queue/`          | Lambdas that read a queue             |
| `backend/triggers/`       | Lambdas run by an event or a schedule |
| `backend/step-functions/` | Lambdas that are workflow steps       |
| `libs/`                   | code shared by the Lambdas            |
| `web/`                    | the web page                          |
| `types/`                  | shared types and their constants      |

Also:

- `scripts/`: deploy, add users, publish the page, destroy, retry failed uploads, and end-to-end check
- `AGENTS.md`: conventions for this repo; `CLAUDE.md` loads it into Claude Code

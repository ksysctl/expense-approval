# expense-approval

Expense report approval on AWS: DynamoDB, S3, SQS, Lambda, Step Functions, API Gateway and
CDK. Runs on local AWS (MiniStack) or on a real account with the same code.

Built so far (step 2 of 5): `POST /reports` creates a report and returns a link to upload its CSV.
Uploading the CSV marks the report as uploaded.

```
Client -> API Gateway -> Lambda (create-report) -> DynamoDB
   \- uploads CSV -> S3 -> SQS (+ DLQ) -> Lambda (mark-uploaded) -> DynamoDB
```

## Use

Needs Node 24 or later and [aws-local](https://github.com/ksysctl/aws-local) on the `PATH`.

```bash
npm install
npm run deploy    # bootstrap CDK, build, create or update the stack, print the API URL
npm run e2e       # check the deployed stack
npm run destroy   # remove the stack and all its data
```

`deploy` starts `aws-local` if MiniStack is down. If Lambdas fail with
`No such file or directory: 'node'`, run `aws-local stop` and `aws-local start` from a shell
that has `node`.

To use the AWS account of your current credentials instead, which can cost money, set
`TARGET=aws`: `TARGET=aws npm run deploy`. The API has no authentication yet, so on real AWS
anyone with the URL can call it.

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

| Type            | Lambda                       |
|-----------------|------------------------------|
| `post`, `get`   | REST endpoint, by its method |
| `queue`         | reads a queue                |
| `trigger`       | runs on an event or schedule |

For everything else, the type is the kind of resource. In the `dev` stage:

| Resource             | Name                              |
|----------------------|-----------------------------------|
| CloudFormation stack | `ea-dev-expense-approval-stack`   |
| DynamoDB table       | `ea-dev-reports-table`            |
| Lambda               | `ea-dev-create-report-post`       |
| Lambda               | `ea-dev-mark-uploaded-queue`      |
| IAM role             | `ea-dev-create-report-role`       |
| IAM role             | `ea-dev-mark-uploaded-role`       |
| HTTP API             | `ea-dev-reports-api`              |
| S3 bucket            | `ea-dev-uploads-<account>-bucket` |
| SQS queue            | `ea-dev-uploads-queue`            |
| Dead-letter queue    | `ea-dev-uploads-dlq`              |

Bucket names are shared by all AWS accounts, so the bucket's name includes the account ID.
Helpers that CDK adds, such as the one that sets up S3 notifications, keep generated names.

Fixed names have two limits:

- Only one copy of a stage fits in an account and region.
- A change that makes CloudFormation replace a named resource, such as new table keys, can
  fail. Run `npm run destroy` first, or change the name. Both lose the table's data.

## API

### POST /reports

```bash
curl -X POST "$API/reports" -H 'content-type: application/json' \
  -d '{"employee":"ana","title":"Trip to Lima"}'
```

`201` returns the report: `id`, `employee`, `title`, `status` (`AWAITING_UPLOAD`), `createdAt`
and `uploadUrl`. `400` returns `{"error": "..."}` when a field is missing or blank.

### Upload the CSV

Send the file to `uploadUrl` within 15 minutes. Anyone who has the link can use it, so do not
log or share it.

```bash
curl -X PUT --upload-file expenses.csv "$UPLOAD_URL"
```

S3 then sends an event through the queue, and the report's `status` becomes `UPLOADED`. A
message that fails three times moves to the dead-letter queue, and stays there for 14 days.
The CSV's content is not checked yet.

## Data

One DynamoDB table, `ea-<stage>-reports-table`. All items of a report share `pk`.

| Item   | pk            | sk     |
|--------|---------------|--------|
| Report | `REPORT#<id>` | `META` |

The CSV of a report is stored in the uploads bucket as `<id>.csv`.

## Develop

```bash
npm test            # handler and stack tests; no AWS needed
npm run typecheck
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
| `types/`                  | shared types and their constants      |

Also:

- `scripts/`: deploy, destroy and end-to-end check
- `AGENTS.md`: conventions for this repo; `CLAUDE.md` loads it into Claude Code

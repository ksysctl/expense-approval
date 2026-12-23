# expense-approval

Expense report approval on AWS: DynamoDB, S3, SQS, Lambda, Step Functions, API Gateway and
CDK. Runs on local AWS (MiniStack) or on a real account with the same code.

Built so far (step 1 of 5): `POST /reports` creates a report in DynamoDB.

```
Client -> API Gateway -> Lambda (create-report) -> DynamoDB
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

## Names

Resources have fixed names that start with `expense-approval-`, so they are easy to find.
This means:

- Only one copy of the stack fits in an account and region.
- A change that makes CloudFormation replace a named resource, such as new table keys, can
  fail. Run `npm run destroy` first, or change the name. Both lose the table's data.

## API

### POST /reports

```bash
curl -X POST "$API/reports" -H 'content-type: application/json' \
  -d '{"employee":"ana","title":"Trip to Lima"}'
```

`201` returns the report: `id`, `employee`, `title`, `status` (`AWAITING_UPLOAD`) and
`createdAt`. `400` returns `{"error": "..."}` when a field is missing or blank.

## Data

One DynamoDB table, `expense-approval-reports`. All items of a report share `pk`.

| Item   | pk            | sk     |
|--------|---------------|--------|
| Report | `REPORT#<id>` | `META` |

## Develop

```bash
npm test            # handler and stack tests; no AWS needed
npm run typecheck
```

- `lib/`: the CDK stack
- `src/`: Lambda code
- `scripts/`: deploy, destroy and end-to-end check

#!/usr/bin/env bash
# Bootstrap CDK, build the Lambdas, create or update the stack. Safe to repeat.
set -euo pipefail
cd "$(dirname "$0")/.."

scripts/with-target.sh cdk bootstrap
scripts/with-target.sh cdk deploy --require-approval never --outputs-file "cdk-outputs.${STAGE:-dev}.json"
scripts/with-target.sh tsx scripts/api-url.ts
scripts/with-target.sh tsx scripts/publish-page.ts

#!/usr/bin/env bash
# Remove the stack of one STAGE and all its data. The shared CDK bootstrap stack is kept.
set -euo pipefail
cd "$(dirname "$0")/.."

# CloudFormation only deletes empty buckets. CDK's autoDeleteObjects would do this, but its
# helper Lambda hangs on MiniStack, which has no AWS SDK for functions that do not bundle it.
# It fails, and nothing is destroyed, if this account and region do not have the stack.
scripts/with-target.sh tsx scripts/empty-buckets.ts
scripts/with-target.sh cdk destroy --force

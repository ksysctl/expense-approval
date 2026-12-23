#!/usr/bin/env bash
# Remove the stack of one STAGE and all its data. The shared CDK bootstrap stack is kept.
set -euo pipefail
cd "$(dirname "$0")/.."

outputs="cdk-outputs.${STAGE:-dev}.json"
# CloudFormation only deletes empty buckets. CDK's autoDeleteObjects would do this, but its
# helper Lambda hangs on MiniStack, which has no AWS SDK for functions that do not bundle it.
if [ -f "$outputs" ]; then scripts/with-target.sh tsx scripts/empty-buckets.ts; fi
scripts/with-target.sh cdk destroy --force
rm -f "$outputs"

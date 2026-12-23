#!/usr/bin/env bash
# Remove the stack and all its data. The shared CDK bootstrap stack is kept.
set -euo pipefail
cd "$(dirname "$0")/.."

scripts/with-target.sh cdk destroy --force
rm -f cdk-outputs.json

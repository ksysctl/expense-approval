#!/usr/bin/env bash
# Run a command against the deploy target: TARGET=local (default, MiniStack) or TARGET=aws.
set -euo pipefail

case "${TARGET:-local}" in
  local)
    command -v aws-local >/dev/null || { echo "aws-local is not on PATH" >&2; exit 1; }
    curl -sf --max-time 2 http://127.0.0.1:4566/_ministack/health >/dev/null || aws-local start
    exec aws-local run -- "$@" ;;
  aws)
    # Left over from `eval "$(aws-local env)"`, it would send everything to MiniStack.
    [ -z "${AWS_ENDPOINT_URL:-}" ] || { echo "unset AWS_ENDPOINT_URL to use TARGET=aws" >&2; exit 1; }
    # CDK reads the AWS_DEFAULT_ names too, but the SDK does not. Without this, a script could work
    # in one account or region and CDK in another.
    region="${AWS_REGION:-${AWS_DEFAULT_REGION:-}}"
    profile="${AWS_PROFILE:-${AWS_DEFAULT_PROFILE:-}}"
    if [ -n "$region" ]; then export AWS_REGION="$region" AWS_DEFAULT_REGION="$region"; fi
    if [ -n "$profile" ]; then export AWS_PROFILE="$profile" AWS_DEFAULT_PROFILE="$profile"; fi
    exec "$@" ;;
  *) echo "unknown TARGET '$TARGET' (use local or aws)" >&2; exit 1 ;;
esac

#!/usr/bin/env bash
# Run a command against the deploy target: TARGET=local (default, MiniStack) or TARGET=aws.
set -euo pipefail

case "${TARGET:-local}" in
  local)
    command -v aws-local >/dev/null || { echo "aws-local is not on PATH" >&2; exit 1; }
    curl -sf --max-time 2 http://127.0.0.1:4566/_ministack/health >/dev/null || aws-local start
    exec aws-local run -- "$@" ;;
  aws) exec "$@" ;;
  *) echo "unknown TARGET '$TARGET' (use local or aws)" >&2; exit 1 ;;
esac

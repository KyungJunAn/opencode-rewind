#!/bin/bash
set -euo pipefail

# Only run in remote (web) environment
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

# opencode-checkpoint plugin has no npm dependencies.
# Verify git is available (required by the plugin at runtime).
git --version > /dev/null

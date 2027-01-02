#!/usr/bin/env bash
set -euo pipefail

: "${PRIVATE_ATTACHMENTS_SCAN_TMPDIR:?private scanner scratch directory is required}"
[[ -d "$PRIVATE_ATTACHMENTS_SCAN_TMPDIR" && ! -L "$PRIVATE_ATTACHMENTS_SCAN_TMPDIR" ]]
[[ "$(stat -c '%a' "$PRIVATE_ATTACHMENTS_SCAN_TMPDIR")" == 700 ]]

# One worker process per host prevents overlapping scans from this launcher.
# Deployments with multiple hosts must set an explicit replica limit as well.
lock_file="$PRIVATE_ATTACHMENTS_SCAN_TMPDIR/worker.lock"
exec 9>"$lock_file"
chmod 0600 "$lock_file"
if ! flock -n 9; then
  echo 'A private attachment scan is already active on this worker host.'
  exit 0
fi
exec bun scripts/private-attachment-worker.ts

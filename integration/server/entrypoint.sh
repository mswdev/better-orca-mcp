#!/bin/sh
# Server container entry point for the integration harness.
# Seeds a small git project and a large listing fixture, starts `orca-ide serve` without printing
# a pairing link, registers both with Orca and marks the container ready.
# Serve output goes to a file inside the container, never to container stdout.
set -eu

PROJECT_DIR=/home/orca/project
SERVE_LOG=/home/orca/serve.log
READY_MARKER=/home/orca/ready
# 5,000 files (Orca's files.list limit) under path parts near the 255-byte limit, so that one
# files.list answer passes the 4 MiB above which Orca stages a reply.
BIG_LISTING_DIR=/home/orca/big-listing
BIG_LISTING_FILES=5000
LONG_PART_BYTES=240
STATUS_ATTEMPTS=120
STATUS_INTERVAL_SECONDS=1

seed_project() {
  mkdir -p "$PROJECT_DIR"
  cd "$PROJECT_DIR"
  git init --quiet --initial-branch=main
  git config user.name "Integration Harness"
  git config user.email "harness@example.com"
  printf '# Integration harness project\n' > README.md
  git add README.md
  git commit --quiet -m "chore: seed integration project"
  cd /home/orca
}

seed_big_listing() {
  long_part=$(head -c "$LONG_PART_BYTES" /dev/zero | tr '\0' x)
  files_dir="$BIG_LISTING_DIR/$long_part/$long_part"
  mkdir -p "$files_dir"
  i=0
  while [ "$i" -lt "$BIG_LISTING_FILES" ]; do
    : >"$files_dir/$(printf '%04d' "$i")-$long_part"
    i=$((i + 1))
  done
  cd "$BIG_LISTING_DIR"
  git init --quiet --initial-branch=main
  git config user.name "Integration Harness"
  git config user.email "harness@example.com"
  git add -A
  git commit --quiet -m "chore: seed large listing fixture"
  cd /home/orca
}

wait_for_runtime() {
  attempt=0
  while [ "$attempt" -lt "$STATUS_ATTEMPTS" ]; do
    # `status` exits 0 even while the runtime is down, so read its state instead.
    if orca-ide status --json 2>/dev/null | grep -q '"state": "ready"'; then
      return 0
    fi
    if ! kill -0 "$SERVE_PID" 2>/dev/null; then
      echo "orca-ide serve exited before it became ready" >&2
      return 1
    fi
    attempt=$((attempt + 1))
    sleep "$STATUS_INTERVAL_SECONDS"
  done
  echo "orca-ide serve did not become ready in time" >&2
  return 1
}

seed_project
seed_big_listing
orca-ide serve --bind 0.0.0.0 --pairing-address orca-server --no-pairing >"$SERVE_LOG" 2>&1 &
SERVE_PID=$!
trap 'kill "$SERVE_PID" 2>/dev/null || true' TERM INT
wait_for_runtime
orca-ide repo add --path "$PROJECT_DIR" --json >/dev/null
orca-ide repo add --path "$BIG_LISTING_DIR" --json >/dev/null
touch "$READY_MARKER"
echo "orca harness server ready"
wait "$SERVE_PID"

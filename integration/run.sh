#!/bin/sh
# Container integration harness.
#
#   sh integration/run.sh            build, start, pair, test, and always tear down
#   sh integration/run.sh up         build and start the containers, then pair the runner
#   sh integration/run.sh test       run the integration tests in a running stack (repeatable)
#   sh integration/run.sh down       remove the containers, network, volume and images
#
# Everything runs in throwaway containers on a private network: no published ports, no host
# Orca data, no Docker socket. The pairing code moves from the server to the runner by file on
# a shared volume and is never printed. Do not add `set -x` to this script.
set -eu

# Override to run more than one harness at a time on the same Docker host.
PROJECT_NAME=${BETTER_ORCA_MCP_HARNESS_PROJECT:-better-orca-mcp-integration}
ROOT_DIR=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)
COMPOSE_FILE="$ROOT_DIR/integration/compose.yaml"
ENV_FILE=$(mktemp)

compose() {
  docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

# Build arguments come from orca-pin.json; nothing else names an Orca version.
write_build_args() {
  (cd "$ROOT_DIR" && npx --no-install tsx integration/pin-build-args.ts) >"$ENV_FILE"
}

# Replace anything that looks like a pairing link before showing diagnostics.
redact_stream() {
  sed -E -e 's#orca://[^[:space:]"]*#orca://[redacted]#g' \
    -e 's#([?&](code|token|pair)=)[^[:space:]"&]*#\1[redacted]#g'
}

up() {
  write_build_args
  compose build
  compose up --detach --wait
  pair
}

pair() {
  # The offer is written straight to a 0600 file on the shared volume; nothing reaches stdout.
  compose exec -T orca-server sh -c \
    'umask 077; orca-ide pair --address orca-server --json >/pairing/offer.json 2>/pairing/offer.err'
  # pair.ts registers the link with ::add-mask:: on GitHub Actions before it uses it.
  compose exec -T -e GITHUB_ACTIONS="${GITHUB_ACTIONS:-}" runner \
    npx --no-install tsx integration/runner/pair.ts
  # A pairing code is single use; remove the spent offer.
  compose exec -T orca-server rm -f /pairing/offer.json /pairing/offer.err
}

# A fresh offer for each test run, for the operator `pair add` test, which pairs it into a store
# of its own. Written straight to a 0600 file; pair.ts masks it on GitHub Actions before use.
create_operator_offer() {
  compose exec -T orca-server sh -c \
    'umask 077; orca-ide pair --address orca-server --json >/pairing/operator-offer.json 2>/pairing/operator-offer.err'
  compose exec -T -e GITHUB_ACTIONS="${GITHUB_ACTIONS:-}" runner \
    npx --no-install tsx integration/runner/pair.ts --mask-operator-offer
}

# Spent or not, the offer leaves the volume when the tests end.
remove_operator_offer() {
  compose exec -T orca-server rm -f /pairing/operator-offer.json /pairing/operator-offer.err
}

run_tests() {
  create_operator_offer
  test_status=0
  compose exec -T runner npm run test:integration || test_status=$?
  remove_operator_offer
  return "$test_status"
}

show_diagnostics() {
  echo "--- integration harness diagnostics (pairing links redacted)" >&2
  compose ps --all >&2 || true
  compose logs --no-color --tail 50 2>&1 | redact_stream >&2 || true
  compose exec -T orca-server tail -n 50 /home/orca/serve.log 2>&1 | redact_stream >&2 || true
}

down() {
  compose down --volumes --rmi local --remove-orphans >/dev/null 2>&1 || true
}

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    show_diagnostics
  fi
  down
  rm -f "$ENV_FILE"
  exit "$status"
}

case "${1:-all}" in
  all)
    trap cleanup EXIT
    trap 'exit 130' INT TERM
    up
    run_tests
    ;;
  up)
    trap 'rm -f "$ENV_FILE"' EXIT
    up
    ;;
  test)
    # Also removes the offer when the run is interrupted or the offer step itself fails.
    trap 'remove_operator_offer >/dev/null 2>&1 || true; rm -f "$ENV_FILE"' EXIT
    trap 'exit 130' INT TERM
    run_tests
    ;;
  down)
    trap 'rm -f "$ENV_FILE"' EXIT
    down
    ;;
  *)
    echo "usage: sh integration/run.sh [all|up|test|down]" >&2
    exit 2
    ;;
esac

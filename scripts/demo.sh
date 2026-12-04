#!/usr/bin/env bash
# One-command evaluation demo for Skeleton Core.
#
#   npm run demo        (or: bash scripts/demo.sh)
#
# Builds the project, starts the REST API on a scratch port with a
# throwaway data file, then proves the skeleton's claims end-to-end:
# the CLI and the API share one data file with no integration code,
# two further domains (notes, then stock) run on the same core, an
# oversell is refused by the domain rule, and invalid input is
# rejected as a clean 400. Every step asserts its result; the script
# exits non-zero at the first failed claim and prints PASS lines as
# it goes. Nothing outside the temp directory is touched.

set -u
cd "$(dirname "$0")/.."

PORT="${DEMO_PORT:-3457}"
BASE="http://127.0.0.1:${PORT}"
WORK="$(mktemp -d)"
export STORE_FILE="${WORK}/tasks.json"
export NOTES_FILE="${WORK}/notes.json"
export INVENTORY_FILE="${WORK}/inventory.json"
export LOG_LEVEL="error"
SERVER_PID=""

cleanup() {
  if [ -n "${SERVER_PID}" ]; then kill "${SERVER_PID}" 2>/dev/null || true; fi
  rm -rf "${WORK}"
}
trap cleanup EXIT

fail() { echo "DEMO FAIL: $1"; exit 1; }
step() { echo; echo "== $1"; }

step "Build"
npm run build >/dev/null 2>&1 || fail "build failed — run 'npm install' once, then retry"

step "Start the API (app one) on ${BASE}"
PORT="${PORT}" node dist/app-one-api/src/main.js &
SERVER_PID=$!
for i in $(seq 1 50); do
  if curl -sf "${BASE}/health" >/dev/null 2>&1; then break; fi
  sleep 0.2
  [ "$i" = "50" ] && fail "API did not come up on ${BASE}"
done
echo "API healthy: $(curl -s "${BASE}/health")"

step "Create two tasks through the CLI (app two)"
node dist/app-two-cli/src/main.js add "Raise the skeleton" >/dev/null || fail "CLI add 1"
node dist/app-two-cli/src/main.js add "Wire the second app" >/dev/null || fail "CLI add 2"
node dist/app-two-cli/src/main.js list

step "The API reads the CLI's tasks back — same file, no integration code"
TASKS="$(curl -s "${BASE}/tasks")"
echo "${TASKS}" | grep -q "Raise the skeleton" || fail "API did not see the first CLI task"
echo "${TASKS}" | grep -q "Wire the second app" || fail "API did not see the second CLI task"
echo "PASS: API sees both CLI-created tasks"

step "Mark one done in the CLI; the API's filter agrees"
ID="$(node dist/app-two-cli/src/main.js list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].id.slice(0,8)))')"
node dist/app-two-cli/src/main.js done "${ID}" >/dev/null || fail "CLI done"
DONE="$(curl -s "${BASE}/tasks?status=done")"
echo "${DONE}" | grep -q "Raise the skeleton" || fail "API status filter disagrees with the CLI"
echo "PASS: done in the terminal is done over HTTP"

step "A second domain — notes — on the same core, its own file"
node dist/app-three-notes/src/main.js add "Skeletons are domain-agnostic" --tags demo >/dev/null || fail "notes add"
NOTES="$(node dist/app-three-notes/src/main.js list)"
echo "${NOTES}" | grep -q "domain-agnostic" || fail "notes list missing the note"
echo "PASS: notes CLI works end-to-end; the tasks file was never its business"

step "A third domain — stock — on the same core, with a rule tasks never needed"
node dist/app-four-inventory/src/main.js add demo-1 "Demo widget" --qty 3 >/dev/null || fail "stock add"
SID="$(node dist/app-four-inventory/src/main.js list --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].id.slice(0,8)))')"
node dist/app-four-inventory/src/main.js adjust "${SID}" -3 >/dev/null || fail "stock sell-out"
if node dist/app-four-inventory/src/main.js adjust "${SID}" -1 2>/dev/null; then
  fail "oversell was allowed — stock went negative"
fi
echo "PASS: stock CLI works end-to-end; selling past zero is refused, stock never goes negative"

step "Invalid input is a clean 400, not a crash"
CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BASE}/tasks" -H 'content-type: application/json' -d '{"title":""}')"
[ "${CODE}" = "400" ] || fail "expected HTTP 400 for an empty title, got ${CODE}"
echo "PASS: empty title rejected with HTTP 400"

echo
echo "DEMO PASS: two transports, one core, one shared file, three domains, clean errors."

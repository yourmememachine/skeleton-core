# Build log — Kiroween 2026 / Skeleton Crew

Build completed 2026-11-17 (Vancouver). Environment: Node v24.22.1,
npm 10.9.4, TypeScript 5.x (dev-only dependency; runtime is pure Node
standard library).

## Rules check (Devpost, kiroween.devpost.com — read 2026-11-17)

- Skeleton Crew = lean skeleton template + **two distinct applications
  in two separate repo folders** → `app-one-api/`, `app-two-cli/` ✓
- Public GitHub repo, open-source licence file → MIT `LICENSE` ✓ (push itself is Dilip's step)
- `/.kiro` at repo root with specs/hooks/steering, **not gitignored** →
  present; `.gitignore` explicitly documents leaving it in ✓
- New project built inside Oct 30 – Dec 4, 2026 window ✓ (started Nov 17)
- Text description + write-up on Kiro usage → `SUBMISSION.md` + README ✓
- Demo video < 3 min, public YouTube → script ready (`DEMO-SCRIPT.md`); recording/upload is Dilip's step
- Working app → both apps run from the repo quickstart in < 1 minute; no hosted URL (nothing to host — the template is the product; the repo URL goes in that form field, noted in ENTRY-CHECKLIST.md)
- Eligibility: Canada is eligible (only Quebec is excluded among Canadian regions) ✓
- Deadline: **Dec 4, 2026, 2:00 PM PT**, no extensions.

## What was built

Starting point was a partial scaffold (config/logger/errors + TODO app
stubs, no package.json/tsconfig/tests). Finished in this run:

- **Core completed**: `store.ts` (atomic JSON store), `tasks.ts` (domain
  service + all validation), `http.ts` (router on node:http, `Reply`,
  error→status mapping, `/health`), `cli.ts` (argv parsing, dispatch,
  error→exit-code mapping), `shutdown.ts` (graceful SIGINT/SIGTERM).
  `config.ts` gained `storePath` (env `STORE_FILE`).
- **app-one-api**: full task CRUD over HTTP (201/204/400/404 verified),
  router split into `src/app.ts` (testable factory) + `src/main.ts`.
- **app-two-cli**: `add/list/get/done/remove/help`, `--json`, 8-char id
  prefixes, exit codes 0/2/3 verified.
- **.kiro completed**: added `specs/skeleton-core/design.md`,
  `steering/structure.md`, and three real hook definitions
  (`spec-check-on-save.json`, `typecheck-and-test-on-core-change.json`,
  `test-on-task-complete.json`); `tasks.md` checked off against reality.
- **Docs**: README rewritten (quickstart + Kiro write-up), per-app
  READMEs, `SUBMISSION.md` (paste-ready Devpost text), `DEMO-SCRIPT.md`
  (~2:20 captioned capture), `ENTRY-CHECKLIST.md` (Dilip's steps only).

## Bug found by live verification (and fixed)

First joint live run: the CLI marked a task done while the API was
running, and the API's filtered view did not change — the store's
in-memory cache never re-read the file. Fixed in the core (not in an
app): the cache is now keyed on the file's mtime, so an external rewrite
is picked up on the next read. Regression test added
(`store.test.ts`: "an external rewrite is picked up on the next read").
Re-verified live afterwards: CLI writes appear in the API and API writes
appear in the CLI, both directions, processes running simultaneously.

## Verification runs (actual output)

1. `npm test` (build + node --test) — **24 tests, 24 pass, 0 fail**:
   - core units: config (4), errors (3), logger (2), store (4), tasks (4), cli parse/exit codes (3)
   - app-one-api integration (3): health, full CRUD + error mapping over real HTTP, malformed JSON → 400
   - app-two-cli integration (1): subprocess lifecycle, exit codes 2/3, and the cross-app proof — CLI-created data read back through the API over HTTP from the same store file
2. Manual smoke (live processes, one shared `STORE_FILE`):
   - `GET /health` → `{"status":"ok","service":"skeleton-app"}`
   - CLI `add` ×2 → API `GET /tasks` lists both; API `POST` → CLI `list` shows it
   - `POST {"title":""}` → `400 {"error":"VALIDATION",...}`
   - CLI `done <prefix>` → API `GET /tasks?status=done` returns it
3. Clean-tree check: `rm -rf node_modules dist data && npm install && npm test`
   → 3 packages installed, **24/24 pass** — the exact flow a judge runs.

## Not done (by design — Dilip-personal, see ENTRY-CHECKLIST.md)

Devpost registration, Kiro/AWS Builder ID sign-in, GitHub repo creation
+ push, YouTube demo upload. No spending anywhere in this build.

---

## Review fixes — 2026-11-17 (Dilip's code review)

Dilip reviewed the raw source and his fixes were applied the same day,
in his priority order. No new dependencies; runtime is still pure Node
standard library; the layout and the "no framework, no magic" stance
are unchanged.

- **Store file lock** (`store.ts`): every write now runs under an
  exclusive `<store>.lock` (`wx` create, 25 attempts, 20–50 ms jittered
  backoff, locks older than ~10 s treated as stale and broken, released
  in a `finally`). The atomic temp-file-then-rename write and the
  mtime-keyed cache are unchanged. On top of the lock, the store gained
  `mutate()`: a read-modify-write that re-checks the mtime *inside* the
  lock and reloads before merging, so a change computed from stale
  in-memory records cannot clobber the other process's newer writes.
  `TaskService.create/update/remove` now go through `mutate()`.
- **Tighter types**: `TaskService.update` takes a typed `TaskPatch`
  (`title?: string; status?: TaskStatus`) instead of
  `Record<string, unknown>`; the app layer shapes wire bodies into a
  `TaskPatch` via a local `asTaskPatch()` adapter (the only casts left,
  at the transport boundary) and routes use `params.id!` instead of
  `as string`. Validation still lives in the service.
- **Store `clear()`**: empties the records and persists the empty
  array under the same lock — for tests.
- **Shutdown robustness**: `onShutdown` accepts an opt-in
  `{ catchErrors: true }` to also run cleanups (and exit 1) on
  `uncaughtException` / `unhandledRejection`. Default behaviour is
  unchanged.
- **CLI `--json` consistency**: `remove` now prints the removed task
  as JSON under `--json`, and every task-printing command's usage line
  advertises `[--json]`.
- **Docs**: README gained a "Concurrency" section (lock behaviour, and
  full-UUID-in-the-API vs 8-char-prefix-in-the-CLI by design).

Verification: clean-tree run (`rm -rf node_modules dist` →
`npm install` → `npm test`) — **31 tests, 31 pass, 0 fail** (was 24;
+4 store: lock serialisation, stale-lock break, `clear()`, concurrent
two-instance appends lose no records; +1 tasks: two services sharing
one file lose no creates under concurrency; +2 shutdown: opt-in
verified on and off). The API integration test also gained a
bogus-status PATCH → 400 case, and the CLI integration test now covers
`get --json` and `remove --json`.

## Hardening — 2026-11-17 (post-review nits)

Two nits found reviewing the fixed code, both closed:

- **Lock ownership token** (`skeleton-core/src/store.ts`): `withLock`
  used to remove the lockfile unconditionally on release. If a hold
  ever outlived the 10 s stale limit, another process could break the
  "stale" lock and take its own — and the first holder's release would
  then have deleted the second owner's live lock. Acquire now writes a
  unique ownership token (`pid:timestamp:uuid`) into the lockfile;
  release reads the file back and removes it only if the token is
  still ours. Regression test: a lock whose content is replaced by
  another owner mid-hold survives the first holder's release.
- **Malformed URL encoding** (`skeleton-core/src/http.ts`):
  `decodeURIComponent` in `matchSegments` threw `URIError` on a
  malformed `%` sequence, surfacing as 500 INTERNAL. Decoding now goes
  through `decodeParam`, which converts it to
  `AppError("Malformed URL encoding", "VALIDATION", 400)` — a client
  error. API integration test: `GET /tasks/%E0%A4%A` → 400 VALIDATION.

Verification: clean-tree run (`rm -rf node_modules dist` →
`npm install` → `npm test`) — **33 tests, 33 pass, 0 fail** (was 31;
+1 store: lock-ownership regression; +1 API: malformed-encoding 400).

## Correctness and contract pass — 2026-11-19

A full re-read of the core and both apps against their own docs,
fixing what a judge running the code would hit:

- **Store snapshots** (`store.ts`, `tasks.ts`): reads and service
  results are deep copies — a caller mutating a returned record no
  longer rewrites stored state or bypasses validation. The cache
  stamp is now mtime + size, and a write stamps its temp file before
  the rename so a foreign write can never be adopted as our own.
- **Locking** (`store.ts`): a stale lock is broken by renaming it
  aside (only the process that wins the rename deletes it), a nested
  write from inside a mutate callback fails with a clear error
  instead of deadlocking, and a corrupt or empty store file reports
  "does not contain valid JSON" naming the file.
- **HTTP** (`http.ts`): a malformed request-target (`GET http://[::1/…`)
  gets a 400 response instead of a hung socket; GET/DELETE request
  bodies are drained so keep-alive connections stay usable.
- **Service contract** (`tasks.ts`): non-object input and empty
  patches are ValidationErrors — an empty PATCH no longer returns 200
  while bumping `updatedAt`, so the API and the new CLI `edit`
  command share one patch contract.
- **CLI** (`cli.ts`, app-two `main.ts`): `--flag=value` parses as the
  flag's value (it was swallowed as a positional); `--` ends flag
  parsing; exit codes follow the error's HTTP status in both
  transports; ids must be a full UUID or the printed 8-char prefix
  (a 1-char "prefix" could previously act on the only stored task);
  unquoted multi-word titles are joined, not truncated; a valueless
  `--status` is a usage error; ambiguous prefixes name their matches;
  `remove` prints the 8-char id; a stray invalid `PORT` no longer
  blocks the CLI, and config errors exit 2 with one line.
- **Config / logger / errors** (`config.ts`, `logger.ts`,
  `errors.ts`): PORT spellings like `0x10` are rejected; empty
  SERVICE_NAME / STORE_FILE fail fast; caller log metadata can no
  longer overwrite the reserved `ts`/`level`/`msg` fields, and an
  unserialisable meta object degrades instead of throwing after a
  response was sent; an out-of-range AppError status is rejected at
  construction instead of crashing the error path itself.
- **API main** (`app-one-api/src/main.ts`): `/health` now reports
  `app-one-api` by default, the ready line logs only once the port is
  bound, and a failed bind exits instead of idling.
- **Docs**: test counts corrected to the real total everywhere, the
  "only dependency" line now names both dev dependencies, hook
  descriptions match the hook definitions, the spec gained the
  cross-process concurrency requirement, and `demo/` is gitignored.

Verification: `npm test` — **63 tests, 63 pass, 0 fail** (was 33;
+30 across store snapshots/locking, config, logger, errors, CLI
parsing and run paths, a new HTTP transport suite, API contract
assertions, CLI contract/exit-code tests, both-directions live
cross-app sharing, and a boot test of the real API `main.ts`).

## Store hardening + second domain (2026-11-27)

An outside judging review pushed on three things: the store cache's
(mtime, size) stamp, the lock's stale-break behaviour under a
legitimately long hold, and whether reuse was proven beyond one
domain. What changed, all in the core or as new apps — no app logic
was touched:

- **Store stamp** is now inode + change time + mtime + size. A
  rewrite that forces the mtime back and keeps the byte length
  identical is still detected, because change time cannot be set
  from user space and every store write lands by rename (new inode).
  Regression test: "a foreign rewrite with identical size and forced
  identical mtime is still detected".
- **Lock takeover aborts the displaced write.** The store re-checks
  lock ownership immediately before the rename; a write whose lock
  was broken as stale and re-taken mid-hold throws instead of
  committing over the new owner's work. (This replaced the older
  contract, which only guaranteed the displaced holder's *release*
  would not delete the new owner's lock.) The lock wait is now a
  time budget (8 s, below the 10 s stale horizon) instead of a fixed
  attempt count, which starved under bursts of queued writers.
  Tests: rewritten takeover test, plus a 60-append two-instance
  stress test next to the existing 20-append one.
- **Second domain**: `app-three-notes/` — a notes CLI (add, list,
  get, search, remove) with its own service and validation, built
  only on the core's infrastructure exports. The core did not change
  for it. Its suite includes a file-isolation test: with STORE_FILE
  pointing at a tasks file, the notes app still writes only its own
  notes file and leaves the tasks file byte-identical.
- **One-command demo**: `npm run demo` (scripts/demo.sh) builds,
  boots the API on a scratch port with a throwaway file, and asserts
  the cross-app sharing, the notes domain, and the 400-on-invalid
  claim end-to-end.
- **KIRO-EVIDENCE.md** added: the steering → spec → hooks → defect
  chain → requirement-to-test traceability, auditable from the repo.

Verification: `npm test` — **69 tests, 69 pass, 0 fail** (was 63;
+2 store, +4 notes) and `npm run demo` — DEMO PASS.

## 2026-11-30 — Store contract hardening (external review round)

An external review of the submitted entry verified the code at the
freeze commit and raised two store findings, both confirmed against
the source before fixing:

- **save() snapshot race**: the caller's array crossed an async lock
  acquisition before being serialised, so mutating it after invoking
  save() could change what landed. save() now snapshots its input
  synchronously, before the first await; a regression test mutates
  the input between invocation and settlement.
- **Stale-lock stealing race**: breaking an old lock was a
  check-then-rename on a pathname — not atomic, so it could move a
  successor's fresh lock. Automatic stealing is removed entirely:
  waiters fail after their budget with an error naming the lock
  file, and manual removal (after confirming no writer is running)
  is the documented recovery. The pre-commit ownership re-check and
  mid-hold abort stay as the guard against external replacement.
- Each write now stages into its own uniquely named temp file and
  cleans it up on abort, instead of sharing one temp path.
- Lock-wait budget is now an optional constructor parameter (default
  unchanged at 8 s) so contention tests run in milliseconds.

Verification: `npm test` — **70 tests, 70 pass, 0 fail** (69 + 1
snapshot test; the stale-break test replaced by a never-stolen test)
and `npm run demo` — DEMO PASS.

## 2026-12-03 — Lock identity hardening + third domain

- The lock holder now keeps the lock file open for the whole hold and
  proves ownership by identity — the inode of the file it created,
  read through the open handle, plus the token — before a write
  commits. Release no longer deletes by pathname: the holder renames
  its lock file aside, re-verifies the moved file's inode, and only
  then removes it, so a successor's lock can never be the file a
  release deletes. Two new tests pin the successor-lock release case
  and the clean-release case.
- `app-four-inventory` added: a stock CLI, a third domain on the same
  core (no core changes for the app), with the never-negative stock
  rule enforced inside the locked read-modify-write. Five integration
  tests, including CLI subprocess runs and file isolation against the
  tasks and notes files.
- The demo gained a stock beat: add, sell out, and a refused oversell.

Verification: `npm test` — **77 tests, 77 pass, 0 fail** and
`npm run demo` — DEMO PASS (three domains).

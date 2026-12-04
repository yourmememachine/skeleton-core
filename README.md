# Skeleton Core — one lean foundation, four working apps

**Kiroween 2026 · Skeleton Crew category.**

Every small service project starts by re-writing the same bones:
config loading, logging, error handling, a data layer, an HTTP layer.
Skeleton Core writes those bones **once**, properly — a lean TypeScript
core you can read in one sitting — and then proves the skeleton carries
real weight by standing **four applications** on it:

- **`app-one-api/`** — a REST API (routes, JSON, status codes).
- **`app-two-cli/`** — a terminal task manager (commands, flags, exit codes).
- **`app-three-notes/`** — a notes CLI: a *different domain* (no task
  code at all) standing on the same infrastructure, added without
  changing the core.
- **`app-four-inventory/`** — a stock CLI: a *third* domain, with a
  rule neither earlier domain needed (stock can never go negative,
  enforced inside the store's locked read-modify-write), also added
  without changing the core.

The two task apps drive the *same* domain service over the *same* data
file; neither contains any business logic. Point them at one
`STORE_FILE` and they share data live, in both directions, with zero
integration code — that is the whole argument of the skeleton,
demonstrated instead of claimed. The notes and stock apps make the
second half of the argument: the reuse is in the infrastructure, not
the domain.

## Who this is for

Solo developers and small teams starting a Node service or tool who
would otherwise copy last project's plumbing — or pull in a framework
whose magic they then have to learn. The skeleton is the middle path:
the bones a real service needs (validated config, structured logs,
typed errors, a store that survives two processes sharing it, HTTP and
CLI transports) with **no dependency injection container, no ORM, no
decorators** — every module does one job and can be read in minutes.
Take it when you want a starting point you fully understand; swap the
one store module when a real database shows up.

## The production path (what is deliberately not here)

A skeleton's job is the bones, not the whole body. The concerns a
production service adds are absent **on purpose**, and each has a
marked seam where it plugs in — no core redesign needed:

- **A real database** — the domain services depend only on the
  store's shape (`all` / `save` / `clear` / `mutate`). Implement those
  four methods over your database and `store.ts` is the only module
  that changes; both transports and the services never notice.
- **Auth** — the HTTP router is the single choke point every request
  passes through, and the CLI reads the same validated config; an
  auth check belongs in a wrapper around the router / at command
  dispatch, fed by config, not scattered through handlers.
- **Metrics and tracing** — the logger sits behind the `Logger`
  interface (`createLogger` returns it; every module takes it as a
  dependency). A metrics-emitting implementation drops in at wiring
  time.
- **Richer domains** — the three domains here (tasks, notes, stock) are
  deliberately minimal: they exist to prove the core carries weight,
  not to be products. A real domain is a new service module plus a
  transport wiring file, the same shape as `tasks.ts`, `notes.ts` and
  `inventory.ts`.

What the skeleton does not do is pretend these are solved. It keeps
them out, names the seam, and keeps the bones readable.

## Quickstart

```bash
npm install
npm run build        # tsc → dist/
npm test             # 77 tests: core units + all four apps' integration tests
npm run demo         # one-command proof: builds, boots the API, drives it
                     # with both CLIs against one shared file, asserts every claim

# App 1 — the API (terminal 1)
PORT=3000 npm run start:api
curl localhost:3000/health
curl -X POST localhost:3000/tasks -H 'content-type: application/json' -d '{"title":"Raise the skeleton"}'
curl localhost:3000/tasks

# App 2 — the CLI (terminal 2, same data file)
npm run start:cli -- add "Wire the second app"
npm run start:cli -- list
npm run start:cli -- done <id-prefix>
```

Requires Node 20+. No runtime dependencies — the runtime is pure Node
standard library; the only dev dependencies are TypeScript and
@types/node.

Two notes for a first run: the `start:*` scripts rebuild before they
launch, so allow a few seconds and wait for the API's `listening` /
`app-one-api ready` log lines before curling. And `STORE_FILE` is
resolved relative to the working directory (default `data/tasks.json`)
— run from the repo root, as the scripts above do, or set an absolute
path so both apps point at the same file.

## The core (`skeleton-core/src/`)

| Module | One job |
|---|---|
| `config.ts` | Env config, validated once at startup, fail-fast messages. |
| `logger.ts` | Structured JSON logging behind a swappable interface. |
| `errors.ts` | `AppError` / `NotFoundError` / `ValidationError` — errors as values at boundaries. |
| `store.ts` | JSON-file store: lockfile-serialised atomic writes; cache keyed on the file's stamp (inode, change time, mtime, size) so another process's writes are picked up live — even one that forces the mtime back. The lock is held as an open file and proven by identity (inode + token) before a write commits; a write whose lock is taken over mid-hold aborts rather than clobbering the new owner, and release renames the holder's own file aside before removing it, so a successor's lock is never the file deleted. |
| `tasks.ts` | The domain service: the task model + all validation, shared by both apps. |
| `http.ts` | Router on `node:http` — patterns with `:params`, JSON in/out, error→status mapping. |
| `cli.ts` | argv parsing, subcommand dispatch, error→exit-code mapping. |
| `shutdown.ts` | Graceful SIGINT/SIGTERM cleanup. |

The design rule that makes it work: **transports translate, the core
decides.** Validation lives in the domain service, never in a route or a
command; transports only convert `AppError`s into HTTP statuses or exit
codes. Add a third transport tomorrow and the core does not change.

## Concurrency: two apps, one file

Sharing one store file between the API and the CLI is safe by design:

- **Writes are serialised by a lockfile.** Every write runs under an
  exclusive `<store>.lock` (created with `wx`, waited on with a small
  jittered backoff under an 8-second budget). The lock is never
  stolen, however old it looks: pathname-based filesystem operations
  cannot atomically prove that the lock a waiter inspected is the
  lock it goes on to remove, so automatic stealing can always take a
  successor's live lock by mistake. Instead, a writer whose budget
  runs out fails with an error naming the lock file, and deleting
  that file by hand — once no writer is running — is the recovery
  path for a crashed writer's lock. Inside the lock, each write
  stages into its own uniquely named temp file and renames over the
  target, and read-modify-write operations reload first if the file
  changed, so two processes cannot lose each other's updates. The
  holder keeps the lock file open for the whole hold, and before
  committing it re-proves ownership by identity: the file at the
  lock path must be the very file it created (same inode as the
  open handle) and still carry its token. If the lock file was
  removed or replaced externally mid-hold, the write **aborts with
  an error** instead of landing on top of another writer's work.
  Release is just as careful: the holder renames its lock file
  aside under a name only it can pick, re-checks the moved file's
  inode, and only then removes it — a successor's lock, which can
  only exist at the path once the holder's file is gone, is never
  the file that gets deleted. Every part of that contract is
  covered by a dedicated test.
- **Reads never lock.** They use the stamp-keyed cache (inode, change
  time, modification time, size): another process's committed write
  is picked up on the next read, and a rewrite crafted to keep the
  same size and force the same mtime is still caught, because change
  time cannot be forged from user space. Also covered by a dedicated
  test.
- **IDs differ by transport, on purpose.** The API addresses tasks by
  their full UUID (`GET /tasks/<uuid>`); the CLI also accepts the
  8-character prefixes it prints, because humans copy those. Prefix
  resolution is a CLI convenience, not part of the API contract.

### The locking boundary, stated plainly

The lockfile coordinates processes that cooperate through this
store; it is a safeguard, not a fencing primitive. Two parts of the
protocol are structural, not matters of timing: a lock is never
stolen (a waiter only ever fails, it never removes), and a release
can never delete a successor's lock (the holder removes only the
file it provably created, moved aside by rename first). The commit
check is a check, though — ownership is re-proven by inode and
token immediately before the write lands, and a detected change
aborts the write, but no pathname protocol can make that proof and
the landing atomic at the operating-system level, and the store
does not claim to survive a hostile process deliberately racing
its lock file in that final instant. What it guarantees is
narrower and honest: cooperating writers serialise, a lock is
never stolen, a released lock is always the holder's own file, a
displaced write aborts rather than clobbering, and a crashed
writer's lock is recovered by hand. A workload that needs stronger
fencing needs an OS locking primitive or a real database — that
trade is deliberate for a dependency-free local store.

## How Kiro was used

This project was built spec-first in Kiro, and the artefacts are in the
repo, in `/.kiro` at the root:

- **Steering** (`.kiro/steering/`) — `product.md` (lean, one-job
  modules, stdlib-first), `tech.md` (strict TypeScript, Node's built-in
  test runner, fail-fast config), `structure.md` (layout + the rule
  that apps import the core only through its index).
- **Specs** (`.kiro/specs/skeleton-core/`) — `requirements.md` →
  `design.md` → `tasks.md`. The core's spec was written before either
  app's wiring; both apps were then generated against the finished,
  tested core rather than alongside it.
- **Hooks** (`.kiro/hooks/`) — three agent hooks used during the build:
  `spec-check-on-save` (flag drift between spec and core code),
  `typecheck-and-test-on-core-change` (a core edit re-runs the full
  suite — the core is shared, so both apps must still pass), and
  `test-on-task-complete` (when the spec's task list is edited, an
  agent runs the full suite and reports the counts before work moves
  on).

The spec-driven flow earned its keep once in a way worth mentioning:
the first live run of both apps together exposed that the store's
in-memory cache hid the other process's writes. The fix — keying the
cache on the file's mtime — went into the spec's design notes and the
store module, with a regression test, instead of becoming a workaround
in one of the apps. (That stamp has since been strengthened to the
four-part key described under Concurrency.) `KIRO-EVIDENCE.md` traces the whole chain —
steering → spec → hooks → that defect and its fix → the tests that
cover each requirement.

## Layout

```
.kiro/            steering, specs, hooks (required at repo root)
skeleton-core/    the template: src/ + test/
app-one-api/      proof app 1: REST API (src/app.ts router, src/main.ts wiring)
app-two-cli/      proof app 2: task CLI
app-three-notes/  proof app 3: notes CLI — a second domain on the same core
app-four-inventory/ proof app 4: stock CLI — a third domain on the same core
scripts/          demo.sh — the one-command evaluation demo (npm run demo)
```

## Licence

MIT — see `LICENSE`.

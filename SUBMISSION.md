# Devpost submission text — paste-ready (Kiroween 2026, Skeleton Crew)

## Project name
Skeleton Core

## Tagline
One TypeScript skeleton, four apps, three domains — a REST API and a CLI sharing one core, one data file, zero integration code — plus notes and stock apps proving the reuse is in the infrastructure. *(Shortened from the fuller draft to fit Devpost's 200-character elevator-pitch limit.)*

## Category
Skeleton Crew

## Bonus prizes to select (if offered on the form)
- Best Demo Video (the demo is a tight screen capture of the cross-app flow, with a caption track recorded alongside it)

## Description (features & functionality)

Every small service project starts by re-writing the same bones: config loading, logging, error handling, a data layer, an HTTP layer. Skeleton Core writes those bones once, properly — a lean TypeScript core you can read in one sitting — and proves the skeleton carries real weight by standing four applications across three domains on it. It is for solo developers and small teams starting a Node service who want those bones without a framework's magic: no dependency-injection container, no ORM, no decorators — every module does one job and can be read in minutes.

**The core** (`skeleton-core/`) has one module per job: validated fail-fast config, structured JSON logging, an error contract (`AppError` → HTTP status or CLI exit code), an atomic JSON-file store, the domain service, an HTTP router on `node:http`, a CLI transport, and graceful shutdown. Runtime dependencies: none — pure Node standard library.

**Proof app 1 — `app-one-api`** is a REST API for tasks: health check, list with status filter, create (201), get, patch, delete (204), with validation and not-found errors mapped by the core. It contains no business logic — only route wiring.

**Proof app 2 — `app-two-cli`** is a terminal task manager (`add`, `list`, `get`, `done`, `edit`, `remove`) over the same service, with human output, `--json` output, id-prefix addressing, and exit codes that mirror the core's error contract.

**Proof app 3 — `app-three-notes`** is a notes CLI (`add`, `list`, `get`, `search`, `remove`) — a different domain with its own service and validation, built only on the core's infrastructure (store, config, logging, errors, CLI transport). The core did not change for it. That is the reuse claim tested where it matters: not a second transport for the same domain, but a second domain.

**Proof app 4 — `app-four-inventory`** is a stock CLI (`add`, `list`, `get`, `adjust`, `remove`) — a third domain, again with its own service and validation and no core changes. It carries a rule neither earlier domain needed: stock can never go negative, enforced inside the store's locked read-modify-write, so two processes selling the last unit at the same moment cannot both succeed.

**The demonstration that matters:** point both task apps at the same `STORE_FILE` and they share data live, in both directions — add a task in the terminal and it appears in the API; mark it done in the CLI and the API's filtered view changes; post through the API and the CLI lists it. The store's cache — keyed on the file's inode, change time, mtime and size — is what makes a second process's writes visible with no integration code and no database; it even catches a rewrite crafted to keep the same size and force the same mtime. Writers serialise on a lockfile the holder keeps open and proves by identity (inode + token) before a write commits; a write whose lock is taken over mid-hold aborts instead of clobbering the new owner, and release renames the holder's own file aside before removing it, so a successor's lock is never the file that gets deleted.

77 automated tests cover the core units and all four apps end-to-end, including cross-app integration tests that share data in both directions, store stress tests (60 interleaved appends from two instances, zero lost), a forced-mtime rewrite detection test, a save-input snapshot-before-lock regression test, lock ownership, no-stealing and successor-lock-release tests, oversell-refusal tests for the stock domain, and tests that the notes and stock apps never touch neighbouring data files.

**Evaluate it in one command:** `npm install && npm run demo` — it builds, boots the API, drives it with both CLIs against one shared file, runs the notes and stock domains on the same core, refuses an oversell live, and asserts every claim above. Or manually: `npm test`, then `npm run start:api` in one terminal and `npm run start:cli -- list` in a second. Node 20+.

## How Kiro was used

Skeleton Core was built spec-first in Kiro, and the artefacts are in the repo under `/.kiro`:

- **Steering** — product steering fixed the rules before any code: lean enough to read in one sitting, one job per module, Node standard library first, dependencies only when they remove real complexity. Tech steering set strict TypeScript, Node's built-in test runner, and fail-fast validated config. Structure steering fixed the layout and the rule that apps import the core only through its public index.
- **Specs** — the `skeleton-core` spec was written as requirements → design → tasks before the apps existed. The core was implemented and unit-tested against that spec first; both proof apps were then built against the finished core, which is why each app is only wiring.
- **Hooks** — three agent hooks ran during the build: a spec-check hook that flags drift between the spec and core code on save; a hook that re-runs the full typecheck + test suite whenever a core file changes (the core is shared, so a core change is not done until both apps pass); and a hook that, when the spec's task list is edited, has an agent run the full test suite and report the counts.
- The workflow caught a real bug: the first joint live run showed the store's cache hiding the other app's writes. The fix (mtime-keyed cache) was written into the spec's design and the store module with a regression test — the spec stayed the source of truth instead of the fix becoming an app-level workaround.
- `KIRO-EVIDENCE.md` in the repo traces the whole chain for audit: steering → spec → hook definitions → the defect history in `BUILD-LOG.md` → a requirement-to-test traceability table.

## Built with
TypeScript, Node.js (standard library only at runtime), Kiro (steering, specs, hooks)

## Links to provide on the form
- GitHub repo: https://github.com/yourmememachine/skeleton-core
- Demo video (YouTube, < 3 min): https://youtu.be/lyRymfYs8c0
- Working app: the GitHub repo — the quickstart in the README runs both apps in under a minute; there is no hosted server to keep up, the template *is* the product.

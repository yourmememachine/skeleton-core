# Requirements — skeleton-core

1. Core modules: config loader (env, validated), logger (JSON, level-filtered), error types, graceful shutdown helper.
2. HTTP transport: router on node:http, JSON in/out, health endpoint, error-to-status mapping.
3. CLI transport: arg parsing, subcommand dispatch, exit-code mapping — sharing the same core services as HTTP.
4. Proof apps: app-one-api exposes a small resource CRUD over the HTTP transport; app-two-cli manages the same resource model from the terminal.
5. Tests: unit tests for the core modules; integration and contract tests per app.
6. Concurrency: two processes sharing one store file must not lose writes or corrupt the file — writes serialise across processes, a crashed writer must not wedge the file, and callers can never mutate stored state through a returned reference.

**Amendment (2026-11-27, after the original build):** a third proof app was added beyond requirement 4 — `app-three-notes`, a notes CLI in a *different domain* from tasks, built only on the core's infrastructure to test whether the reuse survives a domain the spec never mentioned. The store was hardened in the same round (four-part cache stamp; a write whose lock is taken over mid-hold aborts). The design document was updated alongside; this amendment records the change rather than rewriting the original requirements.

**Amendment (2026-12-03, second hardening round):** a fourth proof app was added — `app-four-inventory`, a stock CLI in a *third* domain, again built only on the core's infrastructure with no core changes for the app itself; its never-negative stock rule is enforced inside the store's locked read-modify-write. The store's lock protocol was strengthened in the same round: the holder now keeps the lock file open and proves ownership by identity (inode + token) before a write commits, and release renames the holder's own file aside and re-verifies its inode before removing it, so a successor's lock can never be the file a release deletes. New tests cover the successor-lock release case and the no-graveyard release case; the suite stands at 77.

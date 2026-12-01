# Kiro evidence — how the spec-driven workflow produced this repo

This file exists so a reviewer can audit the Kiro workflow from the
artefacts themselves instead of taking the README's word for it. Every
claim below points at a file in this repo.

## 1. Steering → the rules the build followed

- `.kiro/steering/product.md` — lean, one job per module, stdlib-first.
- `.kiro/steering/tech.md` — strict TypeScript, Node's built-in test
  runner, fail-fast validated config.
- `.kiro/steering/structure.md` — the layout, and the rule that apps
  import the core only through its public index
  (`skeleton-core/src/index.ts`). Check any app's imports: they name
  the index, never a core internal — the one exception is type-only
  imports of the store in service constructors.

## 2. Spec → written before the apps

`.kiro/specs/skeleton-core/` holds `requirements.md` (six numbered
requirements), `design.md` (the module table the code was built
against), and `tasks.md` (the checklist, all items checked). The core
was implemented and unit-tested against this spec first; the proof
apps were wired against the finished core afterwards.

## 3. Hooks → what watched the build

`.kiro/hooks/` holds the three hook definitions, exactly as used:

- `spec-check-on-save.json` — a core source change triggers a drift
  check against the spec's requirements and design.
- `typecheck-and-test-on-core-change.json` — a core edit re-runs the
  typecheck and full suite, because a shared core is not done until
  every app on it passes.
- `test-on-task-complete.json` — checking off a spec task triggers a
  full-suite run with the counts reported before work moves on.

## 4. The defect chain the workflow caught

`BUILD-LOG.md` is the build's own history, written as it happened.
The chain a reviewer can follow:

1. First joint live run of both apps: the store's in-memory cache hid
   the other process's writes (BUILD-LOG, "Bug found by live
   verification"). Fix went into the core and the spec's design, with
   a regression test — not into an app as a workaround.
2. Later hardening rounds in the same log: snapshot semantics for
   returned arrays, the lockfile's ownership token, `mutate()` for
   atomic read-modify-write — each with the tests that pin it.
3. The store's stamp has since been strengthened again (inode +
   change time joined mtime + size, so a rewrite that forces mtime
   back is still detected; a write whose lock is taken over mid-hold
   now aborts instead of committing). The spec's design table was
   updated in the same change — the spec is still the source of truth.

## 5. Requirement → test traceability

| Spec requirement | Covered by |
|---|---|
| 1. Core modules (config, logger, errors, shutdown) | `skeleton-core/test/config.test.ts`, `logger.test.ts`, `errors.test.ts`, `shutdown.test.ts` |
| 2. HTTP transport | `skeleton-core/test/http.test.ts`, `app-one-api/test/api.integration.test.ts` |
| 3. CLI transport | `skeleton-core/test/cli.test.ts`, `app-two-cli/test/cli.integration.test.ts` |
| 4. Proof apps on one resource model | both integration suites above, incl. the cross-app tests that share one file in both directions |
| 5. Unit + integration + contract tests | the full suite: `npm test` — 70 tests |
| 6. Concurrency: no lost writes, no corruption, no wedged file, no mutation through returned references | `skeleton-core/test/store.test.ts` — lock serialisation, lock never stolen (old-lock and live-lock refusal tests), mid-hold takeover abort, forced-mtime rewrite detection, two concurrent-append stress tests, snapshot tests (including snapshot-before-lock-wait) |

Beyond the spec: `app-three-notes/` is a second domain (notes) built
on the same core after the spec was complete, with its own
integration suite — including a test that the notes app never touches
a neighbouring tasks file. It exists to test requirement-free reuse:
the infrastructure claim, exercised by a domain the spec never
mentioned.

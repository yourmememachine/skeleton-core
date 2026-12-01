# Execution evidence — clean-clone run

Recorded 2026-11-27 from a fresh clone of this repository's public
remote, at commit `5451e6570d912eed299a92c90f5247de9f11d308`, on a
machine whose checkout had never run the project. No local state
from the development checkout was used: the clone installed its own
dependencies and ran everything itself.

This file is committed immediately after the run it records. The
only change between the recorded commit and the commit that adds
this file is this file itself — no code, test, or configuration
changed after the run.

## Commands and results

```
$ git clone https://github.com/yourmememachine/skeleton-core.git
$ git rev-parse HEAD
5451e6570d912eed299a92c90f5247de9f11d308

$ npm install --no-audit --no-fund
added 3 packages

$ npm test
ℹ tests 69
ℹ suites 0
ℹ pass 69
ℹ fail 0
ℹ cancelled 0
(exit code 0)

$ npm run demo
...
== Invalid input is a clean 400, not a crash
PASS: empty title rejected with HTTP 400

DEMO PASS: two transports, one core, one shared file, a second domain, clean errors.
(exit code 0)
```

The test count includes the store's concurrency suite (lock
serialisation, stale-lock recovery, mid-hold takeover abort,
forced-mtime rewrite detection, 20- and 60-append two-instance stress
tests) and the notes app's integration suite, including the
tasks-file isolation test. The demo asserts the cross-app sharing,
the notes domain, and the 400-on-invalid-input behaviour end-to-end
against a live API server it boots itself.

## Second clean-clone run — 2026-11-30

Recorded 2026-11-30 from a fresh clone of the public remote at
commit `00cfaa949ea7ef6b84f0f2a57b55a33002a287a3` (the store
contract hardening), under the same conditions as the first run:
the clone installed its own dependencies and ran everything
itself. This section is committed immediately after the run; the
only change between the recorded commit and the commit adding
this section is this file.

```
$ git clone git@github.com:yourmememachine/skeleton-core.git
$ git rev-parse HEAD
00cfaa949ea7ef6b84f0f2a57b55a33002a287a3

$ npm install --no-audit --no-fund
added 3 packages

$ npm test
ℹ tests 70
ℹ pass 70
ℹ fail 0
(exit code 0)

$ npm run demo
DEMO PASS: two transports, one core, one shared file, a second domain, clean errors.
(exit code 0)
```

The concurrency suite now demonstrates the hardened contract:
save() snapshots its input before the lock wait, a lock of any age
is never stolen (waiters fail with recovery instructions), the
mid-hold takeover abort, forced-mtime rewrite detection, and the
20- and 60-append two-instance stress tests.

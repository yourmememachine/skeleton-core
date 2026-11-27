# Execution evidence — clean-clone run

Recorded 2026-11-27 from a fresh clone of this repository's public
remote, at commit `2885046183428fcd15044ea8dbeda9fae25c5cd3`, on a
machine that had never checked the project out. No local state from
the development checkout was used: the clone installed its own
dependencies and ran everything itself.

## Commands and results

```
$ git clone https://github.com/yourmememachine/skeleton-core.git
$ git rev-parse HEAD
2885046183428fcd15044ea8dbeda9fae25c5cd3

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

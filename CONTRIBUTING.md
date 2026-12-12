# Contributing to eBatt

eBatt sizes industrial battery systems that people then build. A wrong
number here becomes a wrong installation, so this project is more careful
than most about changes to calculation code.

## Before you start

- **Open an issue first** for anything beyond an obvious fix. A pull
  request that arrives without a shared understanding of the problem is
  usually a wasted afternoon for both of us.
- **Sign the CLA.** See [CLA.md](CLA.md). It is a licence, not an
  assignment; you keep your copyright. The assistant will prompt you on
  your first pull request.
- **Read the relevant ADR.** `adr/` records the engineering adjudications
  this codebase has already made, with the clause each one turns on. If
  your change contradicts one, say so in the issue and argue it there —
  that is a legitimate thing to do, and the argument belongs in the open.

## The calculation engine is frozen to outside changes

`src/lib/calculations/server/` implements IEEE 485, EN 50272-2 and
IEC 62485-2. Pull requests that change its numeric behaviour will not be
merged from outside the project, no matter how well argued, until the
change has gone through an ADR. This is not gatekeeping for its own sake:
every figure the application produces is meant to be traceable to a
clause, and a change that is right in isolation can still break that
chain. Open an issue proposing the ADR instead.

Presentation, labelling, documentation, tests, accessibility,
performance, tooling and new non-calculation features are all open.

## Standards

- Every change arrives with tests. `npm test` must pass.
- `npx tsc --noEmit` must pass. No `any` added to get there.
- No new dependency without a note in the pull request saying what it
  replaces and why a dependency is better than the alternative.
- Conventional commits: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`,
  `chore:`, `perf:`, `ci:`.
- **Do not weaken a test to make a change pass.** If a test blocks you,
  either the change is wrong or the test is — say which in the pull
  request, and show the reasoning.

## What happens to your pull request

Required checks must be green: the type check, lint and the unit tests.
A runtime-acceptance leg is not a required check on this public
repository; where a probe exists, run it locally with
`npm run verify -- <slug>`. A maintainer reviews the change against the
issue it came from. Expect questions about sources on anything touching
engineering claims.

## Reporting a vulnerability

Not here. See [SECURITY.md](SECURITY.md).

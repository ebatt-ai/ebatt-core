# ADR-030: No Suspense boundary wraps `children` in the root layout; gated segments with `loading.tsx` gate in their `layout.tsx`

- **Status:** Accepted
- **Date:** 2026-09-29
- **Spec:** EBATT-534 — Library opens never hang; unknown project ids return 404
- **Deciders:** EBATT-534 planner (Sprint 2 §12, Sprint 4 §14), recorded by the Docs agent

## Context

EBATT-202 put a `<Suspense>` around `children` in the root layout tree. With that boundary present
the HTML shell streams with a 200 before the page runs, so a page's `notFound()` / `redirect()`
cannot change the status code. `/projects/<unknown id>` returned 200 with a not-found body instead
of 404 (#1138). Sprint 4 then added `loading.tsx` to `/projects/[id]` so a slow open shows
feedback at once (#963). A `loading.tsx` is itself a Suspense boundary, so a gate that stays in
`page.tsx` has the same streaming problem.

## Decision

1. No Suspense boundary may wrap `children` in the root layout tree. A component that calls
   `useSearchParams()` gets its own local boundary (shipped Sprint 2).
2. Once a route segment has a `loading.tsx`, its sign-in and ownership gate lives in that segment's
   `layout.tsx`. The layout and page share one `cache()`-wrapped loader
   (`src/app/projects/[id]/load-owned-project.ts`) so the owner-scoped read runs once per request
   (Sprint 3, spec §2.6 / D-3; Sprint 4 added `loading.tsx` and `error.tsx`).

## Consequences

- **Positive:** unknown ids return a real 404, and signed-out opens return a real 307 to
  `/auth/login?returnTo=…` (verified on prod after the Sprint 4 deploy). The loading UI can be
  added without weakening the gate.
- **Negative:** any new `useSearchParams()` consumer rendered from the root tree must bring its own
  boundary, or the build fails its static-render check. Gates in layouts are easy to miss when
  reading only `page.tsx`.
- **Open:** the "a response that never completes still resolves visibly" scenario (J6b) was not
  exercised because of a harness precondition (#1141); #963 stays open until it is.

## Alternatives Considered

- **Gate in middleware (D-1).** Rejected: middleware would need a D1 ownership read on every
  request, and it duplicates the owner-scoped query the page already runs.
- **Keep the root Suspense and accept 200 bodies.** Rejected: wrong status codes for crawlers and
  clients were the reported bug (#1138).
- **Keep the gate in `page.tsx` next to `loading.tsx`.** Rejected: the loading boundary streams
  the shell first, so the gate's 404/307 would be lost again.

## References

- Spec: `docs/agent-comms/EBATT-534/SPEC.md`
- Plans: `docs/plans/EBATT-534-sprint3-implementation-plan.md`, `docs/plans/EBATT-534-sprint4-implementation-plan.md`
- PRs: #1145 (Sprint 2), #1148 (Sprint 3), #1150 (Sprint 4)

# ADR-013: Use @floating-ui/react for MethodPopover

**Status:** Accepted
**Date:** 2026-05-24
**Spec:** EBATT-COSMIC-005 — AI Assistant + 6 Bespoke Tool Cards (Cosmic UI)
**OQ resolved by:** Owner (Vanya Smythe), via Claude autonomous dispatch session attempt-04 planner halt resolution; recorded in SPEC.md §1 change log v0.2.1
**Plan reference:** `docs/plans/EBATT-COSMIC-005-Sprint2-2d-implementation-plan.md`

## Context

Sprint 2 of EBATT-COSMIC-005 introduces `MethodPopover.tsx` — a new shared primitive in `src/components/ui/` that renders a positioned, focus-trapped popover for method explanations on IEEE 485 calculation cards and other bespoke cards. The same primitive is inherited by EBATT-COSMIC-006 calculator forms.

The spec (§11 OQ #2, promoted to §10.0 Pre-dispatch acceptance per PAL-MCP BLOCKER-3) required an explicit owner decision before Sprint 2 could dispatch:

- **Option A — Hand-rolled (~50 LOC):** Custom positioning hook + focus-trap implementation. No new dependency. Risk: re-implementing focus-trap logic that has subtle keyboard / accessibility edge cases.
- **Option B — `@floating-ui/react`:** Battle-tested popover positioning, focus-trap via `FloatingFocusManager`, ARIA wiring. Marginal bundle cost ~6 KB gz.

`@floating-ui/react` was already a **transitive** dependency via `@react-three/drei` in the production bundle. Making it direct and explicit does not add a net-new package to the lockfile; it simply pins the version range and makes the dependency visible.

## Decision

Use `@floating-ui/react` — `useFloating()` + `FloatingFocusManager` — for `MethodPopover.tsx`.

`MethodPopover` uses `useFloating()` for anchored positioning and `FloatingFocusManager` for focus-trap + keyboard dismissal (Escape closes, outside-click closes, focus returns to trigger). The implementation is ~90 LOC, versus an estimated 50 LOC hand-rolled equivalent that would have omitted `FloatingFocusManager`'s screen-reader and keyboard-navigation coverage.

## Consequences

- **Positive:** Focus-trap and ARIA patterns are inherited from a well-maintained library rather than hand-rolled. `MethodPopover` meets NFR-a11y-1 (WCAG AA) on day one. EBATT-COSMIC-006 inherits the same primitive without re-evaluating the decision.
- **Positive:** Consolidates a transitive dep into an explicit one — improves lockfile auditability.
- **Negative:** ~6 KB gz marginal bundle cost on `/ai-assistant`, the highest-traffic surface. Accepted per NFR-perf-1 (≤ +3% bundle delta vs EBATT-COSMIC-004 baseline).
- **Neutral:** `@react-three/drei` remains the indirect consumer; if `@react-three/drei` ever drops `floating-ui` as a transitive dep, our direct pin keeps `MethodPopover` working.

## Alternatives Considered

- **Hand-rolled (~50 LOC).** Rejected because it would require re-implementing focus-trap logic and keyboard-navigation contracts that `FloatingFocusManager` already covers, at non-trivial a11y risk with no bundle savings worth the maintenance debt.

## References

- Spec: `docs/agent-comms/EBATT-COSMIC-005/SPEC.md` §10.0 (OQ-2 resolution), §1 change log v0.2.1
- Plan: `docs/plans/EBATT-COSMIC-005-Sprint2-2d-implementation-plan.md`
- Related ADRs: ADR-012 (Cosmic UI Design System — functional surface sacred)
- Implementation: `src/components/ui/MethodPopover.tsx` (commit `77772476`)

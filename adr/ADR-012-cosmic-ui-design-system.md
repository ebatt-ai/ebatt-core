# ADR-012 — Cosmic UI Design System

**Status:** Proposed
**Date:** 2026-05-22
**Decision-makers:** Vanya (owner), Claude Design (designer)
**Companion documents:**
- [PRD — Cosmic UI](../docs/prds/EBATT-COSMIC-UI-PRD-2026-05-22.md)
- [Implementation plan](../docs/plans/COSMIC-UI-implementation-plan-2026-05-22.md)
- [Design audit](../docs/cosmic-ui/DESIGN.md)

---

## Context

The eBatt.ai web app shipped 25+ deployed surfaces across Phases A, C, 1–8 between Feb 2026 and May 2026. The surfaces work; the visual system tying them together does not. A read-only design audit on commit `9bcff16` found:

1. **Eight different per-link colours** in the top nav (`src/components/layout/Header.tsx` lines 71–123).
2. **Two coexisting design systems** — dark navy/blue (most pages) and white-on-cyan-600 (`/projects` page from EBATT-212).
3. **Stock Tailwind palette** (`slate-*` + `blue-*`) borrowed from `ethospower.ai` (verbatim comment in `globals.css`: "ethospower.ai inspired dark theme").
4. **Numbers not first-class** — no monospace numeric font, no tabular figures.
5. **Borderless hierarchy** — `bg-slate-800 border border-slate-600 rounded-xl` cards everywhere, with no visual difference between primary and secondary surfaces.

The product audience (power-systems engineers + procurement buyers) reads the current UI as "generic SaaS landing", not as "instrument-grade engineering software". The audit and a two-session design exploration in Claude Design produced a coherent new visual direction — **Cosmic UI** — that preserves the brand-defining `landing-bg.png` globe and animated p5 motes, collapses the rainbow nav to a single atmospheric-rim cyan, unifies all surfaces onto one dark cosmic system, and introduces a proper component-primitive library.

This ADR captures the architectural decisions of the new system. The PRD captures the *what* and *why* at product level. The implementation plan captures the *how* at sprint level.

---

## Decision

We adopt **Cosmic UI** as the canonical visual system across all public-facing surfaces, with the following architectural commitments:

### 1. Token-and-primitive layer, not page-by-page restyling

A new `src/components/ui/` folder houses the canonical primitives (Button, Input, NumberInput, Select, Textarea, Plate, Pill, Kicker, Num, StageMeter, Modal, Toast, HorizonLine). Every restyled surface consumes primitives from this folder. **No surface restyles by adding inline classes — that anti-pattern is what produced the current mess.**

A new design-token layer in `src/app/globals.css` and `tailwind.config.ts` defines semantic CSS variables (`--rim`, `--ink-bright`, `--surface`, etc.) consumed by primitives via Tailwind classes referring to those variables.

### 2. Feature-flag-gated additive migration

A new `src/lib/flags/ui-flag.ts` exports `readUiFlag()` returning `"cosmic" | "legacy"`. The flag is set via a `ui` cookie. `src/app/layout.tsx` reads the flag server-side and stamps `data-ui={flag}` on `<body>`. The CSS at `:root[data-ui="cosmic"]` and `:root[data-ui="legacy"]` selects the appropriate variable set.

During migration:
- Every restyled surface keeps its legacy counterpart in the tree.
- Page-level components branch on the flag: `ui === "cosmic" ? <CosmicX /> : <LegacyX />`.
- Production traffic continues to render legacy until the final cutover PR flips the default.
- Per-user rollback via cookie flip remains available for a 14-day grace period after cutover.

### 3. The p5 EnergyEffects sketch is sacred

The `src/components/landing/EnergyEffects.tsx` + `energy-effects-sketch.ts` (414 LOC) p5 sketch is brand-defining. Cosmic UI **preserves it byte-equivalent**. The new system samples its accent colour (`#5DD8FF`) from the actual rim glow in `landing-bg.png` so the rest of the UI shares visual DNA with the sketch.

Any future spec that touches the landing must demonstrate the sketch still runs (canvas pixel-data assertion at t=2s post-load).

### 4. The functional surface is sacred

No new features. No API changes. No D1 migrations. No D1 schema changes. No changes to streaming semantics, draft persistence, project-context binding, the 40-tool dispatch in `ToolResultCard.tsx`, signup-gate behaviour, rate limiting, or auth.

Every restyled surface must pass the existing Vitest + Playwright + axe-core test suite without modification.

### 5. PDF and email templates are out of scope

`@react-pdf/renderer` templates and Resend email HTML are explicitly excluded. Engineers prefer the existing letterhead style. A future spec may restyle them; this program does not.

### 6. Strict serial sprint ordering

EBATT-COSMIC-001 through EBATT-COSMIC-007 land in strict numeric order. Each spec depends on prior primitives. No parallelism — the merge-conflict cost on `src/components/ui/index.ts` would exceed time savings.

### 7. Cutover is one line

The final PR flips `DEFAULT_FLAG` in `ui-flag.ts` from `"legacy"` to `"cosmic"`. Trivial revert.

### 8. Two-week grace, then legacy deletion

The legacy code path remains in the tree for 14 days after cutover. Users with `ui=legacy` cookies continue to render the old UI during this window. After grace, one cleanup PR deletes:
- `[data-ui="legacy"]` CSS block in `globals.css`
- All `LegacyX` component variants
- The `.btn-primary` / `.btn-secondary` / `.card` / `.text-gradient` component classes
- `readUiFlagClient()` (if no consumers remain)

---

## Considered Alternatives

### A. Full rewrite without a feature flag

**Rejected.** Migration scope (~25 surfaces, ~30 KLoc affected) is too large to ship in a single PR. Risk of regression is unbounded. Rollback would require `git revert` of the merge commit + redeploy, taking several minutes during an outage.

### B. Per-surface restyling without a primitive library

**Rejected.** This is what produced the current mess — eight rainbow nav colours and three modal shells exist because every page rolled its own. Without a canonical `src/components/ui/`, the new system would devolve into another set of inline-styled ad-hoc surfaces within 3–6 months of cutover.

### C. Light theme alongside dark

**Rejected for v1.** The audit identified the white-on-cyan-600 Project Library as a *problem*, not an opportunity for a second theme. A light variant would double the visual surface area without solving a stated user need. Future spec slot reserved if owner desires.

### D. Storybook (the npm package) for the primitive library

**Rejected.** Adds a new build chain, ~30 MB of dev dependencies, and a separate deployment for the storybook site. The repo already has a `useAdminAuth` gate that admin-locks routes; `src/app/dev/ui/page.tsx` is a one-file equivalent with zero new infrastructure.

### E. Tailwind v4 upgrade as part of the migration

**Rejected.** Tailwind v4 is a non-trivial breaking change. Bundling it with the visual migration would inflate scope and risk. Cosmic UI runs on v3.4 as deployed. v4 is its own spec when ready.

### F. CSS-in-JS (styled-components, vanilla-extract, etc.)

**Rejected.** Repo is committed to Tailwind. Mixing paradigms would require every developer to learn a second styling system. Tailwind + CSS variables covers the entire token system without runtime cost.

### G. Atomic deployment (one big PR, all surfaces)

**Rejected.** Mass merge would make per-surface rollback impossible. Forces the team to debug a wholesale visual regression rather than a single sprint's worth of change.

---

## Consequences

### Positive

1. **Single canonical primitive library.** New developers find `<Button>` in `src/components/ui/Button.tsx` and import it. No grepping for the "real" button.
2. **Visual cohesion.** One cyan accent. Three type families. One dark surface. The landing-to-app boundary disappears.
3. **Numbers are first-class.** Every numeric column uses `font-mono tabular-nums`. Reading a duty cycle is now possible.
4. **Rollback is a cookie flip.** Users can A/B compare; ops can revert per-user; the team can revert all-users via one env-var change.
5. **The brand carries through.** The bg image + p5 sketch stay; the rest of the UI samples its colour from them.
6. **Future feature work is cheaper.** Phase D, Phase 8, and any new spec adopts primitives from day one. No more ad-hoc surfaces.

### Negative

1. **Token aliasing in `globals.css` is subtle.** Under `data-ui="cosmic"`, legacy var names alias to cosmic values. If those aliases drift, every page changes silently. Mitigation: Playwright baseline before merge, non-zero delta on untouched routes fails the gate. This is a **HIGH-severity risk** acknowledged in implementation plan §6.
2. **The migration takes ~4–6 calendar weeks at one builder.** During this window, half the app is legacy and half is cosmic for any developer with `ui=cosmic` set. Builders not using the cookie see no change. Reviewers must explicitly test both paths.
3. **Adds two fonts to the payload.** Newsreader + JetBrains Mono add ~70 KB across weights. Self-hosted via `next/font`; cached aggressively. No render-blocking. Acceptable given the credibility value.
4. **Cards no longer have rounded corners.** A subjective taste preference reversal vs the current `rounded-xl` everywhere. If owner pushes back, the spec-writer can add `radius-sm` (2px) globally without architectural impact.
5. **The 95 KB `IEEE485SizingCalculator.tsx` is a refactor risk.** Wrapping it in `<CalculatorShell>` is non-trivial. If the form-state can't be wrapped non-invasively, the calculator may need its own pre-refactor sprint. Mitigation: spec-writer to write EBATT-COSMIC-006 with a fallback path (calculator stays legacy until a follow-on spec).

### Neutral

1. **Tailwind class strings shrink per surface but the primitive library grows.** Net LoC roughly neutral.
2. **Dev experience changes.** Developers learn one new pattern (consume primitives from `src/components/ui/`). Onboarding cost: <30 minutes given the `/dev/ui` storybook.
3. **`prefers-reduced-motion` is now honoured on the landing.** Wasn't before. Edge users (vestibular sensitivity) benefit.

---

## Compliance

This ADR conforms to:

- **ADR-006** (RFC 7807 error handling) — no changes to error model. New `<Toast>` primitive carries existing error semantics.
- **ADR-009** (TypeScript interface patterns) — all primitive props are exhaustive TypeScript unions.
- **ADR-010** (config centralisation) — token system centralised in `globals.css` + `tailwind.config.ts`. No per-component hex literals.
- **Schema-first rule** (CLAUDE.md §1) — no `generated/types.ts` impact. Visual migration touches no D1 schema.
- **CF Workers runtime rule** (CLAUDE.md §6) — no use of Node-only APIs. `next/font` self-hosts via Next, compatible with opennextjs-cloudflare 1.14.4.

---

## Rollback / Revert Strategy

Four layers, ranked by speed:

| # | Method | Scope | Latency | When to use |
|---|---|---|---|---|
| 1 | Set `ui=legacy` cookie | per-user | instant | Single user reports a bug; want to confirm cosmic is the cause. |
| 2 | Change default in `readUiFlag()` to `legacy` | all users | one deploy | Post-cutover, widespread issue; want to revert without code surgery. |
| 3 | `wrangler rollback` | all users | ~30 sec | Production breakage you can't debug in real time. |
| 4 | `git revert <merge-sha>` + `npm run deploy` | all users | one deploy | Clean, history-preserving rollback of a single sprint. |

Always keep at least two consecutive Worker versions deployable. `opennextjs-cloudflare` build artefacts are retained per release.

---

## Open Questions

Resolved by owner 2026-05-22 (see PRD §12.2):
- ✅ Preserve bg image + p5 sketch verbatim
- ✅ Preserve hero copy byte-equivalent
- ✅ Single cyan accent picked from the rim of the bg image
- ✅ PDF + email + Stripe + 3D canvas itself + admin pages are out of scope

Deferred to spec-author time (see PRD §12.2 items 4–13):
- Nav-item collapse mapping (default 10 → 6 in PRD §7.1)
- Two-week grace period duration (default 14 d)
- Trust strip standards (default IEEE 485-2020 / EN 50272-2 / IEC 62485-2 / NFPA 855)
- The six "bespoke" ToolResultCards to design (default list in PRD §5.7)

---

*Spec-writer SHALL update this ADR's status to "Accepted" upon merging EBATT-COSMIC-001 to `main`. Status transitions to "Superseded" if a future ADR replaces it.*

*ADR v1.0 · 2026-05-22*

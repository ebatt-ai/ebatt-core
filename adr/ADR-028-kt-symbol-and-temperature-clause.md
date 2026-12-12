# ADR-028: Reserve the symbol `Kt` for the capacity rating factor on screen; label `temperatureFactors.Kt` by its meaning and §6.3.2

- **Status:** Accepted
- **Date:** 2026-09-21
- **Spec:** EBATT-496 — Fix two mislabelled engineering quantities on the demo screens
- **Deciders:** Claude (Planner persona), on the owner's instruction 2026-09-21; corrected by the Reviewer (ADR number) and Docs (this file)

## Context

Two presentation-layer defects were raised from a live walkthrough of production `ebatt.ai` ahead of a customer demo on Friday 25 September 2026, where the reader is a senior DC power engineer.

The IEEE 485 results panels (`CosmicIEEE485SizingCalculator.tsx`, `LegacyIEEE485SizingCalculator.tsx`) and the compliance certificate (`IEEE485ComplianceCert.tsx`, two sites) all labelled `calcs.temperatureFactors.Kt` — the *temperature correction* factor — as `"Temperature Factor (Kt)"` or `"Capacity Rating Factor Kt (§6.4.3)"`. The duty-cycle worksheet on the *same screen* correctly uses the symbol `Kt` for a different quantity, the *capacity rating* factor (`result.worstCaseKt`, IEEE Std 485-2020 §6.4.3). Both values are visible simultaneously. An expert reader who knows §6.4.3 defines the capacity rating factor sees the same symbol attached to two different numbers on one page, and the compliance certificate cites a clause (§6.4.3) that does not govern the value it labels.

This reverses part of EBATT-424's labelling, which had already fixed a *different* defect on the same surfaces (the false "IEEE Std 485-2020 Annex A tables" provenance claim — see `ADR-016-capacity-rating-factor-kt.md` ruling (l)). EBATT-424 did not address which quantity the symbol `Kt` should be attached to on these two panels; it is silent on that question, and this ADR settles it.

**What this ADR is not.** `ADR-016-capacity-rating-factor-kt.md` is the ADR that adjudicates the *engine's* `Kt` — its provenance, its 480-minute normalisation basis, the nameplate mismatch, and per-chemistry scope (`src/lib/calculations/server/tables/kt-factors.ts` and related). None of that is touched, reopened, or contradicted here: this spec has an engine freeze (no file under `src/lib/calculations/server/` is in scope) and no calculated value changes. ADR-016 rules what `Kt` *is* and where its values come from; this ADR rules a narrower, purely presentational question — which of two on-screen quantities may display the symbol, on two specific panels and one certificate, given both are already computed correctly and already labelled with the right clause internally (`IEEE485_TEMPERATURE_CLAUSE = "§6.3.2"` already existed in `constants-public.ts` before this spec).

## Decision

On the IEEE 485 results panels and the compliance certificate, the symbol `Kt` is reserved for the capacity rating factor (§6.4.3), because that is where the duty-cycle worksheet on the same screen already uses it and a reader must not see the same symbol mean two things at once. `calcs.temperatureFactors.Kt` is relabelled by what it is — "Temperature correction factor" (panels) / "Temperature Correction Factor (§6.3.2)" (certificate) — with the symbol `Kt` and the §6.4.3 citation removed from both sites. The TypeScript field name `temperatureFactors.Kt` is **not** renamed; only the four rendered strings change. No calculated value, calculation path, or API contract changes.

## Consequences

- **Positive:** the symbol `Kt` now means one thing on each screen a customer sees at once — the capacity rating factor, per the worksheet and per §6.4.3. The compliance certificate no longer cites a clause it cannot support for the value it prints.
- **Positive:** zero blast radius on calculated output — verified by the spec's §8.A runtime probe (six legs, including exact-value assertions on `optimumBatteryCapacityAh`, `totalEnergyDemandWh`, `designEnergyDemandWh`) and by the existing IEEE 485 test suite, all green with the relabel applied.
- **Negative:** `temperatureFactors.Kt` remains a field named `Kt` internally for a quantity this ADR just ruled must never be *labelled* `Kt` on screen. That mismatch between the internal name and the ruled-correct external meaning is deliberate — spec §4 explicitly forbids renaming the field in this sprint, to keep the diff to four label strings — but it is a trap for the next engineer who reads the field name without reading this ADR or the inline comment left at `constants-public.ts:352-359` and `IEEE485ComplianceCert.tsx:67-70`.
- **Neutral / open:** whether `IEEE485ComplianceCert.tsx`'s two cert rows at `:91` and `:186` (`IEEE485_KT_BASIS_LABEL`, `Capacity Rating Factor Kt (§6.4.3)`) were originally *intended* to report the true capacity rating factor (`result.worstCaseKt`) rather than the temperature factor is explicitly not settled here — rebinding the value would change a rendered number, which spec §1.3 forbids absolutely for this sprint. Flagged by the Planner (unresolved issue F3) as a candidate for a future spec.
- **Neutral / open:** the deferred findings named in spec §9 — `charger_input_supply`'s redundancy against `charger_input_mcb_poles_count`, a full clause-citation audit of `IEEE485ComplianceCert.tsx` / `IEEE485PDFReport.tsx` beyond this spec's two sites, and the stale `AUD: 0.65` rate in `tables.ts` — remain open and are deliberately not folded into this ADR or this spec.

## Alternatives Considered

- **Rebind the cert's two rows to `result.worstCaseKt` instead of relabelling.** Rejected: that changes a rendered number on a compliance certificate the day before a scrutinised demo, which spec §1.3 forbids absolutely ("No rendered number may change. Every fix is a string."). Left open per the Neutral/open note above.
- **Rename the `temperatureFactors.Kt` field to something like `temperatureFactors.correctionFactor`.** Rejected for this sprint: spec §4/§10 explicitly bars touching `src/lib/dc-systems/types.ts` or any numeric formatting, and a field rename ripples through the shared type surface (`generated/types.ts`, `src/lib/calculations/shared/types.ts`) for a presentation-only, demo-deadline spec. The mismatch this leaves is recorded above as a named consequence, not silently accepted.
- **Leave the symbol `Kt` on both panels' temperature tile and the worksheet, disambiguated only by surrounding prose.** Rejected: the walkthrough that raised this defect showed the ambiguity is exactly what an expert reader catches; prose alone did not prevent the original confusion and would not survive a careful re-read.

## References

- Spec: `docs/agent-comms/EBATT-496/SPEC.md`
- Plan: `docs/plans/EBATT-496-implementation-plan.md`
- Related ADRs: `ADR-016-capacity-rating-factor-kt.md` (engine `Kt` provenance/normalisation/scope — unchanged by this spec), `ADR-020-kt-long-end-clamp-disclosure.md`
- Prior claim-surface work on the same files: EBATT-424 (`ieee485-claims-2026-08` programme) — fixed the false Annex A provenance attribution, silent on which quantity should carry the symbol `Kt`
- Constants touched: `src/lib/calculations/shared/constants-public.ts` (`IEEE485_KT_BASIS_LABEL`, `IEEE485_TEMPERATURE_CLAUSE`) — both under `shared/`, not `server/`; engine freeze held

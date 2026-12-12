# ADR-081: NiCd capacity rating factor from printed discharge rows under IEEE Std 1115-2025

- **Status:** Accepted (owner, 2026-12-11: accepted at the EBATT-946 sprint 4 gate, confirming the owner rulings of 2026-12-10; check vector RA-946e against the manufacturer IEEE 1115 printout)
- **Date:** 2026-12-10
- **Spec:** EBATT-946 — NiCd Kt from printed discharge rows under IEEE 1115-2025 (program `lfp-followups-2026-12`, item `NICD_KT`)
- **Amends:** [ADR-016](ADR-016-capacity-rating-factor-kt.md) ruling (j.ii)
- **Domain:** Calculations / NiCd sizing
- **Decision-makers:** Owner rulings 2026-12-10 (C.1 default, no float correction)

## Context

ADR-016 ruling (j.ii) puts NiCd outside IEEE Std 485 and assigns NiCd sizing to IEEE Std 1115. It
leaves the shipped generic NiCd `Kt` table's values unruled, because their origin is not recorded
in this repository (`src/lib/calculations/server/tables/kt-factors.ts`). That table gives
0.88 at 60 minutes, 0.995 at 300 minutes and 1.0 at 480 minutes, so a short duty cycle is sized
against a slow factor that no selected product's own data supports.

EBATT-932 loaded 160 EverExceed NiCd cells and 7,320 printed discharge rows (migration `0129`).
The calculate route already asks the catalogue for a selected product's printed `discharge_rates`
and tries to derive a curve from them. For NiCd the derivation refuses at Gate 1, because the
shipped derivation admits only the `vrla` and `vla` chemistries. A NiCd request with a selected
product therefore still gets the generic table, and nothing in the result says that the product's
own printed rows exist but were not used.

The IEEE Std 1115-2025 text is held by the owner's licence and is not in this checkout. This
record cites clauses by number only and quotes no standard text. The 2026-12-10 shepherd session
checked the clause numbers against the licensed copy: 6.5.2 defines the capacity rating factor,
and Annex C (informative) calculates the factors from published data — C.1 for the rated-capacity
normalisation and C.2 for the charging-basis caveat.

## Decision

1. A NiCd curve is derived from the selected product's own printed `discharge_rates` at ONE exact
   end-of-discharge voltage. There is no nearest-neighbour substitution: an end voltage with no
   printed group is refused, and the generic table governs (ADR-016 (g)).
2. `classifyRateSeries` is the sole provenance authority. A series that is not measured is
   refused; the generic table governs instead.
3. Normalisation follows IEEE Std 1115-2025 Annex C, C.1. At each printed duration `t` (minutes)
   and end-of-discharge voltage `V`, the fraction is `current(t, V) × t / 60 ÷ ratedAh`, where
   `ratedAh` is the product's printed 5-hour (C5) rated capacity: the `nominal_capacity_ah`
   figure recorded by EBATT-932, which `NICD-README.md` states is the printed C5 figure. This is
   the owner's ruling of 2026-12-10 ("C.1 default on both"). The rejected alternative normalises
   each end-voltage group to that group's own 300-minute row; it is rejected because it forces
   the 5-hour fraction to 1 at every end voltage and so hides the derating at end voltages above
   1.00 V. The C5 rating basis is 300 minutes (EN 50272-2:2001 cl. 8.2;
   `src/lib/calculations/shared/types.ts`).
4. No extrapolation. Resolution stays inside `resolveDatasheetKt`'s clamped-and-disclosed regimes
   (ADR-019 (d), ADR-020 (m).2), and the engine consults the curve only on a measured series.
5. `capNotLift` applies on top of the derivation. The printed factor governs only where it is at
   or below the generic NiCd table's factor, so the curve can lower a NiCd answer and never raise
   it.
6. No float-charging correction factor is applied (IEEE Std 1115-2025 Annex C, C.2). Nothing in
   the repository records whether the EverExceed tables rest on constant-current or
   constant-potential charging, and the owner's statement that its own printout includes
   constant-potential effects covers only that printout. The result must say so, verbatim:

   `No float-charging correction factor applied (IEEE 1115-2025 Annex C, C.2): the datasheet does not state its charging basis.`

   A later item may add a factor only if the manufacturer supplies one; NICD_TEMP owns any further
   6.4 work.
7. No IEEE 485 attribution. `sizingProvenance` stays `out-of-scope-chemistry`, the notes cite IEEE
   Std 1115-2025 by clause number, and a NiCd result claims no IEEE 485 conformance.
8. The owner's check vector is a held-gate input: 90 cells, 20 °C, design margin and ageing 1.00,
   162.74 Ah uncorrected, `Kt` stated to include constant-potential effects, 0.5 % tolerance. If
   the vector disagrees, this ADR is amended; the test tolerance is not loosened. The fixture is
   supplied by the owner and is never fabricated by the pipeline.
9. The paid-report and Calculation-Record generic label (`IEEE485PDFReport.tsx`,
   `IEEE485ComplianceCert.tsx`) belongs to NICD_SURF and is untouched here. A NiCd report may show
   the truthful result notes next to that stale block until NICD_SURF lands.

## Consequences

- A NiCd request with a selected product whose printed table has a measured series at the
  requested end voltage uses that product's own factors. It discloses IEEE Std 1115-2025 6.5.2 /
  Annex C and reports a 5-hour (C5) rating basis when every governing period is on the curve.
- A request without a selected product, with an unprinted end voltage, or with a non-measured
  series is unchanged: it gets the generic NiCd table, byte-identical to before this item.
- No NiCd answer can become more optimistic: the curve is capped at the generic factor and the
  provenance cannot become `datasheet-measured`.
- Nothing changes until the Sprint 3 route edit reaches the curve; Sprints 1 and 2 leave every
  NiCd and lead-acid answer byte-identical, pinned by the frozen corpus.
- The owner-held deploy gate (OD-55 c) stays held until this record is accepted, the check-vector
  fixture is present and the probe legs pass.

## References

- [ADR-016](ADR-016-capacity-rating-factor-kt.md) ruling (j.ii) — NiCd is out of IEEE Std 485 scope
- [ADR-019](ADR-019-owner-adjudication-eodv-equalize-voltage-window.md) — end-of-discharge voltage adjudication
- [ADR-020](ADR-020-kt-long-end-clamp-disclosure.md) — long-end clamp and disclosure
- [ADR-077](ADR-077-lfp-standby-sizing.md) — the shape precedent for a chemistry-specific method
- EBATT-932 — the EverExceed NiCd catalogue and printed discharge rows (migration `0129`)
- EBATT-942 — the LFP-2 method freeze behind the frozen lithium corpus (FX-5)

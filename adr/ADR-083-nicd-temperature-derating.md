# ADR-083: NiCd temperature derating by plate type and discharge time under IEEE Std 1115-2025

- **Status:** Proposed
- **Date:** 2026-12-12
- **Spec:** EBATT-964 — NiCd temperature derating, ageing and rating basis
- **Amends:** [ADR-081](ADR-081-nicd-ieee1115-sizing.md) decision 6 (hand-off of further 6.4 work to this item)
- **Relates to:** [ADR-016](ADR-016-capacity-rating-factor-kt.md) ruling (j.ii)
- **Domain:** Calculations / NiCd sizing
- **Decision-makers:** Owner (provisional use of the Saft curves approved 2026-12-12; gates held under OD-55 c)

## Context

A NiCd answer is corrected for temperature with the lead-acid table today: one factor for the whole
duty cycle, clamped at 1.300 below 4.4 °C and 1.000 at and above 25 °C, on a 25 °C rating basis. The
NiCd catalogue is printed at 20 °C, and the shipped temperature factor does not vary with discharge
time.

IEEE Std 1115-2025 does not supply the missing factors. Clause 6.3.2 states that cold electrolyte
reduces capacity, that the standard temperature is 20 °C, that no credit is taken above it, and that
derating factors for the discharge time and temperature come from the battery manufacturer. The
standard holds **no temperature table** and no curve; the curves in its informative annex are
labelled hypothetical. It also holds **no state-of-charge table** (6.3.3.3 divides the design margin
by the state of charge only when the battery may start below full charge) and **no ageing default**
(6.3.3.4 defines the ageing factor as the reciprocal of the capacity expected at end of life but
gives no value). Clause 6.5.3 requires each period's term in a section sum to carry the derating
factor `Tt` for that term's own time `t`, so one factor for the whole duty cycle is not the section
method. Clause 6.4 says prolonged constant-potential charging lowers performance but supplies no
factor.

ADR-081 decision 6 handed any further 6.4 work to this item. This record makes that decision and
commits the data. It is Sprint 1 of five; the engine is not wired in this sprint.

## Decision

1. **The derating source is the manufacturer, as 6.3.2 requires.** The committed factors are one
   manufacturer's published performance factors: Saft, *Ni-Cd block battery technical manual*,
   August 2018 edition, section 6.4, figures 1(a) to 1(c). They were measured from the vector lines
   against the printed axes; the April 2003 and May 2011 editions print the same curves. No figure or
   text from the manual is copied into this repository; only the resulting factors are committed, and
   they are provisional for cells of other makers.

2. **`Tt = 1 ÷ published performance factor`.** The manufacturer's figure is the fraction of
   performance left (1.00 or less); `Tt` is a multiplier on required capacity (1.00 or more). The
   reciprocal is applied to each period's term inside the section sum per 6.5.3, so the governing
   section is the one with the largest derated sum `F_T`. The result keeps the shipped identity
   `uncorrectedCellSize × temperatureFactor × agingFactor × designMargin`, with
   `temperatureFactor = F_T ÷ F_0`, where `F_0` is the same section's sum without `Tt`.

3. **Rating basis and refusals.** A NiCd answer is on a 20 °C rating basis. At and above 20 °C the
   factor is exactly 1 and no credit is taken above it (6.3.2). A request below −20 °C is refused,
   because the manual calls for a special electrolyte there. `sintered` plate is refused below 20 °C:
   the manual covers pocket plate only. An `unknown` plate type uses the most cautious of the L, M and
   H factors at each time and the result says so.

4. **The committed table.** One manufacturer's published factors, rounded down to 0.01 so that
   rounding never makes a battery smaller. Interpolation is linear in temperature and linear in the
   logarithm of time. The factor is held at the 5-hour value above 5 hours. Below a plate type's
   fastest published curve the lowest of the three plate types' factors at that time is used, and the
   result warns; no published curve covers that case. At one temperature a faster curve never exceeds
   a slower one of the same plate type. The intra-table consistency rules, not the measured numbers,
   are what this repository can re-verify.

5. **Plate type.** EBL Range and GN Series map to L, GNZ Series to M, GNG Series to H, and GNC Series
   to `sintered`; anything else, or no product, is `unknown`. The EverExceed NiCd cells are being
   withdrawn from selection (owner, 2026-12-12; another programme performs it). The map stays only so
   a saved project that still names one by id is not sized on the wrong curve. A new NiCd sizing has
   no product, so `unknown` is the normal case, and no note, document or test presents those cells as
   available.

6. **Ageing, state of charge and float charging.** The ageing factor stays 1.20 unless one is
   entered. It is described as eBatt's own default, equal to replacement at about 83 percent of rated
   capacity, never as the standard's value. State of charge assumes a fully charged battery and adds
   no input. A table-governed result states that no float-charging correction is applied, because the
   generic table does not state its charging basis; a datasheet-governed result keeps ADR-081's C.2
   sentence.

7. **Frozen scope.** Lead-acid and lithium answers do not move, and the lead-acid and lithium frozen
   fixtures are untouched. Sprints 1 to 4 of this item are inert. Sprint 5 changes NiCd answers once,
   with the before/after evidence, and the gate is held for the owner (OD-55 c). No IEEE 485
   conformance is claimed for NiCd: the lead-acid table is never the NiCd derating source, and the
   IEEE 485 method is out of scope here.

## Consequences

- A cold NiCd answer changes in both directions. Where `Tt` exceeds the shipped factor (clamped at
  1.300), the battery grows: L type over 1 hour at −20 °C goes from 1.30 to 2.00. Where `Tt` is below
  it, the battery shrinks: L type over 5 hours at 0 °C goes from 1.30 to 1.11. The shipped identity is
  preserved.
- The committed data is one maker's and provisional for others; every result below 20 °C says so and
  tells the designer to confirm the factors before ordering.
- The table is pinned by unit tests and regenerated documentation; changing a factor is a reviewed
  change, not an edit.
- `src/lib/calculations/server/` is a frozen path, so the deploy gate for this item is owner-held.
  That is a deployment fact, not a defect of the sprints.

## Alternatives considered

- **Keep the lead-acid IEEE 485 table for NiCd.** Rejected: it is not the NiCd method, and the
  standard temperature is wrong for a 20 °C-rated NiCd product. The factor also does not vary with
  discharge time, and NiCd is not sized by an IEEE 485 method or clause attribution here.
- **Use the hypothetical curves in the standard's informative annex.** Rejected: the standard labels
  them hypothetical and says they must not be used.
- **Apply one factor for the whole duty cycle.** Rejected: 6.5.3 requires the factor inside each
  period's term.
- **Read factors by eye from the printed figures.** Rejected: the curves are vector lines and were
  measured against the printed axes, so the committed values are reproducible rather than estimated.

## Status note

Proposed. It becomes Accepted at the owner's Sprint 5 gate (OD-55 c), after the before/after table
for the changed NiCd answers.

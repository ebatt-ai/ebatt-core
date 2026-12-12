# ADR-017 — Temperature Correction, Voltage Window and Procurement Adjudication

**Status:** Accepted
**Date:** 2026-08-17
**Decision-makers:** Vanya (owner), EBATT-418 pipeline (planner / builder / reviewer)
**Companion documents:**

- [IEEE 485 source material — what each clause establishes](../docs/references/IEEE485-SOURCES.md)
- [EBATT-418 implementation plan (Sprint 1)](../docs/plans/EBATT-418-implementation-plan.md)

> Numbered 017 because 001–014 are taken (`ls adr/` at authoring time; note `adr/` already
> contains two ADR-012s, so check the directory rather than the last number you remember).
> The slug `ADR-017-*` was verified free immediately before this file was written.
> ADR-015 (section method), ADR-016 (capacity-rating/Kt) and ADR-018 (depth of discharge, out-of-range durations)
> are being authored concurrently by other dispatches and are not on disk here yet.

> **This ADR was authored incrementally across six sprints, and all six have landed.** Sprint 1
> added the front matter, context, source-retrieval note and ruling **(h) temperature
> correction**, plus the DC System Configurator (DCSC) temperature-table ruling. Sprint 2 added
> ruling **(i) cell count and the voltage window**. Sprint 3 added ruling **(c) the
> duration-banded capacity multiplier**. Sprint 4 added ruling **(d) the aging factor** and the
> **design-margin** ruling. Sprint 5 added **§3.11**, the misattributed clause census and
> do-not-touch rule. Sprint 6 — this commit — adds ruling **(e)** which capacity number a
> customer procures against, the **cross-ADR contracts** (DP-24, DP-43), **Consequences** and
> **References**, the `adr/ADR-INDEX.md` row and the **§8.A runtime probe**. See
> [Status of this ADR](#status-of-this-adr) for the per-sprint commits.

---

## Context

The IEEE 485 sizing engine and the DC System Configurator are two of our own products that
compute a battery capacity, and they disagree. Six matters were open against them when this
ADR was opened: **(c)** duration-banded capacity multipliers, **(d)** the aging factor and
design margin, **(e)** which of the two numbers a customer procures against, **(h)**
temperature correction, **(i)** cell count and the voltage window, and **§3.11**, the clause
numbers cited in the paid deliverables that the standard does not support.

The exposure is commercial, not academic. `useRequestQuote.ts:193-194` sends the IEEE 485
`requiredCellCapacity` into a vendor quote request; `:358` sends the DCSC
`optimumBatteryCapacityAh` into the same surface. A customer procures hardware against a
number these rulings govern.

This ADR **gates downstream items P09 (arithmetic) and P14 (voltage-window inputs)**. They
are blocked until the matter they implement is ruled here.

### Scope boundary — this ADR rules, it does not implement

**No sentence in this document instructs an edit to any file under `src/`.** Every code
reference below is a citation of what the code does today, recorded so that P09 and P14 have
an unambiguous target. Changing the engine is their work, not this ADR's, and not this
commit's: the sprint that wrote this section changed zero runtime bytes.

### Source retrieval — where the clause text comes from

IEEE Std 485-2020 is **licensed to a single named user**, is gitignored
(`docs/IEEE485_Standard/`), and must never be committed or quoted at length. No claim in this
ADR is taken from the standard directly. The citable artifact is in this repository:

```text
docs/references/IEEE485-SOURCES.md   — 112 lines, in the working tree
```

It was merged by PR #719 as `9a8da89f` ("docs(ieee485): record what IEEE Std 485-2020
establishes, clause by clause") and its content is byte-identical to the pinned commit
`12454e6e`. Read it directly; `git show 12454e6e:docs/references/IEEE485-SOURCES.md` is the
fallback if a checkout predates the merge.

Every clause claim below is therefore only as strong as that findings file. If it cannot be
retrieved, **stop** — do not reconstruct a clause number from memory. An invented clause
number wearing a citation format is this program's most expensive failure mode.

---

## Ruling (h) — Temperature correction

### (h.1) Below 25 °C the engine is DEFECTIVE

**Table 1 of §6.3.2 is normative** — "Cell size correction factors for temperature for
vented and VRLA cells", for nominal 1.215 s.g. cells rated at 25 °C
(`docs/references/IEEE485-SOURCES.md:60-68`).

| Temperature | Table 1 (normative) | Engine `1/(1 − 0.01·ΔT)` | Direction |
|---|---|---|---|
| 25 °C  | 1.000 | 1.000              | agree |
| 20 °C  | 1.056 | 1.0526315789473684 | engine low |
| 10 °C  | 1.190 | 1.1764705882352942 | **non-conservative** |
| 4.4 °C | 1.300 | 1.2594458438287153 | **non-conservative** |

`getTemperatureFactor` (`src/lib/calculations/server/engine-ieee485.ts:30-36`) returns
`1 / (1 - CORRECTION_COEFFICIENT * (REFERENCE_TEMP - temperature))` (`:33`), with
`REFERENCE_TEMP = 25` (`src/lib/calculations/server/tables/battery-specs.ts:67`) and
`CORRECTION_COEFFICIENT = 0.01` (`:68`), both in `TEMPERATURE_CONSTANTS` (`:66-71`).

That closed form does not reproduce Table 1, and **every deviation runs the same way**: the
engine returns less than the normative factor below 25 °C. The factor **multiplies** required
capacity — `requiredCellCapacity = uncorrectedCellSize * temperatureFactor * agingFactor *
margin` (`engine-ieee485.ts:264-265`) — so a low factor is an **undersize**, not a rounding
nuisance. At 10 °C the engine asks for **1.14 % less** capacity than the standard requires
(1.1765 against Table 1's 1.190 — equivalently, a **1.15 %** uplift is needed to reach it).

**RULING: DEFECT.** The engine must interpolate Table 1 between adjacent values and round to
two decimals, and the deliverables must state that the manufacturer should be consulted for
the specific battery (`IEEE485-SOURCES.md:65-66`).

**Known limit of this ruling:** the four rows above are the only Table 1 values recorded in
the findings file. The intermediate values are not. Interpolation is prescribed; the full
table is **not** stated here, and no row may be invented to fill it.

### (h.2) THE CORRECTION — the flat 1.0 above 25 °C is NOT a defect

§6.3.2 states that where temperature is above the rated temperature it is *"a conservative
practice to select a cell size to match the required capacity at the standard temperature and
to recognize the resulting increase in available capacity as part of the overall design
margin"* (`IEEE485-SOURCES.md:69-73`).

`getTemperatureFactor` returns exactly `1.0` for `temperature >= 25`: the guard at
`engine-ieee485.ts:32` is `if (temperature < REFERENCE_TEMP)`, and the unguarded path at
`:35` is `return 1.0;`. That is precisely the practice the clause endorses.

**RULING: CONFORMING.** Program plan revision 7, and the pre-standard EBATT-418 specification
draft that plan revision 11 superseded, characterised this asymmetry as a defect alongside the
cold-side error. **THAT CHARACTERISATION WAS WRONG** and is retracted by this ADR. The cold
side is a defect; the warm side is not. **Implementers must not "fix" the warm side.**

<!-- The superseded draft is not citable by path: docs/agent-comms/ is gitignored
     (.git/info/exclude:7), so no version of it exists in this repository. The retraction is
     recorded here precisely because this superseding document is the only durable record. -->

---

## The DCSC temperature table — ruled separately

`TEMPERATURE_CORRECTION_FACTORS` (`src/lib/calculations/server/dc-system/tables.ts:42-52`) is
a 9-row exact-match map. When this ruling was made it held `[20, 1.0]` at that row, where
Table 1 gives **1.056**. **Ruled wrong**, on the same normative anchor as (h.1). **EBATT-462
has since corrected it** — live `:48` holds `[20, 1.056]`.

**The direction above 25 °C, stated precisely — the shorthand "it derates above 25 °C"
inverts it.** In `computeDcSystemDemand` the temperature factor is a **numerator multiplier**
(`dc-system/engine.ts:88-91`: `optimumBatteryCapacityAh = (designEnergyDemandWh *
BATTERY_AGING_FACTOR * batteryTemperatureCorrectionFactor * capacityRatingFactor) / …`), so a
sub-1.0 value asks for **less** capacity — a capacity **credit**, not a derate. The map
shipped `0.97` at 30 °C and `0.95` at 35 °C; **EBATT-489 holds both at `1.0`** (`:50`, `:51`).

The IEEE 485 engine holds `1.0` there (h.2), and since EBATT-489 (owner ruling 2026-09-12) so
does the DCSC — **the two engines now AGREE above 25 °C.** They still **disagree below** 25 °C,
which is (h.1)'s cold-side defect. Ruling (e) is settled — see (e.4) and (e.5).

**Observation for P09, not a ruling here:** the DCSC map is an exact-match lookup with no
interpolation (`dc-system/tables.ts:165` — `TEMPERATURE_CORRECTION_FACTORS.get(degreesC)`),
which throws a typed `temperature_not_tabulated` error for any off-grid temperature. Whether
that behaviour should change is out of scope for ruling (h).

---

## Ruling (i) — Cell count and the voltage window

### (i.1) What §6.2.2 requires — three calculations

**§6.2.2, "Number of cells and minimum cell voltage"**, prescribes three things
(`docs/references/IEEE485-SOURCES.md:88-94`):

1. **Cell count.** `cells = maximum system voltage ÷ cell voltage required for EQUALIZING`
   (`IEEE485-SOURCES.md:90`). The divisor is the **equalizing** voltage, not a nominal one,
   and the dividend is the **maximum** system voltage, not the nominal one.
2. **Minimum cell voltage.** `minimum cell voltage = minimum battery voltage ÷ number of
   cells`, where minimum battery voltage = minimum system voltage **plus cable voltage drop**
   (`IEEE485-SOURCES.md:91-92`). The cable-drop term belongs to the clause and is not an
   embellishment: the battery must hold the load up *through* the cable.
3. **The reduction guard.** If a manufacturer's recommended minimum cell voltage **for the
   discharge time** would be breached, **reduce the cell count** (`IEEE485-SOURCES.md:93-94`).
   The qualifier "for the discharge time" is load-bearing — the recommended minimum is not one
   number per cell, it varies with the rate.

Rules 1 and 2 are calculations; rule 3 is a constraint that feeds back into rule 1's output.

### (i.2) What the engine computes — and the RULING

The series cell count is derived in two lines
(`src/lib/calculations/server/engine-ieee485.ts:267-268`):

```typescript
const cellVoltage = CELL_VOLTAGES[batteryType] || 2.0;
const cellsInSeries = Math.ceil(voltage / cellVoltage);
```

Against the three rules above:

- **Rule 1's divisor is absent.** `CELL_VOLTAGES`
  (`src/lib/calculations/server/tables/battery-specs.ts:59-64`) holds **nominal** per-cell
  voltages — `vrla 2.0`, `vla 2.0`, `nicad 1.2`, `lithium 3.2` — **not equalizing voltages**.
- **No equalizing or float voltage exists anywhere in the sizing engine.** A case-insensitive
  search for `equaliz|floatVoltage` across `src/lib/calculations/` returns exactly two hits,
  and both are the same *description string* — `"High-rate equalization charge"` at
  `src/lib/calculations/server/tables/gas-evolution.ts:69`, mirrored at
  `src/lib/calculations/shared/constants-public.ts:146`. That is a charge-mode **label**, not
  a per-cell voltage. The input rule 1 requires does not exist in this repository.
- **Rule 1's dividend is the wrong quantity.** `voltage` is the **nominal** system voltage;
  rule 1 names the **maximum** system voltage.
- **Rule 2 is not attempted.** No minimum battery voltage, no cable voltage drop and no
  minimum cell voltage are derived anywhere — a search across all of `src/` for
  `minOperatingVoltage|minSystemVoltage|voltageWindow|maxChargeVoltage` returns **zero hits**.
- **Rule 3 has nothing to check against.** With no derived minimum cell voltage and no
  manufacturer recommendation in the model, the reduction guard cannot fire.

> **RULING:** `engine-ieee485.ts:268` implements **NEITHER** §6.2.2 calculation. It divides a
> nominal system voltage by a nominal cell voltage and rounds up. That is not rule 1 — which
> requires the equalizing voltage and the maximum system voltage — and it is not rule 2 —
> which requires the minimum cell voltage. Rule 3's guard is absent entirely. The result is
> arithmetically well-defined and standards-wise unfounded.

The `nicad 1.2` and `lithium 3.2` entries additionally sit in a table this standard does not
cover; see the scope note at the foot of this document rather than re-arguing it here. The
chemistry question itself is ruling **(d)**, not settled in this sprint.

### (i.3) What the gap costs — a worked 48 V example

> 48 V VRLA gives `Math.ceil(48 / 2.0) = 24` cells. At an end-of-discharge voltage of
> 1.75 V/cell the string bottoms at **42.0 V**, against a −10 % floor of **43.2 V** — a breach
> of the load's operating window that nothing in the system reports today.

<!-- UNVERIFIED: neither constant exists in this repository for the IEEE 485 engine. grep for
"1.75" over src/lib/calculations/ returns nothing, and minOperatingVoltage|minSystemVoltage|
voltageWindow|maxChargeVoltage return zero hits across src/. Both the 1.75 V/cell EODV and the
±10 % window are engineering conventions supplied by the plan brief, not repository facts.
REQUIRES OWNER VERIFICATION. The arithmetic is correct given those inputs; the inputs are not
verified here. -->

**That marker is part of this ruling, not an editorial aside.** Both greps it cites were re-run
at this commit and both are still empty. The three figures are **exact**, not rounded
(`ceil(48 ÷ 2.0) = 24`; `24 × 1.75 = 42.0`; `48 × 0.9 = 43.2`). What is unverified is the two
**inputs**, and no downstream item may treat 1.75 V/cell or ±10 % as settled on this
document's authority.

### (i.4) The downstream consumer, and the handoff to P14

The gap is already visible in a paid deliverable. `src/lib/drawings/bom-rows.ts:180-181`
renders two bill-of-materials rows:

```typescript
{ cells: ['Float / equalize / EODV (per cell)',   cell(null)] },
{ cells: ['Float / equalize / EODV (per string)', cell(null)] },
```

The BOM has a slot for exactly the voltages §6.2.2 turns on, and **prints them empty** because
nothing upstream computes them. That is the concrete cost of this gap: a customer-facing
document with blank voltage fields. These rows **GATE P14**, which supplies them.

**Implementation order — rule 1 first.** Rules 2 and 3 both consume the cell count: rule 2
divides the minimum battery voltage *by the number of cells*, and rule 3 *reduces* that count.
Neither is computable until rule 1 has produced a count from the **equalizing** voltage. P14
must therefore introduce the equalizing-voltage input and re-base the cell count on it before
implementing either the minimum-cell-voltage derivation or the reduction guard. Deriving rule 2
against today's nominal-based count would divide by a number rule 1 has not yet corrected, and
would yield a minimum cell voltage wrong in a way no existing test would catch.

The inputs this needs — `endOfDischargeVoltage`, `minOperatingVoltage` and `maxChargeVoltage`
on `ieee485InputSchema` — are **P14's to add**. This ADR defines the rule and does not add the
fields; the scope boundary at `:44-49` governs.

**What this ruling does not supply.** The correct equalizing voltage per chemistry is not
stated here and does not exist in this repository. Sourcing it — from the manufacturer, per
§6.2.2's own framing — is part of P14's work, and no value may be inferred from the nominal
table cited above.

---

## Ruling (c) — The duration-banded capacity multiplier

The DC System Configurator multiplies its required capacity by a factor read from a four-row
step table keyed on discharge duration alone. This ruling settles three questions about it:
whether the standard authorises it, whether the comment describing it is wrong, and what its
step discontinuities cost.

**Scope.** This ruling covers the DCSC's `CAPACITY_RATING_BANDS` only. The IEEE 485 sizing
engine's own `Kt` table is a different artifact with a different provenance, and is the subject
of the concurrently authored ADR-016; nothing below rules on it.

### What §6.4.2 and §6.4.3 prescribe

IEEE 485 sizes by the **§6.4.2** duty-cycle method — `F_S = Σ(P=1..S) [A_P − A_(P−1)] / C_t`,
`F = max(S=1..N) F_S` (`docs/references/IEEE485-SOURCES.md:19-24`) — in which `C_t` is applied
**per period, inside a sum over the duty cycle**, not once to a finished energy total.

**§6.4.3** defines where `C_t` comes from (`IEEE485-SOURCES.md:39-47`, heading at `:39`):

- `R_t` is the amperes each **positive plate** supplies for *t* minutes at 25 °C **to a definite
  minimum cell voltage**; `C_t = R_t` (`:41-42`).
- `K_t` is the ratio of rated Ah capacity to the amperes the cell supplies for *t* minutes;
  `C_t = 1/K_t` (`:43-44`).
- **"The values are obtained from battery manufacturers for each positive plate design and
  various minimum cell voltages"** (`:46-47`).

Two properties of the prescribed factor decide this ruling: it is a function of **three**
arguments — duration, positive-plate design and minimum cell voltage — and it is **sourced, not
tabulated by the standard**, `:47` recording that *"there is no generic table in the standard."*

### The table as shipped

`src/lib/calculations/server/dc-system/tables.ts:28-33`:

```typescript
export const CAPACITY_RATING_BANDS = [
  { maxDurationMinutes: 60, factor: 1.3 },
  { maxDurationMinutes: 120, factor: 1.25 },
  { maxDurationMinutes: 180, factor: 1.2 },
  { maxDurationMinutes: 99_999, factor: 1.1 },
] as const;
```

Selection is `capacityRatingFactorFor` (`:98-107`): `CAPACITY_RATING_BANDS.find((b) =>
durationMinutes <= b.maxDurationMinutes)` (`:99`), with a miss — a duration above 99,999, or
`NaN`, which fails every `<=` — throwing a typed `duration_out_of_range` (`:100-105`).

The factor is consumed once per calculation. `computeDcSystemDemand` takes the driving duration
from the **first** load flagged `isContinuous` (`dc-system/engine.ts:38`), passes that one
duration to `capacityRatingFactorFor` (`:55`), and multiplies (`:56-59`):

```typescript
optimumBatteryCapacityAh =
  (designEnergyDemandWh * BATTERY_AGING_FACTOR * batteryTemperatureCorrectionFactor *
   capacityRatingFactor) / (input.nominalBatteryVoltage * depthOfDischarge);
```

> **Anchor correction.** Program plan revision 11 §9.1 cited the declaration at
> `tables.ts:29-34`. It is at **`:28-33`**; `:27` is the comment above it.

**Observation for P09, not a ruling here:** `engine.ts:38` takes the **first** continuous load
in array order, not the longest. Where a system declares several continuous loads of differing
durations, the band is selected by input ordering. Whether that selection rule is correct is
out of scope for ruling (c).

### (c.1) The bands have no basis in IEEE 485

The shipped table is a function of duration **alone**. It carries no positive-plate design and
no minimum cell voltage — the two arguments §6.4.3 requires alongside duration — and it is
applied **once to a finished energy total** (`engine.ts:56-59`) rather than per period inside
the §6.4.2 sum. Its provenance is stated in the code itself: the comment at `tables.ts:27`
attributes it to the inherited `models.py L250–259` reference tables. It is a port, not a
derivation.

Note also the **name collision**. The field is `capacityRatingFactor` (`engine.ts:55`) and
§6.4.3 is titled *"Capacity rating factor"*, but they are different quantities: the standard's
is manufacturer-sourced per plate design and per minimum cell voltage, this one is a four-step
function of minutes. A shared name is not a shared provenance — and it is exactly what invites
the conformance claim this ruling forbids.

> **RULING: NO STANDARD BASIS.** `CAPACITY_RATING_BANDS` is an inherited engineering table, not
> an IEEE 485 quantity. The DCSC and its deliverables **must not claim IEEE 485 conformance for
> this factor**, and must not present it as §6.4.3's `K_t` or `R_t`. Whether the DCSC should
> instead source a manufacturer factor is P09's question; this ruling settles only that the
> table as it stands cannot be cited to the standard.

### (c.2) THE CORRECTION — the `≥-band` comment is NOT a defect

`tables.ts:27` reads:

```typescript
/** ≥-band lookup, smallest qualifying band (models.py L250–259). */
```

Program plan revision 11 and specification EBATT-418 §5 characterised this comment as **wrong**
— *"it says `≥-band` for a table the code reads with `<=`"*. Checked against the code, that
characterisation does not hold:

- `find((b) => durationMinutes <= b.maxDurationMinutes)` (`:99`) selects the first band whose
  `maxDurationMinutes` is **≥ the queried duration**. *"≥-band lookup, smallest qualifying
  band"* describes exactly that relation — it names the band bound's relation to the duration,
  where `:99` names the duration's relation to the bound.
- The function's own docstring states the same relation from the other side: *"First ascending
  band with durationMinutes <= maxDurationMinutes — smallest qualifying band"* (`:95-97`). The
  two comments are **logically equivalent**, not contradictory.
- The ported source the comment cites uses `≥` **literally**.
  `docs/hybrid-calculator-port/battery_calculator/models.py:250-259` filters
  `maximum_continuous_load_duration_minutes__gte = continous_load_duration_minutes` (`:255-256`)
  and takes the ascending `.first()` (`:257-259`), under a docstring reading *"the factor with
  the smallest maximum duration that is still greater than the given duration"* (`:251-254`).
  The `≥` in the TypeScript comment is a faithful transcription of the port's own operator; the
  `<=` at `:99` is the same test with the operands exchanged.

> **RULING: NOT A DEFECT.** Program plan revision 11 and specification EBATT-418 §5 Sprint 3
> characterised the `tables.ts:27` comment as *wrong*. **That characterisation is retracted by
> this ADR**: the comment is equivalent to the function docstring at `tables.ts:95-97` and to
> the predicate at `:99`. What remains is a notation hazard, recorded here as a clarity
> recommendation carrying **no conformance consequence**.

The hazard is nevertheless real and cheap to close. A `≥` sitting beside a field named
`maxDurationMinutes` invites a maintainer to read it as *"the predicate is `>=`"*, and that
misreading changes answers: `find((b) => durationMinutes >= b.maxDurationMinutes)` returns
**1.3** for a 90-minute duration where the correct factor is **1.25**. **Recommendation, not a
defect:** reword `:27` to name the predicate explicitly.

This is a **copy-paste family of two**. `DELIVERY_COST_BANDS` carries the identical phrasing at
`:35` and is read by the identical `<=` predicate at `:113`. Both sites therefore share one
status — neither defective, both worth clarifying — and any reword should change both.

### (c.3) The step discontinuities are non-conservative

The factor **falls** as duration rises and **multiplies** required capacity (`engine.ts:56-59`),
so crossing a band edge makes a marginally **longer** discharge require **less** capacity.

The three steps, computed from the endpoints pinned in
`src/__tests__/calculations/dc-system-characterization.test.ts:87-92` and reproduced to full
double precision at this commit:

| Boundary | Factor | Capacity drop | Evidence in `dc-system-characterization.test.ts` |
|---|---|---|---|
| 60 → 60.1 min | 1.3 → 1.25 | **3.6858974358974153 %** | endpoints pinned `:87-88`; percentage **asserted** to 10 dp at `:107` |
| 120 → 120.1 min | 1.25 → 1.2 | **3.9200000000000133 %** | endpoints pinned `:89-90`; percentage **not asserted** |
| 180 → 180.1 min | 1.2 → 1.1 | **8.282407407407392 %** | endpoints pinned `:91-92`; percentage **comment-only**, at `:102` |

Two corrections to the specification's version of this table, both applied above:

- the 8.282 % comment is at **`:102`**; `:102` is the comment line and `:101` is blank;
- the specification's wording for the 180 boundary — *"neither endpoint percentage asserted"* —
  reads as though the endpoints were unpinned. They **are** pinned, at `:91-92`
  (`71.87499999999999` → `65.92201967592592`), exactly as the 120 boundary's are at `:89-90`.
  The two boundaries carry evidence of the **same strength**: endpoints asserted, percentage
  not.

These drops are **not** the bare factor ratios, which are 3.8461538461538494 %,
4.0000000000000036 % and 8.333333333333323 %. They are smaller because the marginally longer
discharge also raises `designEnergyDemandWh` (`engine.ts:48-52`, where energy sums
`powerWatts × durationMinutes / 60`), partly offsetting the step. For the single-load fixture
each drop is algebraically `1 − (f_next / f_prev) × (t_next / t_prev)`, which agrees with all
three figures above to 13 significant digits. The exact doubles tabulated above are those
obtained from the pinned Ah endpoints, and are what a reproducer should compute; the identity
explains the magnitudes, it does not reproduce their last bits. Both sets are recorded so that
a later reader cannot mistake one for the other.

> **RULING: DEFECT.** A capacity factor must not fall discontinuously with duration in the
> direction that reduces required capacity. A longer duty needs more capacity, not less:
> §6.4.3's `K_t` is rated Ah capacity divided by the amperes the cell supplies for *t* minutes
> (`IEEE485-SOURCES.md:43-44`), and that ratio **rises** with *t* because the sustainable
> current falls as *t* grows. The DCSC returns up to **8.28 % less**
> capacity for a duty 0.1 minute longer. Re-specifying the factor is P09's work; this ADR rules
> that the present step behaviour is wrong and that a re-specification must be monotone in the
> conservative direction.

### (c.3) RESOLVED — the owner's D12 ruling and the shipped curve

*Added 2026-09-03, after the re-specification shipped. The ruling above stands unchanged;
this records how it was discharged, so a later reader does not re-open a settled question.*

The re-specification the ruling calls for was **not** P09's in the end — it shipped as
**EBATT-465** (PR #881). Replacing the step table required settling one question the ADR
deliberately left open: **where the `1.1` anchor sits.** The shipped table's fourth entry was
`{ maxDurationMinutes: 99_999, factor: 1.1 }` — a sentinel, not a duration — so an
interpolating curve had to place that anchor somewhere real, and the candidate readings
differed by roughly 4x in blast radius across the 430-row golden corpus.

> **OWNER RULING (D12), 2026-09-03: the `1.1` anchor sits at 480 minutes.**
> The sentinel `99_999` was a domain ceiling, never a data point; reading it as the anchor's
> duration would have stretched the final segment across 99 819 minutes of interpolation that
> no source prescribes.

**As built** (`src/lib/calculations/server/dc-system/tables.ts`):

| Duration (min) | Factor |
|---|---|
| 60 | 1.30 |
| 120 | 1.25 |
| 180 | 1.20 |
| 480 | 1.10 |

Piecewise-linear between the knots, **flat at 1.1 above 480 min**.
`CAPACITY_RATING_MAX_DURATION_MINUTES = 99_999` is retained as the *input-domain* bound,
deliberately independent of the top knot, so `duration_out_of_range` keeps its shipped meaning.

**The defect this ADR ruled on is closed, and the closure is asserted at runtime.** The three
discontinuities tabulated above are now monotone in the conservative direction, checked against
a live Workers preview by `scripts/verify-ebatt-465-dcsc-capacity-curve-runtime.ts` in the
required `ebatt-269-runtime` job:

- `optimumBatteryCapacityAh(60.1 min) > (60 min)` — was a 3.686 % **drop**
- `optimumBatteryCapacityAh(120.1 min) > (120 min)` — was 3.920 %
- `optimumBatteryCapacityAh(180.1 min) > (180 min)` — was 8.282 %

Changing any knot literal **reverses an owner ruling and is not a refactor**: it moves the
golden registry, the characterization pins and the §8.A probe with it.

### The boundary question — `<` versus `<=`

The bands are inclusive at the top: `<=` at `:99` means 60.0 min takes **1.3** while 60.1 min
takes 1.25. Any re-specification must state the operator **explicitly**, because the regression
corpus sits on the edges.

Parsing all 430 rows of `docs/dc-systems/golden_calculations.csv` and applying the engine's own
selection rule (`engine.ts:38` — first load with `is_continuous`) gives:

| Driving duration | Golden rows exactly on a band edge |
|---|---|
| 60 min | **8** |
| 120 min | **47** |
| 180 min | **1** |
| **Total** | **56 of 430 rows (13.0 %)** |

Cross-check that confirms the parse: the corpus's stored `capacity_rating_factor` column holds
a value of 1.2 in **exactly one** row — the same single row that drives at 180 minutes.

A silent `<=` → `<` flip would move every one of those 56 rows into the next-lower factor band
and change their `optimum_battery_capacity`: the band edges are pinned by 13 % of the corpus.

**This is evidence, not a target.** No sentence in this ruling instructs an edit to
`src/__tests__/calculations/dc-system-golden.test.ts` or to
`docs/dc-systems/golden_calculations.csv`. The 430-row corpus records what the engine does
today; when P09 re-specifies the factor, that corpus is what will have to be re-derived, and
the count above is the size of that job.

---

## Ruling (d) — The aging factor

### (d.1) THE PREMISE WAS FALSE

The matter was filed as a mismatch: the engine ships 1.1 for lithium, IEEE 485 is said to give
1.1 for lithium, so which governs? Neither, because the second half of that sentence describes
nothing that exists. **IEEE Std 485-2020 contains no aging factor for lithium — it contains no
lithium at all.** The standard is lead-acid only, vented and VRLA
(`docs/references/IEEE485-SOURCES.md:99-103`).

There is therefore no mismatch to resolve. There is a citation to withdraw.

The complete aging census of `BATTERY_SPECS`
(`src/lib/calculations/server/tables/battery-specs.ts`), read at this commit:

| Chemistry | `agingFactor` | Anchor | In IEEE 485 scope? | Standard basis |
|---|---|---|---|---|
| `vrla` | 1.25 | `battery-specs.ts:22` | yes — VRLA | §6.3.4 |
| `vla` | 1.25 | `battery-specs.ts:31` | yes — vented | §6.3.4 |
| `lithium` | 1.1 | `battery-specs.ts:40` | **no** | **none** |
| `nicad` | 1.2 | `battery-specs.ts:49` | **no** — IEEE 1115 | **none** |

**The census is four rows, not one.** The matter as filed named only lithium's 1.1. NiCd's 1.2
carries the identical defect for the identical reason: `IEEE485-SOURCES.md:101-102` puts NiCd out
of scope explicitly and assigns its sizing to IEEE 1115. Ruling on lithium alone would leave
`nicad: 1.2` looking adjudicated and sound when it is neither adjudicated nor sound.

**Attribution.** The 1.1 does not come from the standard. It traces to the superseded in-house
"unified formula" document (`IEEE485-SOURCES.md:13`, `:102-103`) — the same origin as the
Kt-provenance claim that `IEEE485-SOURCES.md:57-58` records as false against issue **#714**. That
document is the shared root of several inherited defects; this is one of them.

> **RE-FRAMED RULING.** The defect is not a mismatched value. It is that the engine attaches an
> IEEE 485 conformance claim to chemistries the standard excludes — **two of them**, not one.
> `lithium: 1.1` and `nicad: 1.2` are both outside §6.3.4's reach and have no standard basis.
> The lead-acid pair, `vrla` and `vla` at 1.25, is **conforming**.

This ADR takes **no position** on whether 1.1 and 1.2 are good engineering values for lithium and
NiCd cells. They may well be defensible on manufacturer data or on IEEE 1115. What is not
defensible is citing IEEE 485 as their authority. Establishing a positive basis for the two
out-of-scope chemistries is beyond what the findings file supports and is left open.

### (d.2) What §6.3.4 establishes, and what already ships

From `IEEE485-SOURCES.md:81-86`, cited rather than re-derived:

- **1.25 is confirmed**, on the 80 %-of-rated replacement rationale (IEEE 450 for vented cells,
  IEEE 1188 for VRLA): a battery is retired at 80 % of rated capacity, so sizing at 1/0.80 = 1.25
  keeps it adequate at end of life.
- **Planté designs are the documented 1.00 exception.**
- **New in the 2020 edition, absent from 2010:** for high-rate, short-duration discharges *"a
  larger aging factor may be appropriate."*

The third bullet is the one with commercial consequence. `IEEE485-SOURCES.md:84-86` links it
directly to issue **#700**'s sub-hour undersizing finding: at short durations a flat 1.25 is, on
the standard's own account, potentially insufficient rather than safely default.

**The compliance mechanism already exists.** This is the fact that most changes what honouring
that sentence costs:

- `src/lib/calculations/server/engine-ieee485.ts:262` —
  `const agingFactor = agingFactorOverride ?? batterySpec.agingFactor;`
- `src/lib/calculations/shared/schemas.ts:36` —
  `agingFactor: z.number().min(1.0).max(2.0).optional()`
- both landed under issue **#638**; the rationale comment sits at `engine-ieee485.ts:255-261`
- the factor multiplies required capacity **linearly** — `engine-ieee485.ts:264-265` computes
  `uncorrectedCellSize * temperatureFactor * agingFactor * margin`

> **RULING: the input exists; the rule does not.** The IEEE 485 engine can already express a
> larger aging factor, bounded 1.0–2.0, on any call. Nothing **selects** one: no path consults
> `totalDuration` when resolving the aging factor, so a 15-minute duty and an 8-hour duty receive
> the same chemistry default. P09's task on the IEEE 485 side is therefore to specify and justify
> a **selection rule**, not to build an input path — that path is already built. Planté's 1.00 is
> likewise unrepresentable as a chemistry (`BATTERY_SPECS` has no Planté key) yet reachable
> through the same override.

**No duration threshold and no larger value are prescribed here.** `IEEE485-SOURCES.md:84-85`
records *"may be appropriate"* with **no numeric guidance** — the standard supplies neither a
breakpoint nor a magnitude. Inventing one and dressing it in a clause citation is the precise
failure this ADR exists to prevent. The threshold is an open question for the owner and for P09.

### (d.3) The DCSC is chemistry-blind, and its 1.25 is not a §6.3.4 derivation

Two findings. The second decides what a fix costs.

**Chemistry-blind — confirmed.** `BATTERY_AGING_FACTOR = 1.25`
(`src/lib/calculations/server/dc-system/tables.ts:12`) is a module constant applied
unconditionally inside the `optimumBatteryCapacityAh` expression at
`src/lib/calculations/server/dc-system/engine.ts:56-59`. Verified at this commit:

- `grep -rn "chemistry\|batteryType" src/lib/calculations/server/dc-system/` returns **nothing**
- the input schema `dcSystemCalculateInputSchema`
  (`src/lib/calculations/shared/dc-system-schemas.ts:29-46`) carries **no** chemistry field. Its
  seven fields are `nominalBatteryVoltage`, `futureGrowthContingencyPercent`,
  `designMarginPercent`, `batteryTemperatureDegreesC`, `depthOfDischargePercent`,
  `rechargeRatePercent` and `loads`
- the public route parses exactly that schema, unwidened:
  `src/app/api/v1/dc-systems/calculate/route.ts:53`

`depthOfDischargePercent` is the nearest thing to a chemistry proxy and is not one: it is
user-supplied and expresses a duty choice, not a cell technology. The DCSC cannot know what
chemistry it is sizing.

**Provenance — the 1.25 coincides with §6.3.4, it does not derive from it.** The comment at
`dc-system/tables.ts:10-11` records the constant's actual origin: the Django setting
`BATTERY_CALCULATOR_BATTERY_AGING_FACTOR` (`calculations.py` L12–13), *"constant 1.25 across all
430 golden fixtures"*. It is a 1:1 port of an inherited setting whose value happens to equal the
standard's. Right for lead-acid by inheritance, not by adjudication — and applied to every system
regardless of chemistry, because the engine has no chemistry to condition on.

> **RULING: DEFECT — and it is not a constant edit.** Conditioning the DCSC aging factor on
> chemistry would require a new field on `dcSystemCalculateInputSchema`
> (`dc-system-schemas.ts:29-46`), a corresponding change to the **public API contract** of
> `POST /api/v1/dc-systems/calculate` (`route.ts:53`), and — because all 430 golden fixtures were
> computed at a flat 1.25 — an owner decision on whether that corpus is re-derived or
> grandfathered. This ADR prices the work at that, and rejects any characterisation of it as a
> one-line change.

**This is evidence, not a target.** No sentence in this ruling instructs an edit to
`src/__tests__/calculations/dc-system-golden.test.ts` or to
`docs/dc-systems/golden_calculations.csv`, matching the identical guard in ruling (c) above. The
corpus records what the engine does today; its size is the size of the job, not a work item.

## Design margin — §6.3.3, conforming with a recorded caveat

§6.3.3 reads *"add 10% to 15% to the cell size determined by calculations"*
(`IEEE485-SOURCES.md:76-79`). The shipped default is **1.15** — inside the range, at its top end.

Two anchors, both read at this commit, and they agree:

- `src/lib/calculations/shared/schemas.ts:31` —
  `designMargin: z.number().min(1.0).max(2.0).default(1.15)`
- `src/lib/calculations/server/engine-ieee485.ts:241` — `const margin = designMargin ?? 1.15;`

An omitted `designMargin` therefore yields 1.15 whether it is resolved by the zod `.default()` or
by the engine's `??` fallback. There is no path on which the two disagree.

> **RULING: CONFORMING.** 1.15 sits within §6.3.3's recommended 10–15 %. No change is required
> and none is directed. One caveat is **recorded rather than actioned**: the product ships the
> *most* conservative end of a range the standard deliberately states as a range, so a customer
> procures against a cell size up to ~4.5 % larger than the equally-supported 1.10 would give,
> and nothing in the deliverables discloses that 1.10 was available or that 1.15 is the range's
> ceiling rather than its midpoint. That is a **disclosure** observation with no conformance
> consequence.

Bound and range are different things and must not be read as one. The **schema** admits 1.0–2.0,
deliberately wider than §6.3.3 because a user may choose to exceed the recommendation; the
**standard** recommends 1.10–1.15 only. A `designMargin` of 1.02 or 1.8 is accepted by the product
and unsupported by §6.3.3, and nothing marks the difference. Recorded, not actioned.

## The misattributed clause citations — §3.11

### (§3.11.1) The ruling

The code cites *"IEEE 485-2020 Section 5.2"* for design margin and aging, and *"Section 5.3"*
for temperature correction. `docs/references/IEEE485-SOURCES.md` places design margin at
**§6.3.3** (`:76`), aging at **§6.3.4** (`:81`) and temperature correction at **§6.3.2 +
Table 1** (`:60`). Both placements cannot be correct in one document.

> **RULING: DEFECT.** The inconsistency is a defect in the code's citations. Every ruling in
> this ADR is anchored to the 6.x numbering, which is the numbering the normative text was
> read against on 2026-08-16. ADR-017 cannot ratify "design margin per §6.3.3" while
> endorsing a paid PDF that prints "Section 5.2" for the same quantity.

<!-- UNVERIFIED: what §5.2 and §5.3 actually CONTAIN in the 2020 edition is NOT recorded in
docs/references/IEEE485-SOURCES.md — re-confirmed this sprint, the file has no §5.x heading
(its headings are §6.4.2, §6.5, §6.4.3, §6.3.2, §6.3.3, §6.3.4, §6.2.2). The obvious
explanation, that these are 2010-era numbers carried forward, is plausible and this codebase
does reference "IEEE 485-2010" elsewhere, but it is NOT VERIFIED and this ADR does not assert
it. REQUIRES OWNER VERIFICATION. What IS ruled is the inconsistency, which needs no knowledge
of 5.2/5.3's content. -->

### (§3.11.2) The census — six live, eleven remediated

Sweep run at `510d8747` on 2026-08-19 with `grep -rnE "(Section|§)\s*5\.[23]" src/`, discarding
matches that reference an internal eBatt spec §5.x rather than the standard.

**Table A — live defects (6).** All six anchors read directly at this commit.

| # | Site | Exact string | Surface |
|---|---|---|---|
| 1 | `src/components/tools/IEEE485PDFReport.tsx:528` | `2.4 Design Margin (K_dm) - IEEE 485-2020 Section 5.2` | **paid PDF** — section heading |
| 2 | `src/components/tools/IEEE485PDFReport.tsx:531` | `Per IEEE Std 485-2020 Section 5.2, a design margin is applied to` | **paid PDF** — body |
| 3 | `src/components/tools/IEEE485PDFReport.tsx:677` | `• Temperature compensation per IEEE 485-2020 Section 5.3` | **paid PDF** — methodology bullet |
| 4 | `src/components/tools/IEEE485PDFReport.tsx:680` | `• Design margin and aging factor per IEEE 485-2020 Section 5.2` | **paid PDF** — methodology bullet |
| 5 | `src/lib/batteries/taxonomy.ts:524` | `ieeeRef: "IEEE 485-2020 §5.2"` on *End-of-Discharge Voltage* · **SURFACE MISSED ENTIRELY** by plan rev 11 | public API + AI card |
| 6 | `src/lib/batteries/taxonomy.ts:552` | `ieeeRef: "IEEE 485-2020 §5.3"` on *Temperature Coefficient* · **SURFACE MISSED ENTIRELY** by plan rev 11 | public API + AI card |

**Anchor correction.** The census this ADR inherited pinned rows 1–4 at `:493`, `:496`, `:642`,
`:645`. The file grew by ~35 lines between that reading and this commit. The anchors above
supersede them; no row was dropped.

**Table B — remediated (11), by EBATT-424, after this ADR's census was taken.** Each pre-fix
anchor below was re-read in the fixing commit's parent via `git show <sha>^:<path>` and each
post-fix absence was re-confirmed at `510d8747`. The convergence was independent: an unrelated
dispatch reading the same findings file arrived at the same 6.x anchors this ADR prescribes.

| Pre-fix site (verified in `<sha>^`) | String | Fixing commit | Now |
|---|---|---|---|
| `engine-ieee485.ts:57` | `…temperature correction factor per IEEE 485-2020 Section 5.3.` | `510d8747` (#778) | `§6.3.2` at `:65` |
| `engine-ieee485.ts:256` | `Design margin of …% applied per Section 5.2.` | `510d8747` | `§6.3.3` via `IEEE485_DESIGN_MARGIN_CLAUSE` |
| `engine-ieee485.ts:260` | `Temperature correction factor … applied per Section 5.3.` | `510d8747` | `§6.3.2` via `IEEE485_TEMPERATURE_CLAUSE` |
| `IEEE485ComplianceCert.tsx:60` | `Design Margin (IEEE 485-2020 §5.2)` · **MISSED BY THE PLAN** | `2cc6acce` (#774) | `§6.3.3` |
| `IEEE485ComplianceCert.tsx:61` | `Aging Factor (IEEE 485-2020 §5.2)` · **MISSED BY THE PLAN** | `2cc6acce` | `§6.3.4` |
| `IEEE485ComplianceCert.tsx:153` | `Temperature compensation applied (Section 5.3)` | `2cc6acce` | `§6.3.2` |
| `IEEE485ComplianceCert.tsx:154` | `Aging factor applied … (Section 5.2)` | `2cc6acce` | `§6.3.4` |
| `IEEE485ComplianceCert.tsx:173` | `Design margin …% applied (Section 5.2)` | `2cc6acce` | `§6.3.3` |
| `compliance-cert-ieee485.test.ts:169` | `expect(rows[4].parameter).toContain('§5.2')` · **MISSED BY THE PLAN** | `2cc6acce` | removed; `:212` records why |
| `compliance-cert-ieee485.test.ts:246` | `should reference Section 5.2 in system parameters` | `2cc6acce` | removed; inverted to an absence assertion at `:308` |
| `ieee485-characterization.test.ts:114` | `"Design margin of 15% applied per Section 5.2."` | `510d8747` | `"…applied per §6.3.3."`, pinned `:119-123` |

The engine's current notes, exact, from `src/lib/calculations/shared/constants-public.ts`:
`§6` duty-cycle method (`:291-292`), `§6.4.3` Kt provenance (`:298-299`), `§6.3.3` design margin
(`:301`), `§6.3.2` temperature correction (`:304`) — the last emitted only off 25 °C. The
exact-array pin is `src/__tests__/calculations/ieee485-characterization.test.ts:119-123`.

**Why rows 5–6 outrank their count.** `taxonomy.ts` reaches users through three consumers
verified at this commit: `src/app/api/v1/taxonomy/route.ts:39` (public API — returns `ieeeRef`
in the JSON body), `src/lib/ai/tools/battery-tools.ts:436` (AI tool) and
`src/components/ai/cards/battery-cards.tsx:549` (rendered card). It is a **third** user-facing
surface beyond the PDF and the certificate. Row 5 misattributes **End-of-Discharge Voltage** —
the concept **P14** makes a first-class input — so it sits directly in the path of an item this
ADR gates.

**A too-narrow grep under-reports, and this census is the evidence.** Plan rev 11 §3.11
enumerated 12 sites because its `grep -rn "Section [0-9]" src/` cannot match the `§5.2`
notation. The five it missed are flagged in place above — three now in Table B, and Table A
rows 5–6, which are **still live**. That failure is the argument §3.11.3 rests on.

**The six live sites are unguarded.**
`src/__tests__/scripts/ieee485-methodology-claims-guard.test.ts` G11 (`:353-374`) asserts
`.not.toMatch(/Section 5\.[23]/)` against `ENGINE_FILE` **only** (`:57-60` =
`engine-ieee485.ts`); its header (`:8-10`) puts `IEEE485PDFReport.tsx` explicitly out of scope
and never mentions `taxonomy.ts`. `src/__tests__/compliance-cert-ieee485.test.ts:308` asserts
absence for the certificate alone. Nothing anywhere guards Table A.

### (§3.11.3) DO NOT grep-and-replace — the 6.x citations are correct

**The rule, before any list.** IEEE 485-2020 does place the duty-cycle method at §6. A blind
replace on `Section` or on `IEEE 485-2020 §` corrupts citations that are already right. Counted
at `510d8747`: **30** lines in `src/` name IEEE 485 alongside a `§6`/`Section 6` clause
(`grep -rnE "485" src/ | grep -cE "(§|Section )\s*6\b"`), across **15** files, and **60** lines
carry an IEEE-485 clause citation of any clause. The fix touches **six** of them. These are
one-shot measurements at this commit, not maintained invariants.

Verified high-risk subset — anchors re-read at this commit:

| Site | Citation |
|---|---|
| `src/lib/calculations/server/engine-ieee485.ts:3`, `:160`, `:285` | Section 6 |
| `src/lib/calculations/server/engine-ieee485.ts:65` | §6.3.2 |
| `src/components/tools/IEEE485PDFReport.tsx:552`, `:671` | Section 6 |
| `src/components/tools/LegacyIEEE485SizingCalculator.tsx:1808` | Section 6 |
| `src/components/landing/SampleOutputPanel.tsx:57` | §6 |
| `src/lib/batteries/taxonomy.ts:61`, `:86`, `:139`, `:467`, `:504`, `:658` | §4.2, §4.1, §1, §3, §4.3, §6 |
| `src/__tests__/ai-risk-assessment.test.ts:45`, `src/lib/ai/tools/risk-tools.ts:93` | §6.3 |

**This subset is NOT exhaustive, and an exhaustive list is the wrong instrument.** A list that
reads as complete while omitting fifty sites is precisely the failure this section exists to
prevent — it grants coverage it does not have. Omitted for length, not because they are safe to
touch: `IEEE485ComplianceCert.tsx` (12 such lines), `compliance-cert-ieee485.test.ts` (18) and
`ieee485-methodology-claims-guard.test.ts` (10) are dense with correct 6.x citations. Re-run the
counting command above rather than trusting this table to be whole.

`ai-risk-assessment.test.ts:45` (`standardReference: "IEEE 485-2020 §6.3"`) is listed
deliberately: its numbering is **consistent** with the findings file, so it is not a defect, and
naming it stops a reviewer's grep from surfacing it as a missed site. Two anchors this ADR
inherited were carried without a directory and resolve only when qualified — `SampleOutputPanel`
is under `src/components/landing/`, and `ai-risk-assessment.test.ts` sits at
`src/__tests__/`, not `src/__tests__/ai/`. `taxonomy.ts:668` cites **IEEE 450**-2010 §6 — a
different standard, out of scope here.

### (§3.11.4) The fix — mechanism, owner, and the condition on it

Per **DP-43** the implementation is unassigned; the operator's recommendation is that **P09**
absorbs it. The target is stated **conditionally**: the six live citations are to be corrected
to the 6.x anchors this ADR uses, *pending owner confirmation that §5.2 and §5.3 are not
separately meaningful in the 2020 edition.* Nothing here directs an edit in this commit.

**The mechanism is the shared constants, not a string edit.** `constants-public.ts:288-289`
states the module "has zero imports and is client-safe, so the server-only engine, **the
React-PDF document** and a plain `tsx` probe can all read the same literal." The React-PDF
document is named there and does not yet consume it. `IEEE485_DESIGN_MARGIN_CLAUSE` (`:301`)
and `IEEE485_TEMPERATURE_CLAUSE` (`:304`) already carry the "superseding" rationale in their
doc comments. Table A's sites should **import** them. Six hand-typed replacements would create
six new drift surfaces — the same defect class EBATT-424's reviewer flagged when a surface
"hand-types a sixth copy of the genre wording" instead of importing the shared constant.

`taxonomy.ts`'s `ieeeRef` is a plain data field, so adopting the constants at rows 5–6 is a
mechanical substitution with no render change. Note the two differ in kind: rows 1–4 embed the
clause in prose, rows 5–6 hold it as a standalone value.

**The guard gap is part of the fix's scope, and is recorded here rather than actioned.**
Whoever corrects the six sites should extend G11's file list — or add a sibling guard — to cover
`IEEE485PDFReport.tsx` and `taxonomy.ts`. Absent that, the strings can return silently, exactly
as §3.11.2 shows they persisted while the certificate and engine were being fixed.

---

## Ruling (e) — Which capacity a customer procures against

### (e.1) No standard adjudicates this, and none can

IEEE Std 485-2020 sizes a lead-acid battery from a duty cycle. It does not adjudicate between two
*different products* that each size the same physical system and disagree.
`docs/references/IEEE485-SOURCES.md` records this explicitly under **"Still not settled by the
standard"**. There is no clause to cite here, and this ADR does not invent one.

### (e.2) The divergence, cited rather than asserted

Both numbers are already pinned by a shipped, green suite. This ADR re-derives nothing:

| Quantity | Value | Pin |
|---|---|---|
| IEEE 485 headline capacity | **120 Ah** | `dc-system-characterization.test.ts:190` — `expect(ieee!.requiredCellCapacity).toBe(120)` |
| Raw ratio, DCSC ÷ IEEE 485 | **(1 / 0.75) × 1.10** † | `dc-system-characterization.test.ts:196` — `toBeCloseTo((1 / 0.75) * 1.1, 12)` |
| Customer-visible ratio | **1.4641203703703705** | `dc-system-characterization.test.ts:198` — `toBeCloseTo(1.4641203703703705, 10)` |

† **`0.75` is not a constant in the code.** It is the reciprocal of *this pinned case's chosen*
`depthOfDischargePercent: 75` — the "Shallow" preset of `DC_DOD_PRESETS` (Deep 95 / Optimum 85 /
Shallow 75). The DC-system engine divides by it — grep
`const depthOfDischarge = input.depthOfDischargePercent / 100` in
`src/lib/calculations/server/dc-system/engine.ts` (anchored on the expression, not a line number,
which drifts) — so a different preset yields a different ratio. The identity below is exact for this case, not a fixed property of
the two engines.

i.e. **175.694… Ah** (DCSC) against a headline **120 Ah** (IEEE 485), for the *same physical
system* — **+46.4 %**. That gap is not noise; it is the product of two factors, each its own ruling.

### (e.3) Both numbers reach a vendor quote request

This is (e) in its concrete, commercial form. The divergence is not internal:

| Path | Anchor |
|---|---|
| IEEE 485 `requiredCellCapacity` → `data.requiredCapacityAh` | `src/hooks/useRequestQuote.ts:193-194` |
| DCSC `optimumBatteryCapacityAh` → the same quote payload | `src/hooks/useRequestQuote.ts:358` |
| Rendered to the user as `"<n> Ah"` under **Battery Capacity** | `src/components/quotes/QuoteSourceCard.tsx:217-219` |

A customer therefore procures against whichever of our two products they happened to open.

### (e.4) THE RULING — the owner's to make, and now made

*Added 2026-09-13, after the owner ruled. The ruling recorded below stands unchanged as the
record of what this ADR decided; this records how it was discharged, so a later reader does not
re-open a settled question.*

**DISCHARGED 2026-09-02 — the owner ruled.** The **IEEE 485 engine's** capacity is the figure a
customer procures against: *"that's the standards-based one."* The DCSC's
`optimumBatteryCapacityAh` is **not** — it is a design aid. **EBATT-466** implemented that
labelling across the surfaces (e.3) lists. **P09 is unblocked on this question.**

**The original ruling, retained verbatim as the record of what was open and why — this is NOT the
current state of ruling (e):**

**RULING: NOT ADJUDICATED HERE.** Unlike (h), (i), (c) and (d), ruling (e) has no normative anchor
that could resolve it. This ADR records the divergence, its magnitude, its two factors and the
surface it reaches, and stops. **P09 must not pick a number.** Until the owner rules, neither
figure may be presented to a customer as the one to buy against.

> **The `1 / 0.75` half of that identity is NOT this ADR's.** It is ruling **(b)**, depth of
> discharge, and it belongs to **ADR-018**. It is the reciprocal of the *user-selected* depth for
> this case (75 %), not a constant — see the † note above. The `× 1.10` half is the DCSC's
> ≥180-minute band factor,
> ruled in [(c.1)](#c1-the-bands-have-no-basis-in-ieee-485) as having no standard basis. See DP-24.

### (e.5) ADDENDUM — the DCSC warm side is HELD at 1.0, not aligned to Table 1

*Added 2026-09-13, recording the owner ruling of **2026-09-12**. This is a second, separate
ruling under (e): (e.4) settles **which** capacity a customer procures against (2026-09-02);
(e.5) settles **what the DCSC's own temperature factor does above 25 °C**. Ruling (h) is not
rewritten by this addendum.*

**THE RULING.** The DCSC **HOLDS** its temperature correction factor at **`1.0` above 25 °C**,
aligning it with the IEEE 485 engine's **(h.2)** rule. Authority: **IEEE 485-2020 §6.3.2**,
transcribed at `docs/references/IEEE485-SOURCES.md:141-145` — above rated temperature it is
*"a conservative practice to select a cell size to match the required capacity at the standard
temperature and to recognize the resulting increase in available capacity as part of the overall
design margin."*

**This is a HOLD, NOT an alignment to Table 1 — and the distinction is the whole ruling.**
Table 1 gives **0.956** at 30 °C (`IEEE485-SOURCES.md:92`) and **0.930** at 35 °C (`:97`). Those
are a **LARGER** credit than the `0.97` / `0.95` they would replace, so aligning the DCSC to
Table 1 would move it **further from** this ruling, not closer. **After this spec the warm side
still diverges from Table 1 — conservatively instead of permissively.**

**Why `DCSC_EXCLUDED_KEYS_DEGREES_C` stays** (`src/__tests__/calculations/dc-system-table1-derivation.ts:110`,
`[30, 35]`). This is the single most misreadable thing about the change. The derived-table drift
guard checks the DCSC map against Table 1; admitting 30 °C and 35 °C to the derived set would
make that guard **demand** Table 1's `0.956` / `0.930` — i.e. ship the exact opposite of this
ruling. The exclusion is what encodes "held, not aligned", so it stays until a ruling that
supersedes 2026-09-12 says otherwise.

**As-built effect**, shipped in **EBATT-489 Sprint 1** (`c5052bc9`), code anchor `tables.ts:50-51`:

| Temperature | Factor | `optimumBatteryCapacityAh` before → after | Change |
|---|---|---|---|
| 30 °C | `0.97` → `1.0` | `170.42361111111114` → `175.69444444444446` | **+3.09 %** |
| 35 °C | `0.95` → `1.0` | `166.90972222222226` → `175.69444444444446` | **+5.26 %** |

Golden fixtures no longer reproduced rises **130 → 167** of 430 (`dc-system-golden-deviations.ts:194`),
because the warm side now diverges from the tracked CSV where it previously matched. **Every
movement is a capacity increase — no customer receives a smaller battery than before.**

### (e.6) ADDENDUM: rectifier-sizing surfaces carry a rectifier-specific design-aid note

*Added 2026-10-05, recording the owner ruling of **2026-10-05** (DSC-P4-S2 / EBATT-597, decision D10). Rulings (e.4) and (e.5) are unchanged.*

**THE RULING.** A surface that shows a **derived rectifier sizing** (a module count, or kW installed, derived from the user's rectification kW) renders `RECTIFIER_DESIGN_AID_NOTE`, not `DESIGN_AID_NOTE`:

> "Design aid only — not the procurement figure. The module count comes from the rectification kW you entered (continuous DC load plus battery recharge allowance); confirm rectifier sizing and module selection with the vendor before procurement."

**Why.** `DESIGN_AID_NOTE`'s second sentence, "Procure against the IEEE 485 sizing result", is correct beside a DCSC **battery capacity**, which is this ADR's subject. Beside a **rectifier module count** it is a non-sequitur. IEEE 485 sizes batteries. Rectifiers are sized for continuous load plus battery recharge, which is IEEE 946 practice; the application does not implement IEEE 946, so the note makes no conformance claim.

**Scope.**
- `DESIGN_AID_NOTE` stays verbatim on every DCSC battery-capacity surface.
- The new constant lives beside it in `src/lib/calculations/shared/reference-only-parameters.ts`, landing with its first consumer, the equipment BOM panel (EBATT-597 Sprint 3).
- Later rectifier-sizing surfaces, such as the equipment schedule and RFQ lines (DSC-P6), reuse it.

---

## Cross-ADR contracts — DP-24 and DP-43

ADR-015 (section method), ADR-016 (capacity rating / Kt) and ADR-018 (depth of discharge, out-of-range durations) are
being authored concurrently with this one. Two surfaces are genuinely shared, and an unmanaged
contradiction on either ships as a broken build or a self-contradicting corpus.

### DP-24 surface 1 — ADR-017 and ADR-018 describe ONE arithmetic identity

(e.2)'s raw ratio is `(1 / 0.75) × 1.10` **for the pinned case**. The first factor is ADR-018's
ruling (b) — the reciprocal of the selected depth of discharge, not a constant; the second is this
ADR's ruling (c). Two factors of a single product, not two independent findings.

**When ADR-018 is authored it must not be described as "the `1/0.75` factor".** No such constant
exists in `src/`; searching for one and finding nothing has already led a reader to conclude this
whole cross-reference was stale. It is not — the divisor is real, it is an input.

**Contract:** ADR-017 and ADR-018 **MUST** cross-reference each other on this identity and **MUST
NOT** state disagreeing values or directions for it. Whichever lands second cites the first.

### DP-24 surface 2 / DP-43 — the shared exact-array test pin

One `toEqual` in **P01's merged baseline** pins three claims that three different ADRs rule on:

```typescript
// src/__tests__/calculations/ieee485-characterization.test.ts:119-123
expect(r.complianceNotes).toEqual([
  "Method: IEEE Std 485-2020 §6 duty-cycle method.",              // ADR-015 (P07)
  "Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3; …", // ADR-016 (P17)
  "Design margin of 15% applied per §6.3.3.",                     // ADR-017 — THIS
]);
```

> **Anchor correction — the array is at `:119-123`, not the `:108-112` the spec cites.** It moved
> when EBATT-424 inserted its A7 rationale comment at `:109-118`. Verified this dispatch. Cite the
> current anchor; a stale one sends the next implementer into a comment block.

**Contract, three clauses:**

1. **Whoever re-pins that array re-pins the WHOLE array.** It is a single `toEqual` over all three
   entries, so there is no way to change one note without rewriting the literal. A partial edit is
   not available even in principle.
2. **Each ADR constrains exactly one entry.** ADR-015 owns the method note, ADR-016 owns the
   Kt-provenance note, and **ADR-017 owns only the design-margin note**. This ADR takes **no
   position** on the other two, and the three must not prescribe mutually unsatisfiable contents.
3. **ADR-017 prescribes no literal for it, and neither should the others.** Under EBATT-424 A7
   (`ieee485-characterization.test.ts:109-118`) the expected **string literals are explicitly
   non-operative**, while **arity (3), ordering, the whole-array `toEqual` and the
   `subHourFloorApplied` branch ARE operative**. An ADR prescribing a literal here would contradict
   a merged pin. ADR-017 prescribes only *which note it owns*.

### DP-43 — the §3.11 implementation is unassigned

The clause-citation fix ruled in [§3.11](#the-misattributed-clause-citations--311) has **no owner
item**. The recommendation of record is **P09**, which already touches the engine's arithmetic and
would otherwise re-render the same strings. That is a recommendation, not an assignment: DP-43
stays open until the operator creates or extends an item.

---

## Consequences

### Positive

- Five rulings — (h), (i), (c), (d) and §3.11 — are anchored to normative text, so **P09** and
  **P14** start from a written target instead of re-reading the standard.
- Two *retractions* are on the record: the above-25 °C asymmetry (h.2) and the `≥-band` comment
  (c.2). An implementer who "fixes" either now contradicts a cited ruling, not a silent assumption.
- §3.11's census and do-not-touch list bound the citation fix; a blind grep-and-replace on
  `Section` would have corrupted the verified-correct §6.x sites.
- DP-24 stops ADR-015/016/017/018 prescribing conflicting contents for one merged test pin.

### Negative

- **Two matters stay owner-open, and both gate work:** ruling **(e)**, and what §5.2/§5.3 contain
  in the 2020 edition. P09 cannot start the §3.11 fix without the second, and must not choose a
  number for the first.
- At ~1,000 lines this is past the length at which an ADR is read end to end — the cost of citing
  rather than asserting. §3.11's census is the most skimmable section and the one a
  grep-and-replace most needs.
- **DP-43 has no owner item**, so the misattributed clauses keep reaching customers until one
  exists. A recommendation is not an assignment.

### Neutral

- **No runtime behaviour changes.** No file under `src/` is edited, so bundle size, cold start and
  every calculated number are unchanged by construction — which the §8.A probe *asserts* against a
  live preview rather than assuming.
- `adr/ADR-INDEX.md` gains exactly one row; its pre-existing gaps are recorded below, not repaired.
- Leg C of the §8.A probe deliberately pins a **wrong** string: a census pin with a stated
  inversion condition, not an endorsement.

---

## References

**Standard and source material**

- `docs/references/IEEE485-SOURCES.md` — the citable record of what each clause establishes. Not in
  this working tree; retrieve with `git show 12454e6e:docs/references/IEEE485-SOURCES.md` (DP-42,
  PR #719). **Never reconstruct a clause number from memory.**
- IEEE Std 485-2020 itself is **not in this repository** and must never be committed or quoted at
  length — see [Source retrieval](#source-retrieval--where-the-clause-text-comes-from).

**This spec**

- `docs/agent-comms/EBATT-418/SPEC.md` — the authoring spec (program `ieee485-integrity-2026-08`
  plan rev 11, item **P18**); `SUPERSEDED-SPEC-pre-standard-findings.md` alongside it is the
  pre-standard framing this ADR retracts in (h.2).
- Sprint plans: `docs/plans/EBATT-418-implementation-plan.md` (Sprint 1) and
  `docs/plans/EBATT-418-sprint{2,3,4,5,6}-implementation-plan.md`.
- `scripts/verify-ebatt-418-clause-citation-runtime.ts` — the §8.A probe, wired unsuppressed into
  `.github/workflows/e2e-runtime-acceptance.yml`.

**Sibling ADRs** (authored concurrently; none on disk when this document was written)

- **ADR-015** (P07) — the section method. Shares the exact-array pin; owns its first entry.
- **ADR-016** (P17) — capacity rating / Kt. Shares the same pin; owns its second entry.
- **ADR-018** (P19) — ruling (b), depth of discharge. DP-24 partner on (e.2)'s identity.

**The ADR-INDEX gap — recorded here, deliberately not fixed**

`adr/ADR-INDEX.md` is already inconsistent with `adr/`, and repairing it is outside this item's
scope. Verified at authoring time: the last row is **ADR-014** (`adr/ADR-INDEX.md:21`);
`ADR-013-floating-ui-react-popover.md` and a second, duplicated `ADR-012-cosmic-ui-design-system.md`
are on disk with **no row**; so appending ADR-017 leaves the table jumping **014 → 017**.

**Leave the gap.** ADR-015, ADR-016 and ADR-018 are appending to this same table from three other
dispatches; a backfill nobody asked for turns a trivial one-row merge into a conflict. Each
dispatch appends **only its own row**.

> The spec's §5 Sprint 6 describes the last row as **ADR-012** and says 013 *and* 014 both lack a
> row. At authoring time the last row is **ADR-014**, so only 013 lacks one. The spec's *ruling* —
> leave the gap, backfill nothing, reformat no other row — is unchanged; only its description of
> the gap was stale.

---

## Status of this ADR

Six of six. **The document is complete.** Every ruling recorded above is final; the one matter
that remains open is open *by ruling* — see §3.11.1 — not because a section is missing.
Ruling (e) is no longer among them: the owner discharged it on 2026-09-02, recorded at (e.4),
and ruled the DCSC warm-side hold on 2026-09-12, recorded at (e.5).

| Sprint | Content | Status |
|---|---|---|
| 1 | Front matter, context, retrieval note, ruling (h), DCSC table | `1c0582c2` |
| 2 | Ruling (i) — cell count and the voltage window (§6.2.2) | `4f6df9e1` (cherry-pick of `45c3b780`) |
| 3 | Ruling (c) — duration-banded multiplier (§6.4.2/§6.4.3) | `f3e06fad` |
| 4 | Ruling (d) — aging factor, design margin, chemistry-blind DCSC | `b6a94b86` |
| 5 | §3.11 — misattributed clause census, do-not-touch rule | `450c5c4d` |
| **6** | Ruling (e), cross-ADR contracts, Consequences, References, index row, §8.A probe | **this commit** |

**How the §8.A probe was re-specified, and why it diverges from the spec text.** Sprint 5 left a
carry-forward here recording that the probe *could not be built as the spec wrote it*. Sprint 6
resolved it as follows; the reasoning is retained because a future reader comparing the probe
against `SPEC.md` will otherwise read the divergence as a defect.

- **The problem.** Spec §8.A RA-2 asserts the engine emits `"Design margin of 15% applied per
  Section 5.2."` and `"Temperature correction factor 1.176 applied per Section 5.3."`. **Neither
  string exists any more**: EBATT-424 (`510d8747`) replaced them with the `§6.3.3` / `§6.3.2`
  forms held at `constants-public.ts:302` and `:305`. RA-2 as specified would fail against a
  *correct* system.
- **The engine legs (A and B)** therefore pin the **current** notes, not the spec's: leg A the
  three-note array at `ieee485-characterization.test.ts:119-123`, leg B the conditional fourth
  note `"Temperature correction factor 1.176 applied per §6.3.2."` together with the cold-side
  factor `1.1764705882352942` — ruling (h.1)'s defect, observed live rather than mocked.
- **The census leg (C)** carries what RA-2 was actually for: it asserts the *still-wrong*
  `"IEEE 485-2020 §5.2"` on *End-of-Discharge Voltage* and `"§5.3"` on *Temperature Coefficient*
  through `GET /api/v1/taxonomy` (`route.ts:39`). This is the stronger pin — unauthenticated, no
  anon-quota interaction, no 429 risk — and it proves the misattribution is live on the deployed
  edge rather than only in a source grep.
- **Leg C is a census pin, not an endorsement.** When P09 corrects `taxonomy.ts`, leg C's expected
  values change **in the same commit as the fix**, with this ADR cited as the justification, and
  §3.11.2's "six live" census is updated alongside. A maintainer who instead "fixes" the probe on
  its own has deleted the evidence.

**Scope note carried from `IEEE485-SOURCES.md:99-103`:** IEEE 485 covers **lead-acid only** —
vented and VRLA. Lithium and NiCd are out of scope of the standard entirely (NiCd sizing is
IEEE 1115). Every ruling above applies to lead-acid chemistries; it does not license applying
Table 1 to a lithium or NiCd cell.

`adr/ADR-INDEX.md` gained its ADR-017 row in this commit, deliberately held back until the final
sprint — appending it earlier would have collided with the concurrent ADR-015/016/018 dispatches.
The appended row leaves the table jumping **014 → 017**; that gap is recorded, and its reasoning
given, under [References](#references).

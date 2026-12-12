# ADR-019: Owner Adjudication — End-of-Discharge Voltage, Equalizing Voltage, Voltage Window and Out-of-Range Behaviour

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-08-25 (addenda (a.3)–(a.5), (b.3) same day; (b.2) scope note 2026-11-24) |
| **Domain** | Architecture |
| **Decision-maker** | Vanya (owner), practising industrial battery engineer |
| **Recorded by** | shepherd session, from the owner's rulings given in-session |
| **Discharges** | ADR-017 (i.3) marker, ADR-017 (ii) equalizing-voltage gap, ADR-018 ruling (k) |
| **Unblocks** | P14 / EBATT-441, and therefore P15 → P09 → P10 |
| **Evidence** | [`docs/references/BATTERY-VOLTAGE-EVIDENCE-2026-08-25.md`](../docs/references/BATTERY-VOLTAGE-EVIDENCE-2026-08-25.md) |

## Context

`ieee485-integrity-2026-08` item P14 failed authoring **twice** — at plan revisions
11 and 12, the second against a repaired worker checkout — because four numeric
inputs it requires were absent from the repository and both gating ADRs expressly
forbade downstream items from assuming them:

- `ADR-017:233` — *"no downstream item may treat 1.75 V/cell or ±10 % as settled on
  this document's authority."*
- `ADR-017:262-265` — the per-chemistry equalizing voltage *"does not exist in this
  repository"* and *"no value may be inferred."*
- `ADR-018:34` — *"THE OUT-OF-RANGE RULE (k) IS STILL NOT ADJUDICATED"*, with `:60`
  naming P14 specifically as unable to proceed on an assumption.

Both refusals were correct. This ADR supplies what they withheld.

**Provenance discipline.** Two peer LLMs were consulted first and **both were wrong**
on NiCd boost voltage; one proposed a NiCd end voltage that the repository's own
`EODV_POLICY` would have rejected. Model recall was therefore discarded as a source.
Every figure below comes from the owner's ruling, corroborated against the EverExceed
datasheet corpus and the typical-values table. Model consensus is recorded in
[ebatt#826](https://github.com/ebatt-ai/ebatt/issues/826) as history, not as authority.

---

## RULING (a) — End-of-discharge voltage is keyed to DUTY PROFILE, not a constant

The calculator **must not** carry a single lead-acid EODV. It is selected by
application class:

| V/cell | Application class | Constraint |
|---|---|---|
| 1.67 | short, sharp discharges — 5–30 min, high-power AC UPS | **must not be offered for run-times ≥ 3 h** |
| 1.75 | standby DC, discharged a few times per year | |
| **1.85** | **normal industrial — THE DEFAULT** | |
| 1.90 | solar / daily-cycling | |

**Default: 1.85 V/cell.**

*Rationale.* Sulfation damage is a function of **depth × time-at-depth**, so a long
shallow discharge can be as damaging as a short deep one; frequently-cycled designs
must therefore stay shallow. Quantified by OPzV cycle life against depth of discharge
(IEC 896-2): 6000 cycles at 20 % DoD, 3500 at 50 %, 1500 at 80 %, 1200 at 100 % —
moving from 50 % to 80 % costs **57 % of cycle life**.

*Vendor corroboration, independent of the owner.* EverExceed Modular Range states it
in prose: *"Short, high-rate discharges frequently permit batteries to discharge to
lower end-potentials, such as 1.65 to 1.67 volts per cell. These are not practical end
potentials for long, low-rate discharges which normally terminate at 1.75/1.80 volts
per cell."* The ST Range enforces it **structurally**: minutes tables publish
1.80/1.75/1.67, hours tables publish 1.85/1.80/1.75, and **no 1.67 data exists for
multi-hour discharges at all**.

**This discharges the 1.75 V/cell half of the `ADR-017:233` marker.**

### (a.2) Other chemistries

- **NiCd — default 1.0 V/cell.** In reality rate-keyed: ≥1.10 at 0.1–0.33 C5,
  ≥0.9 at 0.5–1 C5, ≥0.8 at 2 C5 (EverExceed NiCd operating manual, Table 2).
- **`EODV_POLICY`'s NiCd floor is widened from 0.85 to 0.80 V/cell** to admit the
  vendor's 2 C5 case, which the current bound would wrongly reject.
- **LiFePO4 — 2.80 V/cell recommended, 2.50 V/cell absolute floor.** Below 2.50
  causes cathode degradation and permanent damage. **This supersedes both** the 3.0
  "typical" figure and the repository's `LITHIUM_EODV_SENTINEL`, which recorded only
  that *the catalogue holds no per-cell lithium end voltage* — a data-provenance fact,
  never a claim that none exists.

---

## RULING (b) — Equalizing voltage is keyed to CONSTRUCTION, not chemistry

This is the correction that matters most: keying equalize off chemistry alone is
wrong for at least two of the four lead-acid constructions.

| Construction | Float V/cell | Equalize V/cell |
|---|---|---|
| Vented tubular (OPzS, VLA) | 2.25 ±1 % | **2.40, max 12 h** |
| VR tubular **gel** (OPzV) | 2.25 ±1 % | **2.40, max 12 h** |
| VR **AGM** (Modular Max) | 2.23–2.27, avg 2.25 | **2.35, 12–24 h — below 2.29 equalization does not occur at all** |
| VR flat-plate **gel** (Deep Cycle) | 2.25 | **none required** — gel does not stratify |
| NiCd vented pocket plate | 1.42–1.45 (medium rate) | **1.50–1.65 band, target 1.55–1.60** |
| LiFePO4 | 3.6 | not boosted |

**Float is 2.25 V/cell across every lead-acid construction seen. Equalize is the
variable.**

**This discharges `ADR-017:262-265`.** The value no longer "does not exist in this
repository" — it is stated above, sourced from the foundation vendor's own
engineering documents, exactly as §6.2.2's framing required.

### (b.2) Temperature compensation

**−3 mV/cell/°C** (owner ruling), applied to float and equalize alike.

Recorded discrepancy, not silently reconciled: the Modular Max manual states
−0.003 V/cell/°C but its own float table runs 2.350 @ −5 °C → 2.210 @ 35 °C, which is
**−3.5 mV/cell/°C**, and is flat between 20 °C and 25 °C. The same manual also uses a
20 °C baseline in §6.1 and asserts a 25 °C baseline in §6.2.2. **The owner's ruling of
−3 mV/cell/°C governs**; implementers should not "correct" it from the vendor table.

**Scope note, 2026-11-24 (owner ruling).** EBATT-787 implemented this compensation for the
lead-acid constructions only (`vrla` and `vla`). The owner ruled on 2026-11-24 that it stays there.
NiCd receives no temperature compensation until a NiCd rate class is chosen, because (b.3) keys
NiCd charge voltages to rate and a coefficient applied without a rate class would compensate a band
the installation may not be on. Lithium is out of scope for (b.2). Record:
`docs/prds/2026-11-23-triage-rulings-prd.md`, binding table, row G-NiCd.

---

## RULING (c) — The voltage window is an INPUT, not ±10 % of nominal

±10 % is **rejected** as a modelling assumption. The window is set by the tolerance of
the connected load equipment, switchgear and charger regulation, and is
installation-specific and frequently asymmetric.

The calculator shall take **minimum load operating voltage** and **maximum charge
voltage** as first-class inputs, and validate **both** bounds against the computed
cell count:

- `cells × EODV ≥ V_load_min`
- `cells × V_equalize ≤ V_load_max`

Fixing a high-end overvoltage by dropping a cell **must not** be allowed to break
low-voltage ride-through; both checks are mandatory, not alternatives.

*Why a percentage cannot work.* A 110 V nominal NiCd string boosts to **148.5 V —
+35 % over nominal**. The documented industry mitigation is disconnecting the load
before boosting, not a voltage band. EverExceed independently specifies a NiCd charger
bus of 1.9 V/cell generally and 2.2 V/cell in cold areas, against a 1.2 V nominal.

**This discharges the ±10 % half of the `ADR-017:233` marker.**

---

## RULING (d) — Out-of-range inputs are REJECTED

`ADR-018` ruling (k) is now adjudicated.

- **Hard reject** any input violating a chemistry or physical constraint — an EODV
  below the chemistry minimum, an equalize voltage below float, non-positive
  durations or currents. The error must state the valid range and the reason.
- **Warn and require explicit acknowledgement** for values that are plausible but
  atypical, and mark those results **non-final**.
- **Never silently clamp.** Clamping conceals an engineer's error behind a
  valid-looking report and destroys traceability. If an auto-correct mode is ever
  offered it must be opt-in and must print the corrected value prominently.

*Rationale.* This is a procurement-grade engineering tool: a silently clamped input
produces a number a customer buys against.

---

## Consequences

- **P14 / EBATT-441 is unblocked** and may be authored. Its brief must be read
  against this ADR, which changes two of its inputs from constants to sourced
  parameters (rulings (b) and (c)).
- `EODV_POLICY` requires one code change: the NiCd floor 0.85 → 0.80.
- The LiFePO4 sentinel keeps its meaning as a *catalogue* fact and must no longer be
  read as "lithium has no end voltage" — ruling (a.2) supplies 2.80 / 2.50.
- Equalize voltage cannot be modelled as a per-chemistry constant; it needs a
  construction dimension.
## ADDENDUM (a.3) — 1.90 V/cell stays a duty class, and the platform must be ready for its data

*Ruling given by the owner in-session, 2026-08-25, recorded verbatim in substance:*

> *"Some manufacturers publish discharge data for 1.90 volts per cell, so make accommodations
> for that, even though we may not have any data yet."*

**1.90 V/cell (solar / daily cycling) remains one of the four adjudicated duty classes**, and the
absence of catalogue rows at that end voltage is **not** grounds to remove it. The gap is our
catalogue's, not the engineering's.

*Why this needed saying.* The production capture in
[`docs/references/CATALOGUE-COVERAGE-AUDIT.md`](../docs/references/CATALOGUE-COVERAGE-AUDIT.md) §3
holds **zero** `discharge_rates` rows at 1.90 — the only end voltages present are 0 (LiFePO4
sentinel), 1.67, 1.75, 1.80 and 1.85. A future maintainer could reasonably read "a class we have
no data for" as dead weight and drop it. This addendum forecloses that.

*Contrast with 1.67, which is the opposite case.* 1.67 has 78 rows and **every one is under 3 h**,
which is why ruling (a) forbids offering it at ≥ 3 h — there is genuinely nothing to size from at
long duration. 1.90 has no rows **yet**; the correct response is readiness, not a prohibition. The
two must not be conflated.

### What "accommodations" requires, concretely

1. **1.90 stays in the duty-class table** and must be pinned by a test, so it cannot be dropped
   silently. As of 2026-08-25 `LEAD_ACID_EODV_CLASSES` carries it but **no test asserts it**.
2. **The ingest path must keep accepting 1.90 datasheet rows.** `EODV_POLICY.VRLA`/`VLA` are
   `{min 1.60, max 2.00}`, so `checkEodvForChemistry("VRLA", 1.90)` is admissible **today** — but
   that upper bound is **unpinned** by any test, so a future narrowing (for example to match the
   values we happen to hold) would silently make 1.90 datasheets unimportable. Pin it.
3. **1.90 must never trigger the ruling (d) "atypical / NOT FINAL" warning.** It is an adjudicated
   class; only values outside the class set are atypical.
4. **A datasheet lookup that finds no rows at the selected end voltage must SAY SO** rather than
   silently falling back to a generic curve. This is the disclosure obligation ADR-016 (l.ii)
   already imposes on the envelope path, applied to the end-voltage dimension.

Items 1–3 are regression pins on code that is already correct. Item 4 is new behaviour and belongs
to the item that owns the datasheet lookup (`ieee485-integrity-2026-08` **P15**), not to P14 —
`EBATT-441` deliberately does not implement that lookup.

### Also settled, same day — see addendum (a.5) below

Whether **1.80 V/cell** should become a fifth duty class was open when (a.3) was written. It was
ruled on the same day: **yes**. See addendum (a.5).

---

## ADDENDUM (a.4) — the NiCd ingest CEILING is widened 1.10 → 1.15 V/cell

*Owner ruling, 2026-08-25.*

Ruling (a.2) widened `EODV_POLICY`'s NiCd **floor** from 0.85 to 0.80 to admit EverExceed's 2 C5
cut-off. **The ceiling was never revisited, and it was wrong for the same reason.**

EverExceed's *Pocket Plate EBL Range* datasheet publishes complete discharge tables at four final
voltages — **1.14**, 1.10, 1.05 and 1.00 V/cell — roughly 345 cell-type rows × 17 duration columns.
Measured, not inferred: `checkEodvForChemistry("NiCd", 1.14)` returned
`"End voltage 1.14V/cell outside NiCd range (0.8-1.1V/cell)"`, so **two of those eight tables —
about 1,450 current values — were rejected outright at ingest.**

*How the bad bound got there.* `max: 1.10` comes from EBATT-408's production capture, and that
capture contained **zero NiCd rows** (`CATALOGUE-COVERAGE-AUDIT.md` §3). The ceiling was therefore
derived from the **absence** of the very data it excluded — a bound measured against nothing.

**`EODV_POLICY.NiCd.max` is now 1.15 V/cell.** 1.15 rather than 1.14 leaves headroom for a
neighbouring vendor value while staying below the 1.2 V/cell nominal, at or above which a
"discharge" is not a discharge. Pinned in both directions, so it can neither drift back down
(re-breaking 1.14 ingest) nor creep to nominal.

---

## ADDENDUM (a.5) — 1.80 V/cell becomes a FIFTH lead-acid duty class

*Owner ruling, 2026-08-25.* Ruling (a)'s table gains a row:

| V/cell | Application class | Constraint |
|---|---|---|
| 1.67 | short, sharp discharges — 5–30 min, high-power AC UPS | **must not be offered for run-times ≥ 3 h** |
| 1.75 | standby DC, discharged a few times per year | |
| **1.80** | **long, low-rate standby — the vendor's own long-discharge terminus** | |
| **1.85** | **normal industrial — THE DEFAULT** | |
| 1.90 | solar / daily-cycling | |

**The default is unchanged at 1.85.**

*Why.* 1.80 is the **second-most-common end voltage in the catalogue — 892 rows**, 460 of them at
≥ 3 h — and it is named in the vendor prose this ADR already cites: the Modular Range states long
low-rate discharges *"normally terminate at 1.75/1.80 volts per cell"*, and the ST Range hours
tables publish **1.85/1.80/1.75**. Its absence from the original table was an omission, not an
exclusion.

*What it fixes.* Without this row, ruling (d)'s "plausible but atypical → warn, result non-final"
tier fires on 1.80 — telling an engineer that a value backed by 892 rows of our own datasheet data
produces a non-final result. That is a false positive against the platform's own catalogue.

---

## ADDENDUM (b.3) — NiCd float voltage is RATE-keyed, and the equalize duration is 12 h

*Owner ruling, 2026-08-25.* Ruling (b)'s NiCd row is incomplete: it records one float band where
the vendor publishes two.

EverExceed's *Operating Instruction Manual For Nickel* §3.2.1 charge-rate table:

| Charge rate | V/cell | Duration (h) |
|---|---|---|
| Floating — **low rate** | **1.48–1.50** | uncertain |
| Floating — **medium rate** | **1.42–1.45** | uncertain |
| Balance (equalize) | **1.55–1.60** | **12** |

**NiCd charge voltage is keyed to rate, exactly as ruling (a.2) already keys NiCd *end* voltage to
rate.** Ruling (b) recorded only the medium-rate band, so a **low-rate** installation floated on
that value sits roughly **0.06 V/cell low**.

Ruling (b)'s NiCd row is replaced by:

| Construction | Float V/cell | Equalize V/cell |
|---|---|---|
| NiCd vented pocket plate, **low rate** | **1.48–1.50** | **1.55–1.60, 12 h** |
| NiCd vented pocket plate, **medium rate** | **1.42–1.45** | **1.55–1.60, 12 h** |

No single NiCd float point value may be presented as *the* NiCd float. Any implementation choosing
one must record which rate class it belongs to.

**The 12 h equalize duration** is supplied here; ruling (b) gave NiCd no duration while giving
`max 12 h` for the lead-acid tubular rows.

*Discrepancy flagged, not silently reconciled.* Ruling (b) states a wider NiCd equalize band of
**1.50–1.65**; this manual gives a flat **1.55–1.60** and no wider band. The manual's range is a
subset, so nothing is contradicted, but the outer figures are not from this document. The same
manual independently confirms ruling (c)'s NiCd charger-bus figures: *"1.9V/cell in general, but
2.2V/cell in cold areas."*

---

- **Unresolved and deliberately excluded from this ruling:** the EverExceed OPzS
  block discharge table at 1.67 VPC is a duplicate of its 1.75 VPC table and is
  non-monotonic. It must not be ingested. A vendor query is required and **has not
  been authorised**.

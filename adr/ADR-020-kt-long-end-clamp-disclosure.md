# ADR-020: The Kt Long-End Clamp — Ratify L1, Forbid Extrapolation, Require Disclosure

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-08-25 |
| **Domain** | Architecture |
| **Decision-maker** | Shepherd session, under authority delegated in-session by the owner ("I accept your recommendations… resolving all issues as a senior software engineer would", 2026-08-25) |
| **Adjudicates** | ADR-018 ruling (k), **long end only**. The short end stays open. |
| **Unblocks** | `ieee485-integrity-2026-08` P15, whose brief asserts a ratification ADR-018 expressly refuses |
| **Reversible by** | the owner, at any time, at the cost of one revision |

> **PROVENANCE, STATED PLAINLY.** Unlike ADR-019, this document does **not** record a ruling the
> owner gave. It records one **I** made under delegated authority, from the evidence ADR-016 and
> ADR-018 already landed. It is deliberately the *cheapest reversible* of the three options
> ADR-018 (k.8) enumerates, for exactly that reason. If the owner wants L2 or L3, nothing here
> obstructs it — see §4.

## Context

`ieee485-integrity-2026-08` item **P15** was dispatched as `EBATT-442` on 2026-08-25 and its
spec-author returned **blocked**, correctly, on this ground among others:

> The brief states: *"Envelopes MUST extend past 480; P19 (k) ratifies."* **P19's ADR-018 ruling
> (k) does not ratify it. It expressly refuses, and names P15.**

That reading is right. `ADR-018:559-563` says *"RULING (k): NOT ADJUDICATED HERE. THE OUT-OF-RANGE
RULE IS THE OWNER'S"*, and `:575-578` bars P14 and P15 from assuming. ADR-019 (d) later closed (k)
for out-of-range **inputs** — an EODV below the chemistry minimum, an equalize below float,
non-positive durations — and said nothing about the Kt table's **duration range**. The two are
different questions asked of different code. This ADR closes the second one, at the long end.

### What ships today, measured not assumed

`interpolateFromTable` (`utils-math.ts:40-41`) returns the terminal table value for any input at or
past the last key, so `Kt` is a flat **1.000** for every duration ≥ 480 min. Verified live against
production on 2026-08-25 — a 600-minute VRLA duty cycle:

```
requiredCellCapacity: 150
period 1  timeToEnd 600  ->  Kt 1  |  ktFloorApplied false
complianceNotes mentioning the table end: NONE
warnings: []
```

**The clamp is real, it is silent, and it is not neutral.** ADR-018 (k.7.1) already said so:

> Past 480 min the served `Kt` is a flat `1.0` and `Kt` is a **divisor**, so the clamp
> **overstates required capacity** there — a cost, not an undersizing. **Whether to change that
> number is (k)'s and the owner's. That the customer is told nothing about it is not.**

That sentence is the seam this ADR cuts along.

---

## RULING (m) — L1: keep the clamp, forbid extrapolation, disclose when it bites

Of ADR-018 (k.8)'s three long-end options, **L1 is adopted**:

| # | Option | Adopted? |
|---|---|---|
| **L1** | Keep the clamp and disclose it in `complianceNotes`, as the short-end floor already does | **YES** |
| L2 | Extend the table over the ratified curve (1.0399 @ 600 min, 1.1719 @ 1440 min) | No — see §2 |
| L3 | Refuse durations past the table's last key | No — see §3 |

**Concretely:**

1. `Kt` past 480 min **remains** the terminal table value, 1.000. **No number changes.**
2. **Extrapolating the Kt curve past its last measured key is forbidden**, here and in any
   successor item, unless a future ADR reverses this. That includes "just interpolate against the
   catalogue curve" — see §2.
3. Any duty cycle whose governing period runs at or past the table's last key **must disclose it**,
   in the same channel and with the same fidelity as EBATT-419's sub-hour floor: a boolean on the
   period (the long-end sibling of `ktFloorApplied`) and a `complianceNotes` entry (the sibling of
   `SUB_HOUR_FLOOR_NOTE`), reaching every surface the floor's note reaches.
4. The disclosure must state **which way the clamp errs** — that it holds `Kt` at the 8-hour
   rating basis and therefore **overstates** required capacity past 480 min, per (k.7.1). A note
   that says only "outside the tabulated range" tells a procurement reader nothing actionable.

### 1. Why L1

- **It is the only option that moves no number and no pin.** ADR-018 (k.8)'s own table: L1's
  merged-evidence column is *"None of the pins in (k.9); note-text assertions only"*. L2 and L3
  each move four-to-five committed suites. This ADR therefore ratifies shipped behaviour and adds
  a disclosure; it does not re-price anything a customer has already bought against.
- **`Kt = 1.000` is not invented data.** 480 min is the rating basis — the 8-hour rate the whole
  table is normalised to. Holding it says "no capacity credit beyond the rated basis", which is a
  statement, not an extrapolation.
- **The error direction is safe.** (k.7.1): the clamp overstates required capacity. Erring toward
  a larger battery is a cost; erring toward a smaller one is a defect a customer discovers during
  an outage.
- **It restores symmetry with the short end.** The same interpolator clamps at both ends. The
  short end already discloses (`applySubHourFloor` → `ktFloorApplied` → `SUB_HOUR_FLOOR_NOTE`).
  The long end disclosing nothing is an inconsistency, not a design.

### 2. Why not L2 (extend over the ratified curve)

The catalogue evidence is real — **755 of 2,813 rows sit past 480 min**, and the ratified curve
rises to 1.0399 @ 600 min (n = 182) and 1.1719 @ 1440 min (n = 151). L2 is not wrong on the
physics. It is wrong as a **side effect of an envelope item**, for one reason:

> ADR-018 (k.8) L2: *"Required capacity **falls** past 480 min — `Kt` is a divisor and the extended
> values exceed `1.0`."*

That is a **downward** revision of a shipped procurement number for *every VRLA duty cycle longer
than eight hours* (k.7.1's stated exposure). Moving a sizing number down is the one direction that
converts a modelling choice into a field failure, and it deserves its own item, its own evidence
review and its own owner sign-off — not a line in P15's brief. **L2 remains available and is not
prejudiced by this ADR.** §4 says what it would need.

### 3. Why not L3 (refuse past the last key)

Refusal is the most honest option and the wrong one here.

- `getKtFactor` is the IEEE 485 path's **only** source of `Kt` (ADR-018 `:655-659`), so refusal at
  this layer turns inputs that size today into errors. That is not free, and (k.9) constraint 1
  prices it.
- **The platform serves the affected duty cycles deliberately.** ADR-019 (a) adjudicates a
  **1.90 V/cell solar / daily-cycling** class, and ADR-019 (a) bars 1.67 V/cell *because* long
  run-times are a first-class case. Refusing every duty cycle past eight hours would make the tool
  unusable for the very class the preceding ADR just legislated for.
- Refusal also fails the safety argument in §1: it gives no number where a conservative one is
  available and defensible.

---

## Consequences

- **P15's brief is wrong on this point and must be corrected**, not worked around: *"Envelopes MUST
  extend past 480; P19 (k) ratifies"* is false twice over — (k) refused, and the answer is now L1,
  which is the opposite of extending. The plan revision that splits P15 must strike that line.
- **P15's scope SHRINKS.** The long-end work is no longer "derive and extend an envelope past the
  table"; it is "add a disclosure that mirrors an existing one". That is a small, well-precedented
  change with a working template in `kt-floor-lead-acid.ts`.
- **No baseline pins move.** ADR-018 (k.9)'s six suites, `ieee485-sub-hour-floor.test.ts` and
  `ieee485-floor-notice-surface-guard.test.ts` all stay as they are. The new work adds note-text
  assertions and a surface guard for the new note.
- The **short end** (ADR-018 (k.8) S1/S2/S3) stays open and is untouched by this document.

## 4. What would reverse this

L2 is the live alternative. To adopt it a future ADR would need, at minimum: the per-chemistry
extended curve with each point's own `n` (the standing rule at `ADR-018:469-471`), a decision on
the unfloored chemistries, an explicit acceptance that required capacity falls for every VRLA duty
cycle past eight hours, and the four-to-five suite pin updates ADR-018 (k.8) enumerates. Nothing in
this ADR makes that harder — it makes the interim state honest while it is decided.

## References

- ADR-016 (l), and `:432`, `:618`, `:638` — the ratified curve and its `n` values
- ADR-018 (k), (k.7.1), (k.8), (k.9) — the refusal, the finding, the option tables, the pin cost
- ADR-019 (a), (d) — the duty classes, and out-of-range **inputs** as distinct from this question
- `src/lib/calculations/server/utils-math.ts:40-41` — the clamp
- `src/lib/calculations/server/tables/kt-floor-lead-acid.ts` — the short-end disclosure to mirror
- [ebatt#840](https://github.com/ebatt-ai/ebatt/issues/840) — P15's blocked authoring record

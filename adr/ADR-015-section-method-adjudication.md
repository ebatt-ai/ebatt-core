# ADR-015 — Section Method Adjudication (IEEE 485 §6 walk, negative steps, governing section)

**Status:** Accepted
**Date:** 2026-08-22
**Decision-makers:** Vanya (owner), EBATT-415 pipeline (planner / builder / reviewer)
**Companion documents:**

- [IEEE 485 source material — what each clause establishes](../docs/references/IEEE485-SOURCES.md)
- [EBATT-415 implementation plan (Sprint 1)](../docs/plans/EBATT-415-implementation-plan.md)

> Numbered 015 because 001–014 are taken (`ls adr/` immediately before this file was written; note
> `adr/` already holds two ADR-012s, so check the directory rather than the last number you
> remember). **ADR-017** is also on disk and Accepted. The slug `ADR-015-*` was verified free
> immediately before writing. **ADR-016** (capacity rating / `Kt`) and **ADR-018** (depth of
> discharge) are being authored concurrently and are **not on disk here yet** — nothing below
> assumes either exists.

> **This ADR was authored incrementally across nine dispatches, and it is complete at this commit.**
> The authoring record below is kept rather than deleted: the sprint seams and their three
> re-sequencings are themselves evidence of how the rulings were reached, and Sprint 6b's reviewer
> relied on them. Progress:
>
> | Sprint | Adds | Landed |
> | --- | --- | --- |
> | 1 | front matter, Context, scope boundary, source retrieval, **(f.i)**, the section-omission finding, the §6.4.3 formula-shape ruling | yes |
> | 2a | **(f.ii)** and the vacuity chain | yes |
> | 2b | **(f.iii)**, the separability ruling, the C1/C2 controls | yes |
> | 3–4 | the reference §6.4.2 walk, committed and pinned | yes |
> | 5a | **(f.v)** — which `Kt` source the corrected walk keys | yes |
> | 5b | **(f.iv)** — EBATT-414's rows, and the `#502` / EBATT-396 question | yes |
> | 6a | the **presentation contract**, the **cross-ADR contracts** with ADR-017, three inherited citation repairs | yes |
> | 6b | the §8.A section-method census probe and its CI wiring | yes |
> | 6c | Consequences, References, Status, the `adr/ADR-INDEX.md` row | **yes — this commit** |
>
> **The adjudication is therefore complete at this commit** — every *ruling*, both contracts, the
> committed reference walk, the §8.A probe and the closeout sections are landed, and
> `adr/ADR-INDEX.md` carries the row, so a reader of this commit alone has a finished document.
> Sprint 2 was re-sequenced into 2a
> and 2b because the authored text for both halves measured 232 lines against the program's
> 200-line per-sprint cap, and spec 7.3 forbids thinning a ruling to fit. The seam carries no
> ruling text across it.
>
> **Sprint 5 was re-sequenced the same way**, into **5a** and **5b**, because its authored text
> measured **267** lines against the same cap. **(f.v) lands first**, inverting the order §5 of the
> spec presents them in: D3's governing section differs between the two `Kt` modes, so ratifying a
> corrected figure before the source that decides it is ruled would enter an unjustified number into
> a permanent record. The document's order is unchanged — **(f.iv) is inserted above (f.v)** in 5b.
>
> **Sprint 6 was re-sequenced three ways**, into **6a**, **6b** and **6c**, on measurement rather
> than on estimate. The spec sized Sprint 6's ADR text at ~110 lines and its §8.A probe at ~75;
> the equivalent closeout sections of sibling **ADR-017** measure **183** lines (`:829-1011`) while
> carrying no presentation contract at all, and the two nearest probe precedents
> (`scripts/verify-ieee485-baseline-runtime.ts`, 271 lines;
> `scripts/verify-ebatt-424-provenance-runtime.ts`, 381) spend 56 and 66 lines on their headers
> alone. **No ruling is thinned and no content is dropped; the 200-line cap is not waived.** The
> split costs two dispatches and zero content, and its seams carry no ruling text across them —
> the same two grounds the Sprint 2 and Sprint 5 splits gave.

> **Base — DP-26.** Working branch `iwo/EBATT-415`, base commit **`c78a077d`** (*"(EBATT-430) Make
> §8.A runtime-acceptance seed step fail loudly instead of tee-ing green (#805)"*), which is
> `origin/main` at authoring time. Every `file:line` below was re-read against that tree.

---

## Context

`calculateIEEE485BatterySize` states in its own source that it *"Implements the complete Section 6
duty cycle method."* — verbatim at `src/lib/calculations/server/engine-ieee485.ts:3` and again at
`:285`. It does not, in three respects:

- **(f.i)** every period's capacity-rating factor is keyed to the end of the **whole duty cycle**,
  not to the end of a section;
- **(f.ii)** every **negative** load step is discarded;
- **(f.iii)** the sizing maximum is a **running total over periods**, not a maximum over sections.

`docs/references/IEEE485-SOURCES.md` settles all three as **defects rather than interpretations**.
This ADR records and cites them; **item P11 implements them.** **Every ruling this ADR owes is ruled
as of this commit** — (f.i), the §6.4.3 formula-shape ruling, (f.ii), (f.iii), (f.iv) and (f.v) — and
so is everything that is not a ruling: both contracts, the §8.A probe, the Consequences, References
and Status sections and the `adr/ADR-INDEX.md` row. **The document is finished.** What stays open
stays open *by ruling* — the shipped `Kt` values are ADR-016's and the implementation is P11's — not
because a section is missing; see [What this ADR does not
rule](#what-this-adr-does-not-rule).

**The false conformance claim survives in source comments, not in the paid deliverable.** EBATT-424
already replaced the customer-facing wording: `IEEE485_METHOD_NOTE`
(`src/lib/calculations/shared/constants-public.ts:291-292`) now reads `"Method: IEEE Std 485-2020
§6 duty-cycle method."` — an attribution of the method that was run, not an assertion of
conformance. This ADR rules on the **code** claim at `:3` and `:285`, and does not re-report the
remediated half as live.

**On magnitude.** The oversizing ratios **2.00× / 8.29× / 9.27×** attributed to D1 / D2 / D3 in this
program's briefs and in issue **#697** are **issue-supplied and are not reproduced anywhere in this
repository.** No sentence here calls them *measured*. (f.iv) below now reports what the committed
walk actually returns, and it is **not** those three numbers — see the ratio paragraph there before
quoting any multiplier from this program's briefs.

### Scope boundary — this ADR rules, it does not implement

**No sentence in this document instructs an edit to any file under `src/`.** Every code reference
below cites what the code does today, so that **P11** (which implements this ADR) and **P09** (which
reads it) have an unambiguous target. Changing the engine is their work: **the sprint that wrote
this document changed zero runtime bytes**; its diff is this file and the implementation plan. The
pins in `ieee485-duty-cycle-shapes.test.ts`, `ieee485-characterization.test.ts`,
`ieee485-characterization-matrix.test.ts` and `ieee485-momentary-regression.test.ts` are
**ratified, not moved**; P11 moves them.

### Source retrieval — where the clause text comes from

IEEE Std 485-2020 is **licensed to a single named user**, is gitignored (`docs/IEEE485_Standard/`),
and must never be opened, committed or quoted at length. No claim here is taken from the standard
directly. The citable artifact is in this repository:

```text
docs/references/IEEE485-SOURCES.md   — 112 lines, in the working tree
```

It is on `origin/main`, merged by **PR #719** as commit **`9a8da89f`** (*"docs(ieee485): record what
IEEE Std 485-2020 establishes, clause by clause"*). The program tracked its retrieval as **DP-42**;
that is **resolved** — read the file directly (`git show 12454e6e:…` is a fallback only for a
checkout predating the merge). Every clause claim below is only as strong as that findings file: if
it cannot be retrieved, **stop** — an invented clause number wearing a citation format is this
program's most expensive failure mode.

> **Anchor discipline, and one trap.** The findings file's own **engine** line references are
> **stale**: it cites `engine-ieee485.ts:91` (at its `:23`), `:127-132` (at its `:33`) and `:268`
> (at its `:95`), where the live anchors at `c78a077d` are **`:128`**, **`:171-176`** and **`:336`**
> (`const cellsInSeries = Math.ceil(voltage / cellVoltage);`). Cite the findings file for **clause
> text** and the live engine for **anchors**; never copy its line numbers.

### Terminology

- **Period `P`** — an interval of constant load from `buildDutyCyclePeriods`. **Unchanged here.**
- **Section `S`** — the first `S` periods taken together as one candidate sizing case; `F_S` is its
  uncorrected cell size. **The engine has no concept of a section today** — that absence is the
  substance of (f.i) and (f.iii).
- **Governing section `S*`** — the `argmax` over sections; `worstCasePeriod` becomes it under a
  corrected method, meaningful for the first time.
- **Capacity fraction** — the dimensionless `C(t)/C_rated` reading of the shipped table that makes
  the per-period formula shape sound (see the §6.4.3 ruling below).

---

## Ruling (f.i) — `t` is per (period, section), not per duty cycle

### What §6.4.2 prescribes

From `docs/references/IEEE485-SOURCES.md:21`, the equation pair:

> `F_S = Σ(P=1..S) [A_P − A_(P−1)] / C_t`, and `F = max(S=1..N) F_S`.

and, at `:22`, the definition that decides this ruling:

> **`t` is "the time in minutes from the beginning of period P through the end of Section S."**

The same bullet states the consequence (`:23-24`): *"Not time to the end of the whole duty cycle."*
`t` is therefore indexed by a **pair** — the period `P` whose load step is weighted, and the section
`S` being evaluated — so `N` periods yield up to `N(N+1)/2` distinct values of `t`, one per `(P, S)`
with `P ≤ S`.

### What the engine computes

`engine-ieee485.ts:128`, quoted verbatim:

```typescript
    const timeToEnd = totalDuration - periodStart;
```

`totalDuration` is the length of the **whole duty cycle**. The value is computed **once per period**
in `buildDutyCyclePeriods` and stored as `timeToEnd`; it is then the only time term downstream —
consumed at `:172-173` as `(period.loadChange * period.timeToEnd) / 60 / period.Kt`, and selecting
`Kt` at `:131-134`.

**The engine's `timeToEnd` is `end(N) − start(P)`. The standard's `t` is `end(S) − start(P)`.** The
two coincide **only at `S = N`** — the single section running to the end of the duty cycle. For
every other section the engine has no value at all, because it never evaluates one.

### RULING

> **RULING: DEFECT.** `engine-ieee485.ts:128` computes a time to the end of the **duty cycle** where
> §6.4.2 requires a time to the end of the **section**. This is not an interpretation of an
> ambiguous clause: the findings file records the clause's own words, and they name Section S
> explicitly. The engine evaluates exactly one of the `N` sections §6.4.2 requires — the last — and
> keys every period to it.

The word is **defect**, not *discrepancy*: there is only one defensible reading here.

### The section-omission rule — why every historically checked case passed

`IEEE485-SOURCES.md:25-27` records a second half of §6.4.2 that explains the failure distribution.
It is **stated once, here**; Sprint 2 cites this section rather than repeating it:

> Section-omission rule: if period `P+1`'s current exceeds period `P`'s, section `S=P` may be
> omitted. This is valid **only for increasing profiles** — which is exactly why every historically
> checked flat/increasing case passed while decreasing profiles oversize.

Read against (f.i): on a flat or increasing profile the omission rule discards every section but the
last, so evaluating only `S = N` is **correct by coincidence**. On a decreasing profile it does not
apply, the governing section is an **earlier** one, and `S = N` returns a number the standard does
not sanction. That is why EBATT-414's flat and increasing rows are genuine **controls**, and it
converts the finding into **"we can say why every historically checked case passed"**.

---

## The formula shape is sound — §6.4.3

This ruling **bounds the fix**, and lands in the same commit as (f.i) deliberately. Read alone, "the
`t` is a confirmed defect" authorises an engine rewrite. It does not.

`IEEE485-SOURCES.md:48-51`:

> Note: the engine's dimensionless table with `ΔA × (t/60) / Kt_shipped` is algebraically
> equivalent to `ΔA × K_t` **if** the shipped value is a capacity fraction `C(t)/C_rated`.
> The per-period formula shape is therefore sound; the defects are the `t` used, the
> discarded negatives, and the values themselves.

The clause's own definitions support the equivalence: `K_t` is the ratio of rated Ah capacity to the
amperes the cell supplies for `t` minutes, and `C_t = 1/K_t`, *"so `F = max Σ [A_P − A_(P−1)] K_t`"*
(`IEEE485-SOURCES.md:43-44`). Under the capacity-fraction reading the engine's
`(loadChange × timeToEnd / 60) / Kt` at `engine-ieee485.ts:172-173` is that same product.

> **RULING: THE PER-PERIOD FORMULA SHAPE IS SOUND.** The term structure at
> `engine-ieee485.ts:172-173` is not a defect and must not be replaced. The fix is bounded to
> **three** things:
>
> 1. **the `t` used** — ruled a defect in (f.i) above;
> 2. **the discarded negatives** — Sprint 2's ruling (f.ii);
> 3. **the values themselves** — the shipped `Kt` table's provenance and correctness, which are
>    **ADR-016's**, not this ADR's. Nothing here rules on a table value.
>
> An implementer who reads three confirmed defects and concludes the engine must be rewritten has
> over-read this document. Items 1 and 2 change *which numbers enter the sum*; the sum stands.

**One consequence, recorded rather than ruled.** Whether the shipped values *are* capacity fractions
is exactly ADR-016's question. If it rules otherwise this ruling's premise moves; **(f.i)'s does
not**, resting on the definition of `t`, which no table value can affect.

---

## Ruling (f.ii) — negative ΔA belong in the sum, in their own subcolumns

### What §6.5 prescribes

From `docs/references/IEEE485-SOURCES.md:31-34`, quoted verbatim:

> - Step (c): *"Record whether the changes are positive or negative."*
>   Step (f): *"Note the separate subcolumns for positive and negative values."*
>   The method has **dedicated columns for negative ΔA**. `engine-ieee485.ts:127-132`
>   zeroes them. **Defect confirmed — this is a direct violation, not an interpretation.**

Two things follow from the clause text, and both are stronger than a general appeal to sign
convention. First, the worksheet **requires the sign to be recorded** — step (c) is an instruction,
not an observation that a change may happen to be negative. Second, the worksheet **allocates
storage** for it: step (f)'s separate subcolumns exist so a negative ΔA is carried through the
worksheet rather than dropped where it is measured. A method that discards negatives is not a
shorter version of §6.5; it is a method §6.5 does not describe.

> **Anchor trap — the engine line inside that quotation is stale.** The findings file's `:33` cites
> `engine-ieee485.ts:127-132`; the live anchor at `c78a077d` is **`:171-176`** (the file is 380 lines
> today). The quotation is reproduced **unaltered** because it is the citable clause record and this
> ADR does not edit it. Every engine anchor in this ADR's own prose is the live one, per the
> anchor-discipline note above.

### What the engine computes

`engine-ieee485.ts:171-176`, quoted verbatim:

```typescript
    if (period.loadChange > 0) {
      period.cellSizeContribution =
        (period.loadChange * period.timeToEnd) / 60 / period.Kt;
    } else {
      period.cellSizeContribution = 0;
    }
```

The guard is `> 0`, so every non-positive load change takes the `else` branch at `:175` and is
assigned a contribution of exactly `0`. There is no negative subcolumn, no second accumulator, and no
record that a term was dropped — the discarded value is not retained anywhere on the period. The term
§6.5 requires to be carried with its sign is not carried with the wrong sign, nor rounded away, nor
deferred: it is **replaced by zero** before it reaches the sum at `:178`.

### RULING

> **RULING: DIRECT VIOLATION.** `engine-ieee485.ts:171-176` zeroes every non-positive load change
> where §6.5 steps (c) and (f) require the sign to be recorded and carried in dedicated subcolumns.
> The findings file rules this **"a direct violation, not an interpretation"**, and this ADR adopts
> that strength verbatim rather than the hedged framing the program used before DP-42 resolved.

The wording is deliberate and differs from (f.i)'s. (f.i) is a **defect** because the engine computes
a defensible quantity that is the wrong one for the clause. (f.ii) is a **violation** because the
clause names the storage the method requires and the engine provides none. There is no reading of
§6.5 under which a discarded negative is conformant.

---

## The vacuity chain — why (f.ii) hides (f.iii) from every existing test

(f.ii) and (f.iii) are separable defects (see the separability ruling below), but they are not
independently **observable** today: zeroing the negatives makes the running maximum **vacuous**. The
chain is three links, each anchored in the live engine.

**Link 1 — negatives are zeroed.** `engine-ieee485.ts:171-176`, quoted above; the `else` branch at
`:175` assigns `period.cellSizeContribution = 0`.

**Link 2 — the accumulator is therefore monotonic non-decreasing.** `engine-ieee485.ts:178`, quoted
verbatim:

```typescript
    cumulativeCellSize += period.cellSizeContribution;
```

Every addend is the output of link 1, so every addend is `≥ 0`, and `cumulativeCellSize` can never
fall.

**Link 3 — so the running maximum never advances past period 1.** `engine-ieee485.ts:181-184`, quoted
verbatim:

```typescript
    if (cumulativeCellSize > maxCumulativeCellSize) {
      maxCumulativeCellSize = cumulativeCellSize;
      worstCasePeriod = index + 1;
    }
```

The mechanism must be stated precisely, because the **strictness** is what closes the argument. On a
purely decreasing profile every period after the first contributes exactly `0`, so from period 2
onward `cumulativeCellSize` is **equal to** `maxCumulativeCellSize` — not less than it. The
comparison is a **strict `>`**, so equality does not enter the branch, `maxCumulativeCellSize` is not
rewritten, and `worstCasePeriod` keeps the value assigned on the first iteration: `1`. Saying the
cumulative total "never exceeds" the maximum would be true but would not explain the outcome; the
operative fact is that it **reaches and then ties** it, and the code tests `>`.

### The signature is already asserted in this repository

EBATT-414 pins exactly that signature.
`src/__tests__/calculations/ieee485-duty-cycle-shapes.test.ts:91-99`, quoted verbatim:

```typescript
function expectVacuousAfterFirst(r: IEEE485Result): void {
  // engine-ieee485.ts:127-131 zeroes any non-positive load change, so the
  // running max at :137-140 never advances past period 1.
  expect(r.worstCasePeriod).toBe(1);
  for (const p of r.periods.slice(1)) {
    expect(p.cellSizeContribution).toBe(0);
    expect(p.loadChange).toBeLessThan(0);
  }
}
```

The helper asserts all three links as one observable signature — `worstCasePeriod === 1`, every later
period's contribution exactly `0`, and every later `loadChange` strictly negative — and it is applied
to D1 (`:112`), D2 (`:127`) and D3 (`:138`). **The vacuity is therefore not this ADR's inference; it
is a committed, passing assertion.** That is the strongest form this claim can take: the rulings
above adjudicate, but this one is already pinned by a test that fails if the engine stops behaving
this way.

> **Second anchor trap, recorded so a later reader does not "correct" this ADR to match it.** The
> helper's own comment cites `engine-ieee485.ts:127-131` and `:137-140`. Both are **stale**; the live
> anchors are **`:171-176`** and **`:181-184`**, which is what this ADR's prose uses. The comment is
> reproduced above only because the quotation is verbatim. **The test is not edited to repair it** —
> EBATT-415 ratifies these pins rather than moving them, and a documentation item that edited a
> ratified test to tidy a comment would be doing P11's work without P11's evidence.

---

## Ruling (f.iii) — `F` is a maximum over sections, not a running total

### What §6.4.2 prescribes

The equation pair quoted for (f.i) above, from `IEEE485-SOURCES.md:21`. The operative half here is
the second:

> `F = max(S=1..N) F_S`

The index of the maximum is `S`, the **section**. Each `F_S` is itself a complete sum over the periods
`P ≤ S`. The maximum therefore ranges over `N` **independently computed candidate sizes**, and `F` is
the largest of them.

### What the engine computes

`engine-ieee485.ts:181-184`, quoted above, maximises `cumulativeCellSize` — a **running total of
per-period contributions within the single section the engine evaluates**. Both are "a maximum of a
sum", which is why the substitution has survived unexamined, but they are not the same object: the
engine's candidates are **prefixes of one section's sum**, while §6.4.2's candidates are **whole
sections**, each with its own `t` per period.

### RULING

> **RULING: DEFECT.** `engine-ieee485.ts:181-184` maximises a running total over periods where
> §6.4.2 requires a maximum over sections. As the Terminology above states, **the engine has no
> concept of a section**, so it computes no `F_S` for any `S < N` and has nothing to maximise over.
> `worstCasePeriod` is consequently the index of a prefix, not a governing section `S*`.

### Why this is not (f.ii) restated, and why a single accumulator cannot be patched

Under a correct `t` per (f.i), `t = end(S) − start(P)` depends on **both** indices. So when `S`
advances, **every** term of `F_S` changes — not only the newly added one — because each period's `t`,
and therefore its `Kt`, is re-keyed to the new section end. `F_S` is therefore **not** `F_(S−1)` plus
one new term. A single running accumulator can compute a prefix sum; it **cannot** compute
`max_S F_S` under **any** handling of negatives, because the quantity it would have to accumulate is
rebuilt from scratch at each `S`.

The correct evaluation is an `O(N²)` double loop over `(S, P)` pairs with `P ≤ S` — `N` sections, each
summing up to `N` terms. That is the shape the reference walk of Sprints 3–4 takes: per-section
results, each carrying its own per-period steps. It is a nested walk, not a patched loop.

**Separability.** (f.ii) and (f.iii) mask each other, and the masking is asymmetric:

- Fixing **only (f.ii)** makes the running maximum **non-vacuous**: negative terms enter the sum, the
  cumulative total can fall and then rise, so the strict `>` at `:181-184` can fire on a later period
  and `worstCasePeriod` can move past `1`.
- The result is **still wrong**. Those prefix sums remain keyed to `end(N)` per (f.i), so they are not
  `F_S` for any `S < N`. **Non-vacuous is not correct.**

An implementer who fixes (f.ii) alone and sees `worstCasePeriod` begin to move has produced a **more
convincing wrong answer**, not a right one — and has destroyed the signature `expectVacuousAfterFirst`
uses to detect the defect at all. The rulings are one fix, not three independent ones.

---

## The controls — what demonstrates the section-omission rule in this repository

The section-omission rule is stated **once**, under (f.i) above (*"The section-omission rule — why
every historically checked case passed"*), and is **cited here rather than repeated**. What this
sprint adds is what that ruling could not carry until (f.ii) and (f.iii) were ruled: the two in-repo
rows that **demonstrate** the failure distribution rather than explain it.

Both are in `src/__tests__/calculations/ieee485-duty-cycle-shapes.test.ts`, whose header states the
contract at `:16`: *"C1 (flat) and C2 (increasing) are **CONTROLS: P11 must leave them
unchanged.**"*

| Row | Profile | Pinned `requiredCellCapacity` | Anchors | Why it passes today |
|---|---|---|---|---|
| **C1** | flat — 2.4 kW held 480 min | `575` | `:141` case, `:150` assertion | One period; no negative step to discard, one section |
| **C2** | increasing — 0.48 → 2.4 → 4.8 kW | `954` | `:154` case, `:168` assertion | Every load change positive, so nothing is zeroed and `worstCasePeriod` is **genuine rather than vacuous** — the test says so at `:157-158` and pins it to `3` at `:169` |

Read against the section-omission rule: on C1 and C2 the rule discards every section but the last, so
the engine's single-section evaluation is **correct by coincidence** and its running maximum ranges
over the only candidates that survive. Neither control exercises (f.ii) or (f.iii) at all — which is
why neither carries `expectVacuousAfterFirst`, while all three D-rows do.

> **RULING: C1 AND C2 ARE RATIFIED UNCHANGED BY THIS ADR.** A corrected section walk must reproduce
> `575` and `954`. If it does not, **the walk is wrong, not the pins.** These are the rows a correct
> method cannot move, and they are the reference walk's strongest non-vacuity guard when Sprint 4
> pins it. That P15 later re-derives the shipped `Kt` table these rows read is `#705`'s question and
> ADR-016's, not this ADR's; nothing here rules on a table value.

**No corrected D-row figure appeared in the commit that wrote the paragraph above, and none could:**
the reference walk had not landed. It has now — Sprints 3 and 4 committed and pinned it — and
**(f.iv)** below reads it.

---

## Ruling (f.iv) — EBATT-414's rows, ratified or corrected against the committed walk

### The artifact this ruling reads, and the only one it may read

`docs/architecture-status/EBATT-415-section-walk.md`, recorded at commit `722378bb` on this branch
against tree `d47c3caa`, from `scripts/audit/EBATT-415-section-walk.ts` @ `d12eaa53`, regenerable offline with
`npm run audit:section-walk` (exit `0`, *"Controls reproduced."*) and falsified by
`src/__tests__/scripts/ieee485-section-walk.test.ts`. **Every figure below is quoted from that
record by path.** This ADR cites the record, never the script, and states **no figure the record
does not contain** — including no derived ratio the record does not itself compute.

### C1, C2 and L1 — ratified unchanged

The walk reproduces all three control pins exactly:

| Row | Pinned `requiredCellCapacity` | Anchors | Walk `F` | Walk `S*` | Walk `requiredCellCapacityAh` |
|---|---|---|---|---|---|
| **C1** flat | `575` | `:141` case, `:150` assertion | `400.000000` | `S=1` | `575` |
| **C2** increasing | `954` | `:154` case, `:168-169` | `663.177675` | `S=3` | `954` |
| **L1** 1440 min | `1725` | `:193` case, `:208` assertion | `1200.000000` | `S=1` | `1725` |

All in `src/__tests__/calculations/ieee485-duty-cycle-shapes.test.ts`. All three are **mode-invariant**
under (f.v) — no step falls below the 60-minute boundary, so the sub-hour floor cannot engage.

> **RULING: C1, C2 AND L1 ARE RATIFIED UNCHANGED.** The Sprint 2b ruling on C1 and C2 stands, now
> against a committed derivation rather than an argument, and **L1 joins them.** A corrected
> implementation must reproduce `575`, `954` and `1725`. **If P11 moves any of these three, the
> implementation is wrong, not the pin.**

L1 needs one sentence of its own. Its high clamp at 1440 minutes is **`#705`'s and ADR-016's**
question, not this ADR's, and the section method leaves it alone for a structural reason rather
than by exemption: a single-period duty cycle has exactly **one** section, so `t = end(S) − start(P)`
and `timeToEnd` coincide, and the pin at `:204` (`expect(r.periods[0].timeToEnd).toBe(1440)`) is
untouched by (f.i). The clamp is still wrong; it is wrong somewhere else.

### D1, D2, D3 — corrected, and P11's to move

| Row | Pinned `uncorrectedCellSize` | Pinned `requiredCellCapacity` | Walk `F` | Governing `S*` | Walk `requiredCellCapacityAh` |
|---|---|---|---|---|---|
| **D1** | `800.0` (`:110`) | `1150` (`:111`) | `400.812078` | `S=2` | `577` |
| **D2** | `480.0` (`:125`) | `690` (`:126`) | `57.889450` | `S=3` | `84` |
| **D3** | `1600.0` (`:136`) | `2300` (`:137`) | **`338.409475`** | **`S=1`** | **`487`** |

**Compare like with like.** `F` is the walk's `uncorrectedAh`, which is `uncorrectedCellSize` — the
`:110` / `:125` / `:136` column — **not** `requiredCellCapacity`, which is `F` after ×1.25 aging and
×1.15 margin (`800 × 1.4375 = 1150`). Read against the wrong column, "`F` is smaller" is true of
today's defective engine and asserts nothing.

**D3's row is the `"floored"` column, and that is a ruling, not a preference.** The walk reports two
complete `Kt` modes because (f.v) was unruled when it ran. D1 and D2 are mode-invariant in `F` —
their `S=1` does take the floor but starts far too low to overtake their governing sections — so
**only D3 turns on (f.v)**. Under `"table"` the record gives D3 `172.648039` / `S=2` / `249`; under
`"floored"`, `338.409475` / `S=1` / `487`. (f.v) below rules the floored source, so the table above
is the binding one. Both columns are in the record; this ADR says which is the ADR's.

> **RULING: THE THREE D-ROWS ARE CORRECTED, AND THEY ARE P11'S TO MOVE, NOT THIS ADR'S.** Each row's
> corrected `F` is **strictly less** than its pinned `uncorrectedCellSize`, and each has an
> identified governing section — `S=2`, `S=3`, `S=1`. The pins at `:110`–`:111`, `:125`–`:126` and
> `:136`–`:137` remain **exactly as they stand on `main`**: this ADR's diff changes no `expect(...)`
> in this repository, and P11 re-pins them when it implements (f.i)–(f.iii). Their headers already
> say `KNOWN-WRONG, PENDING P11 (#697)`; this ruling supplies the number that comment promises.

**Why this ratification is not circular.** A walk that reproduced defect (f.ii) — zeroing negative
ΔA — would have returned each governing section's **first-period term unchanged**, and the record
prints those terms: `800.000000` (D1), `480.000000` (D2 at `S=3`), `1600.000000` (D3 at `S=2`).
Those are *precisely* the three values pinned at `:110`, `:125` and `:136`. The walk instead carries
the negative terms — `−399.187922` (D1), `−316.751350` and `−105.359200` (D2), `−1427.351961` (D3 at
`S=2`) — and lands elsewhere. That the defective arithmetic reproduces today's pins **exactly** is
what makes the corrected arithmetic's disagreement with them evidence rather than assertion.

**On magnitude, again.** The record's oversizing table (`1.99× / 8.21× / 9.24×`) is **that walk's
own**, computed in `"table"` mode, and the record states plainly that its residual difference from
#697's `2.00× / 8.29× / 9.27×` is **unexplained**. This ADR therefore ratifies the **rows and the
direction**, not a multiplier — and states **no ratio at all for D3**, because the ruled `"floored"`
source gives D3 a different corrected capacity (`487`, not `249`) and **no committed artifact
computes that ratio.** Anyone quoting `9.24×` or `9.27×` for D3 after this ruling is quoting the
wrong column or the wrong document.

### The `#502` / EBATT-396 question — did that item patch a symptom at the input layer?

Read this dispatch from `#502` itself (state: **CLOSED**), not from a summary of it. The report: the
AI Assistant returned **2,771 Ah** where the deterministic calculator returned **176 Ah** for the
same inputs — 110 V, VRLA, 25 °C, margin 1.15, aging 1.25, 1,500 W continuous over 480 min, and a
25 kW / 1 min momentary pulse. EBATT-396 shipped a deterministic converter,
`buildDutyCycleFromSummary` (`src/lib/calculations/shared/duty-cycle-builder.ts:53`), called from
the AI tool at `src/lib/ai/tools/calculation-tools.ts:113`; the tool no longer accepts a
model-authored `loads[]` (`src/__tests__/ai/calculation-tools.test.ts:42`).

> **RULING: YES — AND EBATT-396 WAS RIGHT TO DO SO.** EBATT-396 fixed a **real** input-layer defect:
> the model was freehanding duty-cycle timing and placing a 1-minute pulse across the whole
> discharge. That defect existed independently of this ADR and its fix is **ratified, not reopened.**
> But the **15.7× magnitude** was manufactured by **(f.ii)** and **(f.iii)**, not by the misplacement,
> and moving the input off the shape that exposes them removed the **exposure**, not the defect.

The issue's own arithmetic is the proof, and it is the defect signature verbatim — `#502`, *Root
cause hypothesis*: `240.9 A × 8 h = 1,927.2 Ah`, then `× 1.25 × 1.15 = 2,770.95 ≈ 2,771`. That is a
**first-period term carried alone across the whole cycle**: `t` keyed to the end of the duty cycle
rather than the section (f.i), the subsequent drop to 13.6 A discarded because it is a **negative**
load change (`engine-ieee485.ts:171-176`, f.ii), and a running maximum that never advances past
`S=1` (`:181-184`, f.iii). Placing the pulse at the **end** makes every load change **positive** —
so nothing is left to discard, and the result is *correct by coincidence* under the section-omission
rule, the same class as C1 and C2. **The engine did not get the 176 Ah case right; it got a case
right that the defects cannot reach.**

Three consequences, stated so P11 cannot mistake them:

1. **EBATT-396's pins are ratified.** For the corrected end-pulse scenario every load change is
   positive, so `S = N` governs and the corrected method should **not** move `EXPECTED_CAPACITY_AH`.
2. **The 2,771 Ah assertion at `:97` is a live characterization of the defects this ADR rules**, not
   merely a pulse-placement guard. That case (`:81`, *"still reproduces 2,771 Ah when the momentary
   load sits at t=0"*) hand-builds the buggy `loads` and asserts the engine still returns `2771`.
   **Under a corrected engine it will not** — section `S=2` carries the negative step. P11 **must**
   expect that assertion to move and **must not** read its movement as a `#502` regression; the
   sibling `expect(...).not.toBe(REGRESSION_VALUE_AH)` at `:66` stays true a fortiori. Re-pinning it
   is P11's; naming it here is this ADR's, so the movement is anticipated rather than discovered.
3. **The evidence has moved since the question was framed** — next paragraph.

### The pin is 198 Ah, not 176 Ah

This program's brief and P11's summary both state that the momentary test's **176 Ah** assertion
"MUST still pass unchanged". **Verified stale at the base commit.** In
`src/__tests__/calculations/ieee485-momentary-regression.test.ts`: `EXPECTED_CAPACITY_AH = 198` at
`:51`, asserted at `:65`; `REGRESSION_VALUE_AH = 2771` at `:36`, asserted at `:97`. **EBATT-419
moved it, and the test's own header says why** (`:43-45`): the pulse sits at `t = 479..480`, so its
`timeToEnd` is 1 min, and the provisional sub-hour VRLA floor caps its `Kt` from `0.287` to `0.1336`,
raising the sized capacity.

> **RULING: `176` IS `#502`'S PDF FIGURE AND IS SUPERSEDED IN THIS REPOSITORY. THE PIN IS `198`.**
> An adjudication of `#502` written against `176` adjudicates a number no test asserts. P11 diffs
> against **`198`** at `:51`, and against `2771` at `:36` for the buggy path.

This also settles a claim that would otherwise have survived into P11's work: the test header at
`:42` records that with the pulse at `t=0` **every period is keyed ≥ 60 min**, so the floor does
**not** participate in the `2771` figure. The `2,771 Ah` is a pure (f.ii)/(f.iii) artifact with no
EBATT-419 component — which is exactly why the ruling above can attribute it to this ADR's defects
without waiting for ADR-016.

---

## Ruling (f.v) — the corrected walk keys the shipped `Kt` accessor; it does not choose a table

### Why the question exists at all

Under today's engine, `timeToEnd` is `end(N) − start(P)`, so **early** periods of a long cycle are
keyed at ≥ 60 min and EBATT-419's sub-hour floor never engages for them. Under (f.i), section `S`
keys period `P` at `t = end(S) − start(P)`, which for early sections is **small** — so a corrected
walk reaches the floor on sections the engine never evaluates. The record measures it: at D3's
`S=1`, `t = 30` min, the floor returns `0.2955` against the shipped table's `0.7110`, and `F_1`
rises from `140.646976` to `338.409475` — past `S=2`'s mode-invariant `172.648039`. **The Kt source
changes which section governs.** That is not a decoration on a corrected figure; it is a different
answer, and it did not exist as a question before EBATT-419 merged.

### RULING

> **RULING: THE FLOORED SOURCE — because this ADR rules the *argument*, not the *function*.** The
> corrected section walk calls **the same `Kt` accessor the engine calls today**, substituting the
> section-scoped `t` of (f.i) for `timeToEnd`. That accessor applies EBATT-419's sub-hour floor.
> **This ADR selects no table and no floor; it selects the key.** Every figure ratified in (f.iv) is
> the `"floored"` column for that reason.

Three reasons, in the order that decides it:

1. **Bypassing the floor would un-ship EBATT-419.** The floor exists to cap `Kt` for periods with
   less than an hour remaining. A section walk keyed on the raw table would evaluate exactly those
   short-`t` sections **with the floor removed** — a silent safety regression delivered by a document
   whose stated scope is "we changed `t`". The one place a raw-table ruling is most consequential is
   the one place the floor was added to protect.
2. **What `Kt(t)` *equals* is `#705`'s and ADR-016's question.** An ADR-015 that named a table would
   rule on a table value in the one document that repeatedly disclaims doing so — including in its
   own C1/C2/L1 ratification in (f.iv) above.
3. **Provisionality is then inherited by reference, which is the only form of it this ADR accepts.**
   The floor is **explicitly provisional pending ADR-016, and P15 supersedes it**; a ruling that
   bound the section method to it *by value* — by copying a table or a floored figure into a
   prescription — would inherit that provisionality permanently and have to be reopened when ADR-016
   lands. Binding to the **accessor** means the section method's answers move with ADR-016's ruling
   automatically, and **ADR-015 needs no amendment.** The corrected D-row figures in (f.iv) are
   consequently as provisional as the floor is: they are what the *current* accessor returns, which
   is what P11 must reproduce, and ADR-016 may move D3 again.

### `SUB_HOUR_FLOOR_NOTE` — the customer-facing sentence does not survive (f.i) intact

`SUB_HOUR_FLOOR_NOTE` (`src/lib/calculations/server/tables/kt-floor-lead-acid.ts:155`, emitted at
`engine-ieee485.ts:276-277`) tells the customer the floor applies *"for VRLA duty cycle periods with
less than 60 minutes remaining to the end of discharge"*. The module documents that phrasing
deliberately at `:148-153`: the condition is stated **per period** because `buildDutyCyclePeriods`
keys each period on `timeToEnd = totalDuration − periodStart`, and saying *"duty cycles under 60
minutes"* would tell an eight-hour customer something false about their own input.

**(f.i) changes what that sentence refers to.** Under a corrected walk a period has up to `N` values
of `t`, one per section, and *"remaining to the end of discharge"* is no longer the key that decides
whether the floor fires — *"remaining to the end of the section being evaluated"* is, and that is
not a quantity in the customer's input at all.

> **RULING: THE SENTENCE DOES NOT STILL READ CORRECTLY UNDER A CORRECTED WALK, AND THIS ADR HANDS IT
> TO P11 EXPLICITLY RATHER THAN LEAVING IT IMPLIED.** Shipping the corrected method with this note
> unchanged is a **fresh violation of the Claim ↔ Effect Parity review gate**
> (`.claude/rules/quality-gates.md:48-49` — *"A tool result, AI tool description, or user-facing
> string must not assert an action the code did not perform."*, under the heading
> `## Claim ↔ Effect Parity (review gate)` at `:46`), and P09 should reject it as one. **Deleting
> the note is equally wrong**: it discloses a provisional floor that still fires, on more periods
> than before. **This ADR prescribes no replacement literal** — the wording is P11's to author and
> P09's to review; **the cross-ADR contracts section below** records which `complianceNotes` entry
> this ADR owns and why prescribing a string would contradict a merged pin.

### `ktFloorApplied` and `subHourFloorApplied` — the flags, and the relationship between them

Verbatim at the base commit:

- **`ktFloorApplied: boolean`** — `src/lib/calculations/shared/types.ts:32`, **per period**,
  documented at `:27-31` as *"true when this period's `Kt` was capped by the sub-hour VRLA
  conservative floor"*.
- **`subHourFloorApplied: boolean`** — `types.ts:74`, a **result-root** boolean, documented at
  `:70-73` as *"true when at least one period's `Kt` was capped"*.
- The relationship, `engine-ieee485.ts:319`, quoted exactly:

```typescript
  const subHourFloorApplied = periods.some((p) => p.ktFloorApplied);
```

> **RULING: THE ROOT BOOLEAN IS A DISJUNCTION OVER THE PER-PERIOD FLAGS, AND P11 MUST PRESERVE THAT
> RELATIONSHIP.** `ktFloorApplied` is the **per-period** flag and must stay per period. Because a
> corrected walk evaluates each period in up to `N` sections, its value is otherwise ambiguous, so
> this ADR fixes it: **it reports whether that period's `Kt` was capped in the governing section
> `S*`** — the section that actually determined the answer, and the one the presentation surfaces
> describe. `subHourFloorApplied` must then remain exactly `periods.some(...)` **of those values**.
> It must **not** be recomputed as "the floor fired on some `(P, S)` pair", which would set the root
> flag — and emit `SUB_HOUR_FLOOR_NOTE` at `engine-ieee485.ts:276-277` — for a capping the customer
> cannot find in any period of the result they are shown. **P11 must not repurpose either flag to
> per-section.**

> **Amendment, 2026-12-13 (owner; ebatt#3251, EBATT-986).** `subHourFloorApplied` is now true only
> when the envelope tier capped a period's `Kt`. A period governed by a datasheet `Kt` sets
> `datasheetKtApplied` instead. The two together still equal `periods.some((p) => p.ktFloorApplied)`,
> and both are still read from the governing section `S*` only, never from a `(P, S)` pair.

> **Anchor and terminology correction, recorded so it cannot propagate.** An earlier revision of
> this program's guidance called **`subHourFloorApplied`** the per-period flag and placed
> `ktFloorApplied` at `types.ts:33`. Both are wrong: `ktFloorApplied` is the per-period flag and sits
> at **`:32`**; `subHourFloorApplied` is the **root** boolean at `:74` and is per **result**. Writing
> the inverted claim into the clause meant to stop P11 repurposing these fields would have recorded
> a false property of a named field in an accepted ADR — the failure mode this document exists to
> prevent.

---

## The presentation contract — what the six fields and four captions must mean under a governing section

Today `worstCasePeriod` is the argmax of a **running total over periods** and every period's
`timeToEnd` is keyed to the end of the whole duty cycle, `end(N)`. Under **(f.i)**, **(f.ii)** and
**(f.iii)** the sizing answer becomes `F = max_S F_S`, attained at a **governing section** `S*`.
Every number the calculator shows a customer is derived from the old reading. This section rules
what each must **mean** once the walk is corrected. It rules meanings, not implementations: no
sentence below instructs an edit to any file under `src/` — that is **P11's** item, which this
section authorises and constrains.

### The six fields

`DutyCyclePeriod` is `src/lib/calculations/shared/types.ts:14-33`; the two roots are on
`IEEE485Result` (`:48`).

| Field | Anchor | What it must mean under `S*` |
|---|---|---|
| `timeToEnd` | `types.ts:22` | **`end(S*) − start(P)`**, per (f.i) — not `end(N) − start(P)`. Its *name* is then wrong for every `S* < N`: it is no longer "to the end" of anything the customer named. P11 must **either** rename it **or** stop the caption saying "to End". **This ADR prescribes neither**, only that the field name and the caption must agree with each other and with the quantity. |
| `Kt` | `types.ts:23` | **The one field whose meaning survives unchanged.** It remains the capacity-rating factor at that period's key. Its *value* changes because the key changes (f.i), and under **(f.v)** it is the value the floored accessor returns — but the customer's reading of the column is still correct. This is the control: a contract that ruled all six fields wrong would not be discriminating. |
| `cellSizeContribution` | `types.ts:24` | The **signed** term `ΔA_P × (t/60) / Kt` evaluated **within `S*`**, per (f.ii). Negative steps are terms, not omissions. The column renders `.toFixed(2)` (`IEEE485PDFReport.tsx:655-657`), which already prints a leading `−`; **P11 must not suppress that sign** — not by `Math.abs`, and not by copying the `+`-prefixed formatter the ΔI column uses two rows above at `:649-651`. Sign suppression here would be a parity defect, not a formatting choice. |
| `cumulativeCellSize` | `types.ts:25` | The **partial sum within `S*`**, not a monotone running total across all `N` periods. Under `S* < N` there are periods that have **no** cumulative value in `S*` at all. P11 must decide — and **disclose** — whether such rows render blank, render their own section's partial sum, or are omitted from the table. **This ADR prescribes no rendering**; it rules only that the choice must be made deliberately and stated, because all three are defensible and silently picking one hides the change. |
| `worstCasePeriod` | `types.ts:58` | Becomes the **governing section** `S*`. `S*` is a **count of periods** (the section `1…S` summed), not a period ordinal, even though both are small integers over the same range. P11 must not let the two share a variable or a field silently: a value of `2` meaning "section 1–2" and a value of `2` meaning "period 2" are different claims about the answer. |
| `worstCaseKt` | `types.ts:66`, surfaced at `IEEE485ComplianceCert.tsx:95` and consumed at `src/lib/design-package/compiler.tsx:113` | **Genuinely ambiguous once `S*` spans several periods, and this ADR says so rather than inventing an answer.** It rules the **property**: the value must be a `Kt` that actually appears in `S*`'s walk, and the certificate must be able to name **which period** it came from. The **selection** among those `Kt` values is P11's — the same device (f.v) used for `SUB_HOUR_FLOOR_NOTE`. `compiler.tsx:113`'s `??` fallback chain is a second consumer P11 must not break. |

### The captions

Read directly from the working tree at this commit:

| Surface | `t to End` | `Kt` | contribution | `Cumulative` | worst-case marker |
|---|---|---|---|---|---|
| `IEEE485PDFReport.tsx` | `:622` | `:623` | `:624` "Contrib (Ah)" | `:625` | `:634` highlight, `:641-643` ★, footnote `:666-667` |
| `CosmicIEEE485SizingCalculator.tsx` | `:1868` | `:1869` | `:1870` "Cell Size" | `:1871` | `:1876` `isWorst`, `:1884` ★, footnote `:1910`, chart label `:1618` |
| `LegacyIEEE485SizingCalculator.tsx` | `:1572` | `:1575` | `:1578` "Cell Size" | `:1581` | `:1591` predicate, `:1599-1600` ★, footnote `:1649-1650` |
| `IEEE485ComplianceCert.tsx` | — | `:95` "Worst-Case Kt" | — | — | — |

> **RULING: EVERY CAPTION EXCEPT `Kt` BECOMES FALSE UNDER A SECTION-SCOPED READING, AND LEAVING THEM
> IS A FRESH VIOLATION OF THE CLAIM ↔ EFFECT PARITY REVIEW GATE.**

Concretely, four claims stop being true:

- **`t to End`** (`PDFReport:622`, `Cosmic:1868`, `Legacy:1572`) — the value is time to the end of
  `S*`, which for `S* < N` is not the end of anything the customer entered.
- **`Cell Size` / `Contrib (Ah)`** (`Cosmic:1870`, `Legacy:1578`, `PDFReport:624`) — the term is now
  scoped to a section, and may be negative.
- **`Cumulative`** (`PDFReport:625`, `Cosmic:1871`, `Legacy:1581`) — the sum is no longer over all
  periods, and for some rows there is no such sum.
- **`★ Worst-case period (determines battery size)`** (`PDFReport:666-667`, `Cosmic:1910`,
  `Legacy:1649-1650`) and the chart's `value: "Worst Case"` (`Cosmic:1618`) — these name a
  **period** where the answer is a **section**.

**(f.iv)'s ratified D3 is the worked example.** D3 governs at `S*=1` on a two-period cycle: the
star lands on period 1, and the sizing number is therefore **not** the last cumulative row of the
table. A reader who takes `Cumulative`'s bottom row as the answer reads the wrong number off a
correct calculation — which is precisely why these captions are load-bearing and not cosmetic.

The gate this violates is `.claude/rules/quality-gates.md:48-49`, under the heading
`## Claim ↔ Effect Parity (review gate)` at `:46` — *"A tool result, AI tool description, or
user-facing string must not assert an action the code did not perform."*

### What this authorises, and what it withholds

**P11 owns the caption corrections; this ADR authorises them and prescribes no replacement
literal** — matching the discipline (f.v) already applies to `SUB_HOUR_FLOOR_NOTE`. **P09 should
reject a P11 diff that lands the corrected method with these captions unchanged**, on the parity
gate, exactly as it should reject one that leaves the floor note unchanged. The scope boundary
stated at the head of this document is unaltered: this ADR changes zero runtime bytes and names
`src/` anchors only to say what they will have to mean.

Three questions are left open **as P11's**, deliberately and not by omission: whether `timeToEnd` is
renamed; how a row with no cumulative value inside `S*` renders; and which `Kt` of `S*`'s walk
`worstCaseKt` names. Each is ruled to the level of a property and no further, because guessing the
selection would enter an unjustified decision into a permanent record.

**(f.v)'s hand-over is discharged by the next section, not by this one.** The `SUB_HOUR_FLOOR_NOTE`
ruling above defers *which `complianceNotes` entry this ADR owns* to Sprint 6; the cross-ADR
contracts section immediately below answers it. The two sections do not duplicate each other.

---

## Cross-ADR contracts — ADR-017's shared exact-array pin

**ADR-017 landed first; this ADR lands second and cites it.**
`adr/ADR-017-temperature-voltage-window-procurement.md` is **Accepted**, dated 2026-08-19, indexed
at `adr/ADR-INDEX.md:22`. Its binding section is `## Cross-ADR contracts — DP-24 and DP-43` at
`:829`; the sub-section that concerns this ADR is `### DP-24 surface 2 / DP-43` at `:848`; its three
contract clauses are at `:867-877`. **`ls adr/` at authoring time returned ADR-001 through ADR-015
(two `ADR-012-*`), ADR-017 and `ADR-INDEX.md`: `ADR-016` and `ADR-018` are still not on disk**, so
nothing below cites either as an existing document.

The shared surface is one `toEqual` in P01's merged baseline, over `complianceNotes`, pinning three
claims that three different ADRs rule on.

1. **Whoever re-pins that array re-pins the whole array.** It is a single `toEqual` over all three
   entries; a partial edit is not available even in principle.
2. **This ADR owns exactly one entry — the method note, the first.** ADR-017 states it at
   `:870-872`: *"Each ADR constrains exactly one entry. ADR-015 owns the method note, ADR-016 owns
   the Kt-provenance note, and **ADR-017 owns only the design-margin note**. This ADR takes **no
   position** on the other two…"*, and confirms it under Sibling ADRs at `:944-946`: *"**ADR-015**
   (P07) — the section method. Shares the exact-array pin; owns its first entry."* **ADR-015 takes
   the symmetric position: it rules on the method note and takes no position on the Kt-provenance
   entry (ADR-016's) or the design-margin entry (ADR-017's).**
3. **This ADR prescribes no literal, and neither should the others.** Under EBATT-424 A7
   (`src/__tests__/calculations/ieee485-characterization.test.ts:115-120`) the expected **string
   literals are explicitly non-operative**, while **arity (3), ordering (method → Kt provenance →
   design margin), the whole-array `toEqual`, and the `subHourFloorApplied` branch are operative**.
   An ADR prescribing a literal here would contradict a merged pin. **ADR-015 therefore prescribes
   properties, not strings** — which is the reason (f.v) hands `SUB_HOUR_FLOOR_NOTE`'s wording to
   P11 rather than authoring it, and this clause is the promised record of why.

> **Anchor drift recorded, deliberately not fixed.** ADR-017 cites the shared array at
> `ieee485-characterization.test.ts:119-123` (at its `:853`, `:861-863`, and elsewhere). At this
> commit the array is at **`:122-126`** — `expect(r.complianceNotes).toEqual([` at `:122`, the three
> entries at `:123`–`:125`, `]);` at `:126` — and A7's operative comment block, which ADR-017 cites
> as `:109-118`, is at **`:108-120`**. ADR-017's own note at `:861-863` warns that this anchor
> decays; it has, twice, in under a week. **This ADR records the current anchor and does not edit
> ADR-017** — a landed ADR is not amended by a sibling. The durable instruction is ADR-017's own:
> **anchor on the expression `expect(r.complianceNotes).toEqual([`, not on the line number.**

## What this ADR does not rule

**Every ruling this document owes is landed** — (f.i), the §6.4.3 formula-shape ruling, (f.ii),
(f.iii), the vacuity chain, the C1/C2/L1 controls, (f.iv) and (f.v) — and so are both contracts, the
§8.A probe and the closeout below. Nothing here is a placeholder for text that was not written. What
follows is **out of scope by ruling**, and each item names its owner:

- **The shipped `Kt` values are ADR-016's, not this ADR's.** (f.v) rules only that the corrected walk
  *keys* the shipped accessor; it does not choose a table, and it does not ratify a value. `#705`'s
  long-duration clamp and the EBATT-419 sub-hour floor are read here as inputs, never adjudicated.
  **ADR-016 (P17) is still not on disk** — `ls adr/` at this commit returns ADR-001 through ADR-015
  (two `ADR-012-*`), ADR-017 and `ADR-INDEX.md` — so nothing above cites it as an existing document.
- **The implementation is P11's.** No sentence in this document instructs an edit to any file under
  `src/`. P11 implements the section method and, in doing so, moves the D1/D2/D3 pins that this ADR
  ratifies-as-they-stand. A pin moved by anyone else is moved without a ruling behind it.
- **P09 reads this ADR**; it does not inherit an assignment from it.
- **`SUB_HOUR_FLOOR_NOTE`'s wording is handed to P11 by (f.v)**, with a contract rather than a
  literal: the cross-ADR contract above prescribes arity, ordering and the whole-array `toEqual`, and
  deliberately prescribes **no string**. An ADR that prescribed one would contradict a merged pin.
- **Depth of discharge is ADR-018's (P19)**, also **not on disk** at this commit.

**All nine dispatches changed zero runtime bytes.** Sprint 6a's diff is three files: this one,
`docs/architecture-status/EBATT-415-section-walk.md` (one line, the recorded-at-commit provenance
repair) and `docs/plans/EBATT-415-sprint6a-implementation-plan.md`. **Sprint 6b likewise**: the probe
`scripts/verify-ebatt-415-section-method-runtime.ts`, its workflow step, one `package.json` entry,
this section and its own plan file. **Sprint 6c likewise**, and its five files are the whole of it:
this document, `adr/ADR-INDEX.md`, two comment-only repairs in
`scripts/verify-ebatt-415-section-method-runtime.ts` and
`.github/workflows/e2e-runtime-acceptance.yml`, and
`docs/plans/EBATT-415-sprint6c-implementation-plan.md`. Across the whole branch, **no file under
`src/lib/` or `src/components/` is touched** — which §8.A *asserts* against a live preview rather
than assuming.

---

## Consequences

### Positive

- Every ruling is anchored to normative clause text held in `docs/references/IEEE485-SOURCES.md`, so
  **P11** starts from a written target instead of re-reading a single-user-licensed standard.
- P11 inherits a **runnable** artifact rather than a prose assertion: `npm run audit:section-walk`
  (`scripts/audit/EBATT-415-section-walk.ts`), its falsifier
  `src/__tests__/scripts/ieee485-section-walk.test.ts`, and its committed record
  `docs/architecture-status/EBATT-415-section-walk.md`. The figures (f.iv) ratifies are quoted from
  that record by path and regenerate offline with one command.
- The **presentation contract** turns "the display is wrong" into six named fields and four named
  captions with a written target, so the Claim ↔ Effect Parity gate
  (`.claude/rules/quality-gates.md`) has something to check P11 against instead of a judgement call.
- **(f.v) settles which `Kt` source the corrected walk keys *before* any corrected figure is
  entered**, so no number in this record rests on an unruled choice. That is why 5a was sequenced
  ahead of 5b.
- The **cross-ADR contract** stops ADR-015/016/017/018 prescribing conflicting contents for one
  merged `toEqual` over `complianceNotes` — a pin that cannot be edited partially even in principle.
- The **§8.A probe** makes the "changed no number" claim falsifiable on the deployed edge rather
  than in a source grep.

### Negative

- **The corrected D-row figures are ratified against this repository's own reference walk, not
  against the issue-supplied `#697` ratios.** Those ratios — 2.00× / 8.29× / 9.27× — are **not
  reproduced anywhere in this repository**, and no sentence in this document calls them *measured*.
  A reader who needs a multiplier must take it from the walk record, not from this program's briefs.
- **(f.v) binds the walk to a `Kt` accessor whose sub-hour floor is provisional pending ADR-016.**
  That provisionality is inherited, not introduced here, and it is real: if P15 supersedes the floor,
  the figures (f.iv) ratifies reopen.
- **This document is long** — it measures 1,009 lines at this commit — and the sprint seams mean a
  reader may meet the same context twice, once where a ruling was authored and once where a later
  sprint cited it. That is the cost of citing rather than asserting.
- **Nine dispatches for a six-sprint spec is evidence the 200-line per-sprint cap is mis-set for ADR
  items.** The spec says so itself at §7.3 (DP-36), and the Sprint 6b reviewer adjudicated the
  overage rather than bouncing it (`docs/reviews/EBATT-415-review-20260823T121102Z.md` §1). Recorded
  here; not re-argued.

### Neutral

- **No runtime behaviour changes.** Zero bytes under `src/lib/` or `src/components/` across all nine
  dispatches; the only `src/` file the spec produced is one test under `src/__tests__/scripts/`.
- `adr/ADR-INDEX.md` gains **exactly one row**. Its pre-existing gaps — no `ADR-013` row, a
  duplicated `ADR-012-*` on disk, `ADR-016`/`ADR-018` pending — are recorded under
  [References](#references) and deliberately **not** repaired.
- **Every leg of the §8.A probe pins wrong behaviour on purpose.** A green
  `§8.A section-method census (EBATT-415)` step means the three §6 defects are **still live** at the
  edge, which is the intended state until P11 lands.

---

## References

**Standard and source material**

- `docs/references/IEEE485-SOURCES.md` — 112 lines, **in the working tree and on `origin/main`**,
  merged by **PR #719** as commit `9a8da89f`. Read it directly; the `git show` retrieval ADR-017
  records at its `:927` is a fallback for a checkout predating that merge, and is no longer needed.
  **Never reconstruct a clause number from memory.**
- IEEE Std 485-2020 itself is licensed to a single named user, is gitignored
  (`docs/IEEE485_Standard/`), and must never be opened, committed or quoted at length — see
  [Source retrieval](#source-retrieval--where-the-clause-text-comes-from).

**This spec**

- `docs/agent-comms/EBATT-415/SPEC.md` — the authoring spec (program `ieee485-integrity-2026-08`,
  item **P07**).
- `docs/plans/EBATT-415-P07-blocked-authoring-record-2026-08-15.md` — the in-repo blocked-authoring
  record, preserved by `a74934f7` (PR #784). The spec's Appendix A cites a `.parked` path; that path
  describes the orchestrator filesystem and **does not exist in this repository** (spec OPERATOR
  CORRECTION C4). Cite the in-repo copy.
- Sprint plans, all under `docs/plans/`: `EBATT-415-implementation-plan.md` (Sprint 1),
  `-sprint2ab-resequencing-plan.md`, `-sprint2b-implementation-plan.md`,
  `-sprint3-implementation-plan.md`, `-sprint3-split-implementation-plan.md`,
  `-sprint3b-implementation-plan.md`, `-sprint4-implementation-plan.md`,
  `-sprint5ab-resequencing-plan.md`, `-sprint5b-implementation-plan.md`,
  `-sprint6a-implementation-plan.md`, `-sprint6b-implementation-plan.md`,
  `-sprint6c-implementation-plan.md`. There is **no** separate `sprint2a`, `sprint3a` or `sprint5a`
  plan file — those sprints are covered by the resequencing and split plans named above.

**Artifacts this ADR produced**

- `scripts/audit/EBATT-415-section-walk.ts` — the offline §6.4.2 walk (`npm run audit:section-walk`).
- `src/__tests__/scripts/ieee485-section-walk.test.ts` — its falsifier, 13 cases.
- `docs/architecture-status/EBATT-415-section-walk.md` — the committed evidence record (f.iv) quotes.
- `docs/architecture-status/EBATT-415.md` — the as-built record for the spec.
- `scripts/verify-ebatt-415-section-method-runtime.ts` — the §8.A probe, wired **unsuppressed** into
  `.github/workflows/e2e-runtime-acceptance.yml` as the step
  `§8.A section-method census (EBATT-415)`.

**Sibling ADRs**

- **ADR-017** — temperature correction, voltage window, procurement. **On disk, Accepted, indexed.**
  Shares the exact-array pin; owns its third entry. See
  [Cross-ADR contracts](#cross-adr-contracts--adr-017s-shared-exact-array-pin).
- **ADR-016** (P17) — capacity rating / `Kt`. Shares the same pin; owns its second entry.
  **Not on disk at this commit** (`ls adr/`, re-checked while writing this section).
- **ADR-018** (P19) — depth of discharge. **Not on disk at this commit.**

**The ADR-INDEX gap — recorded here, deliberately not fixed**

Verified at this commit: the table ran `… ADR-012 (:20) | ADR-014 (:21) | ADR-017 (:22)`.
`ADR-013-floating-ui-react-popover.md` and a second, duplicated `ADR-012-cosmic-ui-design-system.md`
are on disk with **no row**. Inserting the ADR-015 row between `:21` and `:22` keeps the table
numerically ordered but leaves it jumping **015 → 017**.

**Leave the gap.** ADR-016 and ADR-018 append to this same table from other dispatches; a backfill
nobody asked for turns a trivial one-row merge into a conflict. Each dispatch appends **only its own
row**, and reformats no other.

---

## Status of this ADR

**Nine of nine dispatches. The document is complete.** Every ruling recorded above is final. The
matters that remain open are open *by ruling* — the values are ADR-016's, the implementation is
P11's — not because a section is missing; see
[What this ADR does not rule](#what-this-adr-does-not-rule).

| Sprint | Content | Commit |
|---|---|---|
| 1 | Front matter, Context, scope boundary, source retrieval, **(f.i)**, the section-omission finding, the §6.4.3 formula-shape ruling | `3c37ab0c` (+ `9750616f`, arch-status and changelog) |
| 2a | **(f.ii)** and the vacuity chain | `3329c809` |
| 2b | **(f.iii)**, the separability ruling, the C1/C2 controls | `d4927e0b` |
| 3a | Section-walk tables, log interpolation, types | `681964ef` |
| 3b | The §6.4.2 walk, EBATT-414's rows, the CLI | `d12eaa53` (+ `38e41bca`, arch-status and changelog) |
| 4 | The walk's pin and its committed evidence record | `d47c3caa`, `722378bb` |
| 5a | **(f.v)** — the corrected walk keys the shipped `Kt` accessor | `6d17ed99` (+ `f706cbb4`) |
| 5b | **(f.iv)** — EBATT-414's rows ratified or corrected | `e55cd627` |
| 6a | The presentation contract, the cross-ADR contracts, three inherited citation repairs | `a75e4a69`, `066b6085` |
| 6b | The §8.A section-method census probe and its unsuppressed CI step | `b54d41a5` |
| **6c** | Consequences, References, Status, the `adr/ADR-INDEX.md` row, two inherited comment repairs | **this commit** |

Every sha above was re-derived with `git log --oneline main..HEAD` and confirmed with
`git cat-file -e` while this section was written — not copied from a plan. Sprint 6a had to repair
exactly one such error at [(f.iv)'s provenance line](#ruling-fiv--ebatt-414s-rows-ratified-or-corrected-against-the-committed-walk),
and a wrong sha in a permanent record is worse than no sha.

**Why the §8.A probe's legs are green today, and what a red one means.** The inversion condition is
restated here so it survives independently of the probe file. Every leg of
`scripts/verify-ebatt-415-section-method-runtime.ts` asserts the **current, wrong** behaviour: the
composite oversize, `t` keyed to the end of the whole duty cycle (f.i), the discarded negative load
change (f.ii), and the running maximum that never advances past period 1 (f.iii). **A green run
therefore means the three defects are still live at the edge** — the intended state until P11 lands.
**When P11 lands the section method, those legs are inverted or deleted by P11 in the same commit as
the fix, citing this ADR.** A red run after P11 is the intended signal, not a regression; a
maintainer who instead "fixes" a red leg on its own has silently deleted the evidence.

**The `#697` ratios are not reproduced in this repository.** 2.00× / 8.29× / 9.27× are
issue-supplied. (f.iv) reports what the committed walk actually returns, and it is not those three
numbers. No future reader should mine this ADR for a "measured" multiplier.

**Scope note carried from `IEEE485-SOURCES.md:99-103`:** IEEE 485 covers **lead-acid only** — vented
and VRLA. Lithium and NiCd are outside the standard entirely (NiCd sizing is IEEE 1115). Every ruling
above applies to lead-acid chemistries; none of them licenses applying Table 1 to a lithium or NiCd
cell.

`adr/ADR-INDEX.md` gained its ADR-015 row in this commit, deliberately held to the final sprint —
appending it earlier would have collided with the concurrent ADR-016 and ADR-018 dispatches. The row
is inserted in numeric position, between ADR-014 and ADR-017; the resulting **015 → 017** jump is
recorded, with its reasoning, under [References](#references).

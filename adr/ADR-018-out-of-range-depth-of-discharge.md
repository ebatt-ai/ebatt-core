# ADR-018 — Out-of-Range Rule and Depth-of-Discharge Adjudication

**Status:** Accepted
**Date:** 2026-08-24
**Decision-makers:** Vanya (owner), EBATT-438 pipeline (planner / builder / reviewer)
**Companion documents:**

- [IEEE 485 source material — what each clause establishes](../docs/references/IEEE485-SOURCES.md)
- [EBATT-438 implementation plan (Sprint 1)](../docs/plans/EBATT-438-implementation-plan.md)
- [EBATT-438 implementation plan (Sprint 2)](../docs/plans/EBATT-438-sprint2-implementation-plan.md)
- [ADR-015 — section method adjudication](ADR-015-section-method-adjudication.md)
- [ADR-016 — capacity rating factor (Kt)](ADR-016-capacity-rating-factor-kt.md)
- [ADR-017 — temperature, voltage window, procurement](ADR-017-temperature-voltage-window-procurement.md)

> Numbered 018 because 001–017 are taken (`ls adr/` immediately before this file was written;
> note `adr/` holds **two** `ADR-012-*` files and no `ADR-013-*` row in the index, so the
> directory was listed rather than the last number assumed). `ls adr/ | grep 018` returned
> nothing, so the slug is free. `ADR-017:14` already names **ADR-018** as *"depth of discharge,
> out-of-range durations"*; this ADR does not edit ADR-017's stale "not on disk here yet" note
> at `:14-15`, which belongs to EBATT-418.

> **This ADR is authored incrementally across six sprints, and it is complete only when Sprint 6
> lands.** Progress at this commit:
>
> | Sprint | Adds | Landed |
> | --- | --- | --- |
> | 1 | front matter, Context, scope boundary, source retrieval, **(b)'s evidence census** | yes |
> | 2 | ruling **(b)**, its provenance, the DP-24 contract, direction for P09 | yes |
> | 3 | ruling **(k)** part 1 — the out-of-range surface census, catalogue range, precedents | yes |
> | 4 | ruling **(k)** part 2 — the ruling, the owner-verify marker, the stale-note defect | yes |
> | 5 | Consequences, cross-ADR contracts, References, the `adr/ADR-INDEX.md` row | **yes — this commit** |
> | 6 | the §8.A runtime probe and its CI wiring | no |
>
> **RULING (b) IS MADE. THE OUT-OF-RANGE RULE (k) IS STILL NOT ADJUDICATED.** Sprint 2 rules **(b)**
> — see [Ruling (b)](#ruling-b--depth-of-discharge-and-the-peukert-exponent). **(k)** is censused by
> Sprint 3 and ruled by Sprint 4 **only** as to (k.7)'s three claim/effect matters; the rule itself
> stays the owner's under (k.6)'s marker. Do not cite this commit as settling it. Incomplete until
> Sprint 6.

> **Base — DP-26.** Working branch `iwo/EBATT-438`, base commit **`a9751a04`** (`origin/main` at
> authoring time). Every `file:line` below was re-read against that tree. The spec was authored
> against `iwo/EBATT-430` @ `20db249c`; roughly twenty of its anchors had drifted and are
> corrected here. No anchor is carried across unchecked.

---

## Context

Two matters were left open against the IEEE 485 sizing engine when the adjudication corpus was
opened, and neither is carried by ADR-015, ADR-016 or ADR-017:

- **(b) — depth of discharge and the Peukert exponent.** The engine's chemistry table declares a
  `maxDOD` and a `peukertN` per chemistry; the DC System Configurator divides by a depth of
  discharge. The original framing asked whether doing so *in addition to* `Kt` double-counts.
- **(k) — the out-of-range rule.** What the engine should do when a requested duration falls
  outside the tabulated range it interpolates over.

The exposure is the same commercial one ADR-016 and ADR-017 record: a customer procures hardware
against a number these surfaces govern. This ADR **gates downstream items P09 (arithmetic) and
P14 (out-of-range inputs)**.

### Scope boundary — this ADR rules, it does not implement

**No sentence in this document instructs an edit to any file under `src/`.** Every code
reference below is a citation of what the code does today, recorded so that P09 and P14 have an
unambiguous target. The sprint that wrote this section changed zero runtime bytes.

This ADR carries **(b)** and **(k)**, and nothing else. The rest of the corpus: (f) the section
method is ADR-015's; (a) normalisation basis, (g) what a `Kt` is, (j) basis mismatch and (l) the
Annex A attribution are ADR-016's; (c) duration bands, (d) aging factor and design margin, (e)
which number a customer procures against, (h) temperature correction and (i) cell count and the
voltage window are ADR-017's.

**ADR-016 does not name ruling (k) and does not defer it by name** — `grep '(k)'` over
`adr/ADR-016-capacity-rating-factor-kt.md` returns nothing. That silence is **division of
labour, not disagreement**: (k) was this item's from the program plan onward. Nothing here
should be read as ADR-016 having overlooked it.

### Source retrieval — where the clause text and the sibling rulings come from

IEEE Std 485-2020 is **licensed to a single named user**, is gitignored, and must never be
committed or quoted at length. No claim in this ADR is taken from the standard directly. The
citable artifact is in this repository: `docs/references/IEEE485-SOURCES.md`, 112 lines,
verified by the owner against the normative text on 2026-08-16.

**All four artifacts this ADR depends on are on the base commit and were read directly from the
working tree.** No `git show` against a remote branch is required, and none appears in this
document as a live instruction:

- `docs/references/IEEE485-SOURCES.md` — 112 lines
- `adr/ADR-015-section-method-adjudication.md` — 1,009 lines, Accepted
- `adr/ADR-016-capacity-rating-factor-kt.md` — 1,007 lines, Accepted
- `adr/ADR-017-temperature-voltage-window-procurement.md` — 1,012 lines, Accepted

This corrects the spec, which records ADR-015 and ADR-016 as off-checkout and prescribes a
`git show` against a since-deleted spec branch to retrieve ADR-016. That ref no longer resolves,
so the command would fail for every reader — the failure mode the spec's own §2.1 warns against.

Clauses this ADR cites across its six sprints, all read from `IEEE485-SOURCES.md`:

| Clause | Line | What it establishes |
| --- | --- | --- |
| **§6.5 step (j)** | `:35-37` | Combines uncorrected size with **temperature correction, design margin and aging factor**. *"There is no depth-of-discharge term and no Peukert exponent anywhere in the method."* |
| §6.4.3 | `:39-51` | `K_t` is a capacity ratio at a *manufacturer's* standard time rate; values come from manufacturers, not from the standard |
| §6.3.3 | `:76-79` | Design margin — *"add 10% to 15% to the cell size determined by calculations."* |
| §6.3.4 | `:81-86` | Aging factor 1.25; new in 2020, *"a larger aging factor may be appropriate"* for high-rate short-duration discharges |
| Scope | `:99-103` | **Lead-acid only.** Lithium and NiCd out of scope entirely |
| Still unsettled | `:105-112` | The 480-minute normalisation basis is a *product choice*, not a standard requirement |

**OWNER-VERIFY still applies to anything not in that file.** A genuinely open item, marked, is a
success; an invented clause number is this program's worst failure. If the findings file cannot
be retrieved, **stop** — do not reconstruct a clause number from memory.

---

## Ruling (b) — the evidence, before the ruling

This section lays out every piece of in-repo evidence bearing on **(b)**. **It states no
ruling**; the ruling is Sprint 2's and it will be made on the §6.5 step (j) ground above.

### (b.1) The parameters exist and carry per-chemistry values

`src/lib/calculations/server/tables/battery-specs.ts:15-16` declares `maxDOD: number;` and
`peukertN: number;` on the `BATTERY_SPECS` record type, and every chemistry in that record
carries a value for both (`battery-specs.ts:23-58`): `vrla` 0.7 / 1.15 at `:25-26`, `vla`
0.8 / 1.12 at `:34-35`, `lithium` 0.9 / 1.05 at `:43-44`, `nicad` 0.85 / 1.08 at `:52-53`.

A public mirror is exported for client use as `BATTERY_SPECS_DISPLAY` in
`src/lib/calculations/shared/constants-public.ts` — `maxDOD` / `peukertN` declared at `:163-164`,
values per chemistry at `:168-171`. Its header comment at `:154-156` labels it a **"Display
Subset Only"** and points at the server table for the values *"used in calculations"*.

### (b.2) They are read by presentation code, and never by the sizing arithmetic

The program brief describes these parameters as sitting *"unread in the codebase"*. **That is
imprecise and a reviewer will grep it.** They are read — by four presentation surfaces:

| Consumer | Anchor | What it does |
| --- | --- | --- |
| Cosmic calculator, quote payload | `src/components/tools/CosmicIEEE485SizingCalculator.tsx:389` | `maxDOD: BATTERY_SPECS[batteryType].maxDOD,` |
| Cosmic calculator, rendered text | `…CosmicIEEE485SizingCalculator.tsx:1062-1063` | renders `{maxDOD}% \| Peukert N: {peukertN}`, under a label at `:1060-1061` reading *"Reference values … (not used in this calculation)"* |
| Design package compiler | `src/lib/design-package/compiler.tsx:128` | `adjustedPeukertN: BATTERY_SPECS_DISPLAY[batteryType]?.peukertN ?? 1.15,` |
| Calculator state hook | `src/hooks/useIEEE485CalculatorState.ts:755` | `adjustedPeukertN: batterySpec?.peukertN ?? 1.0,` |

**The accurate claim, and the one this ADR uses: read by presentation code, never by the sizing
arithmetic.**

### (b.3) The merged pin that proves the arithmetic never reads them

`src/__tests__/calculations/ieee485-characterization.test.ts:278` —
`it("emits no field derived from maxDOD or peukertN today", …)` — asserts the sorted key list of
the production-case result equals the frozen `IEEE485_RESULT_KEYS` array. Its comment at
`:279-283` states the finding in terms: *"the engine reads neither, so depth-of-discharge and
the Peukert exponent do not influence the sized capacity at all. When P09 changes that, this key
list grows."*

Two notes for a later reader. The spec places this pin at `:242`; **it is at `:278`**. And the
comment's own inline reference to `battery-specs.ts:22-24` has drifted — the declaration is at
`:15-16`, per (b.1). Correcting a test comment is a `src/` edit, so it is recorded, not fixed.

### (b.4) The cross-engine divergence the DoD divisor is one factor of

`src/__tests__/calculations/dc-system-characterization.test.ts:180-200` (the file is exactly 200
lines) prices one physical system through both engines and pins the result:

| Pin | Anchor | Value |
| --- | --- | --- |
| IEEE 485 `uncorrectedCellSize` | `:188` | `83.33333333333333` |
| IEEE 485 raw, before the ceiling | `:189` | `119.79166666666664` |
| IEEE 485 `requiredCellCapacity` | `:190` | `120` (`Math.ceil` of the raw value) |
| Raw ratio, DCSC ÷ IEEE 485 | `:196` | `toBeCloseTo((1 / 0.75) * 1.1, 12)` |
| Ratio against the ceiled headline | `:198` | `toBeCloseTo(1.4641203703703705, 10)` |

**Two constraints bind how that ratio may be described, and they bind from this sprint onward.**

1. **DP-24 (`ADR-017:841-846`).** ADR-017 states: *"When ADR-018 is authored it must not be
   described as 'the `1/0.75` factor'. No such constant exists in `src/`."* It does not. `0.75`
   is the reciprocal of the pinned case's **user-selected** `depthOfDischargePercent: 75` — the
   *"Shallow"* preset of `DC_DOD_PRESETS` (`shared/dc-system-schemas.ts:15-19`, alongside
   *"Deep"* 95 and *"Optimum"* 85) — read by the DCSC engine at
   `server/dc-system/engine.ts:44` (`const depthOfDischarge = input.depthOfDischargePercent / 100;`),
   both under `src/lib/calculations/`. ADR-017's contract at `:845-846` requires the two ADRs to
   cross-reference on this identity and not to state disagreeing values or directions; ADR-017
   landed first, so **this ADR cites it**.
2. **The assertion is not exact.** `:196` is `toBeCloseTo(…, 12)`, and the comment at `:194-195`
   says why: *"Observed 1.466666666666667; the expression is 1.4666666666666668 — a last-bit
   difference (2.2e-16), so `toBe` would fail and `toBeCloseTo` is right."* **An ADR that calls
   this ratio "pinned exactly" contradicts the file.** It is pinned to twelve decimal places.

The `× 1.10` factor of that product is ADR-017's ruling (c); the depth-of-discharge factor is
this ADR's (b). Two factors of a single product, not two independent findings.

---

## Ruling (b) — depth of discharge and the Peukert exponent

The evidence above is complete; this section rules on it. The ground is **§6.5 step (j)** as
recorded at `docs/references/IEEE485-SOURCES.md:35-37` — the one passage in the citable source
material that enumerates what the method combines, and therefore the one that settles what it
does not. No sentence below instructs an edit to a file under `src/`: (b) is a finding about
provenance and about what may be claimed, and (b.11) gives P09 a **direction**, not an
instruction.

### (b.5) The ruling

> **RULING (b): THE DEPTH-OF-DISCHARGE DIVISOR AND THE PEUKERT EXPONENT ARE NOT TERMS OF THE
> IEEE 485 METHOD AT ALL.** `IEEE485-SOURCES.md:35-37` records step (j) of §6.5 as combining the
> uncorrected cell size with **temperature correction, design margin and aging factor**, and then
> states it in terms: *"There is **no depth-of-discharge term and no Peukert exponent anywhere in
> the method.**"* Not at step (j), and not elsewhere in it. Neither quantity is a knob the
> standard's method turns.

The consequence is narrower — and sharper — than the one the item set out to reach. The question
was whether dividing by a depth of discharge **in addition to** applying `Kt` double-counts
within IEEE 485. It cannot: **double-counting requires both terms to be in the method, and one of
them is not in it at all.** `Kt` is a term of the method (`IEEE485-SOURCES.md:39-51`, §6.4.3 in
the clause table above). A depth-of-discharge divisor is not. The two quantities never meet
inside the standard's method, so there is no arithmetic relationship between them there to
adjudicate.

This is a **dissolution, not a settlement**. The original framing presupposed a shared frame that
does not exist; ruling (b) removes the frame rather than picking a side inside it.

**What (b) does not say.** It does not say the divisor is arithmetically wrong for the product
that uses it. Dividing required capacity by a user-selected depth of discharge is a coherent
engineering step for a product that sizes on *usable* energy, and nothing in the citable source
material makes it an error as a **design choice**. What (b) rules is that such a step is
**outside IEEE 485** and therefore cannot be presented as IEEE 485 conformance. Whether the DC
System Configurator should keep it is a product question, not adjudicated here.

### (b.6) This replaces the item's earlier framing, and says so out loud

The brief asked: *does dividing by depth of discharge in addition to `Kt` double-count?* Ruling
(b) rejects the question's premise. That is a **reversal of the brief**, recorded as one rather
than quietly substituted. There is precedent in this corpus: `ADR-017:110` heads its own reversal
*"(h.2) THE CORRECTION — the flat 1.0 above 25 °C is NOT a defect"*, and `ADR-017:894` lists it
among the *"two retractions … on the record"*. The convention is that a retraction is written
down, in the document, where a reader looking for the original claim will find it — because
**a program that silently reverses itself teaches its agents that briefs are suggestions.**

### (b.7) Consequence for the conformance claim

The IEEE 485 engine is **consistent with its own claim**, and this ADR says so plainly rather
than manufacturing a defect where none is established: its method note is
`"Method: IEEE Std 485-2020 §6 duty-cycle method."`
(`src/lib/calculations/shared/constants-public.ts:292`), its version string is
`"2026.08 — IEEE 485-2020 duty-cycle method"` (`:271`), and it reads neither `maxDOD` nor
`peukertN` — pinned by the frozen key list at `ieee485-characterization.test.ts:278`, see
**(b.3)**. An engine that names the duty-cycle method and applies no depth-of-discharge term is
doing what it says; on this point ruling (b) **vindicates** the IEEE 485 path.

**The conditional that follows, and its scope.** *A capacity divided by a depth-of-discharge term
is not a capacity sized by the IEEE 485 method, whatever else it may be.* That is the whole of
(b)'s conformance consequence, and it binds **only where an IEEE 485 claim is actually made**.

**It is not made by the DC System Configurator.** Verified for this sprint: `grep IEEE` over
`src/lib/calculations/server/dc-system/` returns **nothing**, and the only two `IEEE` hits in
`src/components/tools/CosmicDcSystemConfigurator.tsx` (`:28`, `:45`) are **code comments**
referring to the sibling IEEE 485 path, not strings any user reads. The DCSC divides by a depth
of discharge (`server/dc-system/engine.ts:44`, see **(b.4)**) and **makes no IEEE 485 conformance
claim for the result**. This ADR therefore records **no mislabelling defect against the DCSC.**

**One surface (b.2)'s census does not list — and it is the paid deliverable.**
`src/components/tools/IEEE485PDFReport.tsx:318-321` renders
`Maximum Depth of Discharge: {(batterySpecs.maxDOD * 100).toFixed(0)}%` under a
`System Configuration` heading (`:313`), inside a document titled *"IEEE 485 Battery Sizing
Report"* (`:263`) asserting *"Per IEEE Std 485-2020 Section 6 (Duty Cycle Method):"* at `:578`.

Three precision constraints bind how that is recorded, all verified this sprint:

1. **Presentation adjacency, not arithmetic contamination.** The figure is *displayed*; nothing
   established here puts it into the sizing arithmetic, and **(b.3)**'s pin establishes the
   opposite for the engine result.
2. **This `batterySpecs` is not `BATTERY_SPECS`.** The report's prop is the report-record shape
   at `src/generated/types.ts:18-27` (`maxDOD: number;` at `:23`) — not the server chemistry
   table at `battery-specs.ts:15-16` that **(b.1)** cites. Do not merge the two into one claim.
3. **(b.2)'s census is not exhaustive, and is not rewritten here.** Besides this report,
   `CosmicIEEE485SizingCalculator.tsx:1843` and `LegacyIEEE485SizingCalculator.tsx:749` / `:1537`
   also render a Max DOD figure. (b.2)'s *conclusion* — read by presentation code, never by the
   sizing arithmetic — is unaffected; only its enumeration is short.

**Recorded, not ruled — a unit ambiguity.** The report fixtures set `maxDOD: 80`
(`src/__tests__/reports/ieee485-pdf-report-fixture.ts:129`,
`src/__tests__/reports/ieee485-record-fixture.ts:79`, `src/lib/design-package/compiler.tsx:105`)
while the server table holds fractions (`0.7` at `battery-specs.ts:25`) and
`IEEE485PDFReport.tsx:320` multiplies by 100. **What the live path passes was not determined by
this sprint, and is asserted in neither direction.** It is not (b)'s to rule and resolving it
would be a `src/` edit. Flagged for the owner.

### (b.8) Provenance — what is verified, and what is not

Separated deliberately, because the two halves have different evidentiary status.

**Verified from a committed artifact.** The *absence* of both quantities from the method
(`IEEE485-SOURCES.md:35-37`). And the existence of a named superseded in-house document:
`IEEE485-SOURCES.md:13` lists *"Superseded in-house 'unified formula'"* with the note
*"Origin of several inherited defects"*. `:101-103` sources one specific false premise to it —
*"The 'IEEE 485 uses 1.1 for lithium' premise is false and traces to the superseded in-house
unified-formula document, not to any standard."* That attribution is verified, and it is about
the **lithium 1.1 premise** — not about the depth-of-discharge divisor.

**Inferred, and not established.** That the depth-of-discharge divisor and the per-chemistry
`peukertN` values *themselves* came from that same document is a plausible inference from the
same neighbourhood of evidence. No committed artifact states it.

<!-- UNVERIFIED: the specific attribution of the depth-of-discharge divisor and the peukertN values to the superseded in-house unified-formula document is not established by any committed artifact. IEEE485-SOURCES.md:13 names that document as an origin of inherited defects generally; :101-103 sources only the lithium 1.1 premise to it. REQUIRES OWNER VERIFICATION. -->

**OPEN ITEM — owner verification required.** Where the depth-of-discharge divisor and the
per-chemistry `peukertN` values originated. The superseded in-house unified-formula document
(`IEEE485-SOURCES.md:13`) is a **lead, not evidence**. It lives on the external drive named in
that table row and is not in this repository, so no agent in this pipeline can settle it. The
owner can, by opening it.

Ruling (b) **does not depend on this open item.** (b) rests on the absence of both quantities
from the method, which is verified. Provenance would explain how they arrived — not whether they
belong.

One further lead that is **not** citable: issue #714 carries a comment on this topic. A GitHub
comment is not a repository artifact and does not become one by being quoted in an ADR. It may be
named as a place to look. It may not be cited as evidence, here or in a later sprint.

### (b.9) DP-24 — the cross-ADR contract, satisfied literally

`ADR-017:829-846` establishes the contract; its surface-1 heading at `:835` is *"DP-24 surface 1
— ADR-017 and ADR-018 describe ONE arithmetic identity"*. It binds this document two ways.

**The wording prohibition** (`ADR-017:841-843`): *"When ADR-018 is authored it must not be
described as 'the `1/0.75` factor'. No such constant exists in `src/`; searching for one and
finding nothing has already led a reader to conclude this whole cross-reference was stale. It is
not — the divisor is real, it is an input."* This ADR honours it: **the prohibited phrase appears
in this document only inside quotations of that prohibition — here and at (b.4), line `:176` —
never as this ADR's own description of the divisor.** ((b.4)'s pin at `:170` and the
`ADR-017:821-825` quotation closing this section carry `1 / 0.75` as arithmetic, not as that
phrase.)

**The identity, in the permitted form.** For the case pinned at
`dc-system-characterization.test.ts:196`, the raw ratio is the product of two factors:

| Factor | What it is | Owned by |
| --- | --- | --- |
| First | The **reciprocal of a user-selected `depthOfDischargePercent`** — `75` for the pinned case, the *"Shallow"* preset — read at `server/dc-system/engine.ts:44` as `input.depthOfDischargePercent / 100` | **This ADR**, ruling **(b)** |
| Second | The DCSC's ≥180-minute band factor, `× 1.10` | **ADR-017**, ruling **(c)** |

The first factor is an **input, not a constant**; `engine.ts:44` was re-read this sprint to
confirm it. See **(b.4)** for the pins, and for why `:196` asserts `toBeCloseTo(…, 12)` rather
than an exact equality. Neither is restated here.

**The contract** (`ADR-017:845-846`): *"ADR-017 and ADR-018 **MUST** cross-reference each other on
this identity and **MUST NOT** state disagreeing values or directions for it. Whichever lands
second cites the first."* **ADR-017 landed first, so this ADR cites it — one direction only, as
the contract requires.** No edit to ADR-017 is made or requested by this sprint.

The two documents were already aligned before this sprint wrote a word: `ADR-017:821-825` states
that *"The `1 / 0.75` half of that identity is NOT this ADR's. It is ruling **(b)**, depth of
discharge, and it belongs to **ADR-018**. It is the reciprocal of the *user-selected* depth for
this case (75 %), not a constant"*. Ruling (b) is that deferred half, delivered. **DP-24 surface
1 is satisfied.**

### (b.10) What ruling (b) does not settle

- **ADR-017's ruling (e) stays open.** `ADR-017:816-819` holds: *"**RULING: NOT ADJUDICATED
  HERE.** … **P09 must not pick a number.** Until the owner rules, neither figure may be
  presented to a customer as the one to buy against."* **This ADR concurs, without
  qualification.** (b) settles the *provenance and standing of one factor* of that divergence; it
  does not settle which capacity a customer procures against. That remains the owner's, and open.
- **Ruling (k) is untouched.** The out-of-range rule is Sprints 3–4's. Nothing in this section
  rules it, narrows it, or may be cited as bearing on it.

### (b.11) Direction for P09 — reference-only, with one carve-out

An ADR may legitimately rule a parameter **reference-only**, and this one does for the IEEE 485
path: **`maxDOD` and `peukertN` are reference values there and belong outside the sizing
arithmetic.** Wiring either into IEEE 485 sizing would move the engine *away from the method it
names* at `constants-public.ts:292`. The existing UI label is already accurate —
`CosmicIEEE485SizingCalculator.tsx:1060-1061` reads *"Reference values … (not used in this
calculation)"*, per **(b.2)**.

**The carve-out, and it is a real one.** A `maxDOD` **validation warning** is a different thing
and is **not** prohibited by this ruling. Telling a user that their duty cycle implies a
discharge deeper than the chemistry's rated `maxDOD` is a statement about the *battery*; it makes
no claim that the standard's method used the figure. (b) rules on what the method contains, not
on what a product may warn about.

**Two standing constraints on any future wiring.**

1. If P09 ever does read either parameter in the IEEE 485 path, the frozen key list at
   `ieee485-characterization.test.ts:278` moves **in the same commit** — the test comment at
   `:279-283` says so, and **(b.3)** records it.
2. That same commit must revisit the report's method claim at `IEEE485PDFReport.tsx:578`. A
   depth-of-discharge term entering the arithmetic beneath a *"Per IEEE Std 485-2020 Section 6"*
   heading is precisely the claim/effect mismatch **(b.7)** exists to prevent.

**No Peukert readout may be added to a user surface under this direction.**
`src/__tests__/scripts/ieee485-methodology-claims-guard.test.ts:84-91` lists *"Adjusted Peukert"*
and *"Effective Peukert"* in `FORBIDDEN_CLAIMS`. A direction that produced either would be
recommending a claim this repository's own guard fails.

---

## Ruling (k) — the census, before the ruling

This section enumerates every place in this repository where a discharge duration **outside the
tabulated range** changes the number a customer is shown: the anchor, the behaviour, and the
direction of harm. **It states no ruling.** What the out-of-range behaviour ought to be — and
whether each surface below is a defect at all — is Sprint 4's, decided on this evidence. A
sentence here that prescribed an out-of-range rule would be taking that sprint's work.

Every `file:line` below was opened on this checkout at authoring time. **The spec's anchors for
this item had drifted in eleven places and three of its substantive claims were stale**; the
verified set is carried in `docs/plans/EBATT-438-sprint3-implementation-plan.md` §2.3–§2.4 and is
used here in preference to the spec's text. Surface 5 in particular no longer behaves as the spec
describes it — see (k.1) and (k.5).

### (k.1) The five surfaces

**The mechanism, stated once.** `engine-ieee485.ts:193` computes
`(period.loadChange * period.timeToEnd) / 60 / period.Kt` — **`Kt` is a divisor**. An
**overstated `Kt` understates required capacity** and sizes a battery smaller than the duty cycle
needs; an **understated `Kt` overstates it** and sizes one larger. The two directions differ in
kind — one is an undersizing, the other a cost — and each row below records which it produces.
The census does not weigh them against each other; that is (k)'s ruling.

All five surfaces are reached through one function. `utils-math.ts:30-33` declares
`export function interpolateFromTable(table: Record<number, number>, value: number): number`, and
its docstring at `:27-28` states the behaviour without qualification: *"Look up a value from a
numeric-keyed table with logarithmic interpolation. / Clamps to table bounds at extremes."* The
clamping is documented, not accidental. What is documented nowhere the customer can see is what
the clamp costs at each end.

| # | Surface | Anchor | Behaviour outside the range | Direction of harm |
| --- | --- | --- | --- | --- |
| 1 | Low-end clamp | `utils-math.ts:39` — `if (value <= durations[0]) return table[durations[0]];` | Any duration at or below the table's first key returns that key's value. For `vrla` the first key is **1 min → 0.287** (`kt-factors.ts:17`; keys `:17-27`). | `Kt` **overstated** below 1 min — the true factor keeps falling and the served one does not. **Understates required capacity.** |
| 2 | High-end clamp | `utils-math.ts:40-41` — `if (value >= durations[durations.length - 1]) return table[durations[durations.length - 1]];` | Any duration at or past the last key returns that key's value. For `vrla` the last key is **480 min → 1.0** (`kt-factors.ts:27`), so **every duty cycle longer than eight hours is served exactly `1.0`**. | `Kt` **understated** past 480 min against this repository's own ratified curve — see (k.2). **Overstates required capacity**: a cost, not an undersizing. |
| 3 | Sub-hour floor, low end | `kt-floor-lead-acid.ts:131` — `const flooredKt = interpolateFromTable(floor, durationMinutes);` | The floor grid (`:91-101`; `vrla` keys **5, 10, 15, 30, 45** at `:95-99`) is read through the same clamping interpolator, so below **5 min** the floor holds at **0.1336** rather than continuing down. Chosen deliberately as **D2** (`:126-130`): *"below the catalogue's 5-minute short end, clamp rather than extrapolate a curve past its measured range."* | The cap **stops tightening** below 5 min. Against an extrapolated floor the effective `Kt` stays higher, so the floor's own correction **under-applies**: **understates required capacity relative to extrapolation**. It remains a cap and never lifts a table value (**D5**, `:132-136`). |
| 4 | Sub-hour floor, boundary | `kt-floor-lead-acid.ts:70-82`; constant at `:82`, guard at `:123-125` | `SUB_HOUR_BOUNDARY_MINUTES = 60`, compared **strictly** less-than: `if (durationMinutes >= SUB_HOUR_BOUNDARY_MINUTES) return { kt: tableKt, floored: false };`. At **59.9 min** the floor applies (**0.4879**); at **60.0 min** it does not (shipped **0.822**). | **"A 1.685x step in required capacity across 0.1 minutes"** — the comment's own words (`:77-78`). Crossing the boundary upward **understates required capacity** by that factor against the duration just below it. Disclosed as a consequence of a fixed design decision, *"not a defect to smooth here"* (`:78-80`). |
| 5 | Absent / empty factor table | **Missing-table half — closed:** `engine-ieee485.ts:40-62`, `getTableKtFactor` **throws** at `:57-59`. **Empty-table half — open:** `utils-math.ts:38` — `if (durations.length === 0) return 1.0;` | A chemistry with no `CAPACITY_RATING_FACTORS` entry raises `IEEE 485: no capacity rating factor table for chemistry "…"`. A chemistry whose entry is **present but empty** still returns `1.0` silently, from inside the shared interpolator. | For the surviving half, `1.0` is **larger than every shipped table value at 60 min** (`vrla` 0.822, `vla` 0.833, `nicad` 0.88, `lithium` 0.96 — `engine-ieee485.ts:51`). **Understates required capacity**, producing the smallest battery of the five. |

**Surface 5 is half-remediated, and the spec is wrong about it.** Spec §2.2 records this surface
as `engine-ieee485.ts:40` `if (!table) return 1.0;` — a silent, most-permissive fallback. On this
checkout that branch throws, under a comment at `:46-56` attributing the change to **EBATT-432
(#715)** and closing *"Never restore a numeric fallback here."* Spec §2.2's standing instruction —
*surface 5 is #715's and ADR-016's, not this ADR's; cite it, do not re-rule it* — still governs.
This ADR therefore cites the remediation, records the surviving `utils-math.ts:38` branch in
**(k.5)**, and rules on neither.

### (k.2) The catalogue's real range, and where the table stops

**ADR-016 has already ratified the curve below. This section cites it and re-derives nothing.**
`ADR-016:468-476` ratifies the EBATT-420 derivation as the evidence base for `vrla` capacity
fractions on the **152 measured-and-anchorable** series — *"this ADR re-derives nothing and
re-runs nothing"* — and `ADR-016:617-622` states the finding bearing on surface 2 directly:
**"The catalogue refutes the ceiling; it does not merely fail to support it."**

Every figure below was verified against the committed offline capture
`scripts/audit/data/EBATT-408-raw-output.json` and the merged derivation test. **No live D1 query
was made, and none is permitted from this pipeline.**

| Figure | Value | Evidence |
| --- | --- | --- |
| Longest duration in the catalogue | **14,400 min** (240 h) | capture query *"Q3 duration span"* — `min_dur` 5, `max_dur` 14400, 28 distinct; corroborated at `EBATT-420-capacity-fraction-derivation.md:181` |
| Rows beyond DR-DUR-001's cap | **755 of 2,813** (26.8%) | capture query `rows_over_480`, recomputed row-by-row over the `Q5` result set; also stated at `discharge-rules.ts:412-426` |
| VRLA series | **213** | `ieee485-capacity-fraction-derivation.test.ts:87` |
| Anchorable | **182** | same test `:133` |
| Measured **and** anchorable — the ratified population | **152** | same test `:135`; adjudicated at `ADR-016:468-476` |
| Median capacity fraction at **600 min** | **1.0399**, n = **182** | same test `:65` |
| Median capacity fraction at **1440 min** | **1.1719**, n = **151** | same test `:68` |
| Curve pinned to | **4 dp** | same test `:117` — `toBeCloseTo(median, 4)` |
| Curve's lowest key | **5 min** | same test `:52` — `[5, 97, 0.1956]` |

> **The two `n` values differ, and each figure must be quoted with its own.** 1.0399 carries
> n = 182; 1.1719 carries **n = 151**, because fewer series carry rows out to 1440 min. Writing
> "n = 182" against 1.1719 would misstate a figure this repository pins to four decimal places.

Two gaps follow, stated as facts and not as findings:

- **The shipped `vrla` table stops at 480 min; the catalogue runs to 14,400.** Past 480 the
  served factor is a flat `1.0` (surface 2) across the region where the ratified curve reads
  1.0399 at 600 min and 1.1719 at 1440 min.
- **The shipped `vrla` table starts at 1 min; the ratified curve's lowest key is 5.** The
  `1: 0.287` entry at `kt-factors.ts:17` therefore has no measured backing in this repository's
  own catalogue-derived curve, and surface 1 clamps to it.

### (k.3) `DR-DUR-001` declares 480 minutes an error, and nothing enforces it

480 minutes is not only the Kt table's last key; it is also a validation bound. The chain, end to
end:

| Link | Anchor | Content |
| --- | --- | --- |
| The bound | `src/lib/validation/rules/discharge-rules.ts:93` | `const MAX_DURATION_MINUTES = 480;` |
| Declared at error severity | `discharge-rules.ts:221-249`, severity at `:226` | `severity: "error"`; message *"Duration … outside valid range (1-480 minutes)"* (`:241`) |
| Absent from the enforcing set | `discharge-rules.ts:427-434` | `ENFORCING_DISCHARGE_RULE_IDS` holds `DR-SYN-001`, `DR-EVP-001`, `DR-EVP-002` — **`DR-DUR-001` is not among them** |
| So the importer skips it | `src/lib/import-export/import-engine.ts:331` | `if (!ENFORCING_DISCHARGE_RULE_IDS.has(issue.ruleId)) continue;` |
| And says why, in terms | `import-engine.ts:258-260` | *"enforcing DR-DUR-001 would reject 80 of the 88 catalogued models on re-import"* |
| And a merged test pins it | `src/__tests__/import-engine.test.ts:434` | `it("should NOT block on DR-DUR-001, which stays advisory", …)` |

**The accurate statement, and the one this ADR uses: `DR-DUR-001` flags roughly a quarter of the
catalogue's discharge rows — 755 of 2,813 — at *error* severity, and those errors are then not
enforced.** It does **not** reject them. The distinction matters to (k)'s ruling, because the
repository already holds a written and tested position that the 480-minute bound cannot be
enforced against its own data without rejecting 80 of 88 models
(`discharge-rules.ts:412-426`).

### (k.4) The two in-repo precedents, stated neutrally

This repository has already answered *"what happens outside the tabulated range?"* twice, in
opposite directions. Both are recorded here as precedent. **Neither is preferred by this
section** — choosing between them, or neither, is (k)'s ruling and the owner's.

**Precedent A — fail loudly.** `src/lib/calculations/server/dc-system/tables.ts:98-107`:
`capacityRatingFactorFor` takes the first qualifying band and, on a miss, throws a typed
`DcSystemEngineError("duration_out_of_range", …)` at `:101-104`. That reason code is a declared
member of the engine's error union at `:65`. The sibling DC System engine refuses to answer
rather than clamp, and the refusal is a typed, catchable outcome rather than a bare `Error`.

**Precedent B — clamp deliberately and disclose.** The sub-hour floor clamps at both ends and
says so. **D2** (`kt-floor-lead-acid.ts:126-130`) chooses clamping over extrapolation at the
short end, on the stated ground that extrapolating past a curve's measured range is worse than
stopping at it. **D1** (`:70-82`) accepts surface 4's 1.685x boundary discontinuity as *"a
consequence of the spec's fixed design decision, recorded in §8 of the provenance record and
inherited in writing by ADR-016 and P15 — not a defect to smooth here"* (`:78-80`). The floor
also carries a customer-facing disclosure, `SUB_HOUR_FLOOR_NOTE` (`:157-164`), appended to
`complianceNotes` only on calculations where the floor actually fired.

The distinction between the two is not clamp-versus-throw alone. Precedent B pairs its clamp with
a disclosure the customer reads; surfaces 1 and 2 clamp with **no disclosure at all**.

### (k.5) Two defects recorded here, neither fixed here

This sprint's deliverable is this document, and its `src/` diff is **zero bytes** — which is what
lets it claim it changed no behaviour. Both items below would require a `src/` edit, so both are
**recorded with an owner and left in place**, the same treatment **(b.3)** gave the drifted
`battery-specs.ts` reference in a test comment.

**1. A stale cross-reference, in the floor's own docstring.** `kt-floor-lead-acid.ts:111` reads
*"The engine DIVIDES by Kt (`engine-ieee485.ts:129`)"*. The division is at
**`engine-ieee485.ts:193`**; `:129` is unrelated duty-cycle time-point code
(`const totalDuration = Math.max(...dcLoads.map((l) => l.endTime));`). The engine's own comment
cites the same site correctly — `engine-ieee485.ts:50` reads *"Kt is a DIVISOR at :193"* — so
**the two in-repo citations of one line disagree**. The claim is true; only the anchor is wrong.
Owner: whichever sprint next edits `kt-floor-lead-acid.ts`; Sprint 4 already inherits
`SUB_HOUR_FLOOR_NOTE` at `:157-164` in that same file.

**2. The surviving empty-table branch.** `utils-math.ts:38` returns `1.0` for a table that is
present but empty, silently, from inside the shared interpolator — so it is reachable by every
caller of `interpolateFromTable`, not only by `getTableKtFactor`. `engine-ieee485.ts:45-60`
closed the missing-table half under **EBATT-432 (#715)**, and the comment there gives the reason
this ADR would give: `1.0` sits at the optimistic end of the range it falls back from. Owner:
**#715 / ADR-016**, per spec §2.2. This ADR records the branch and rules on it no further.

---

## Ruling (k) — the out-of-range rule

### (k.6) The ruling — (k) stays open, and it is the owner's

<!-- UNVERIFIED: what the engine should do when a requested duration falls outside the tabulated range is a product decision with no standard basis. REQUIRES OWNER VERIFICATION. Whether to keep clamping, to extend the table across the region the ratified catalogue curve covers, or to refuse the duration outright — and the answer may differ at the two ends — is not decided here and is the owner's call. -->

> **RULING (k): NOT ADJUDICATED HERE. THE OUT-OF-RANGE RULE IS THE OWNER'S.** No clause of the
> standard addresses what an engine should do outside the tabulated range. This ADR censuses the
> five surfaces (**(k.1)**–**(k.5)**), rules the three claim/effect matters that are facts about
> shipped code (**(k.7)**), frames the decision so the owner can answer it (**(k.10)**), and
> stops.

**No clause was found that addresses out-of-range durations, and none was invented.**
`docs/references/IEEE485-SOURCES.md` is the only citable artifact for this corpus, and its
*"Still not settled by the standard"* section (`IEEE485-SOURCES.md:105`) is where a question of
this kind belongs. Its 480-minute bullet at `IEEE485-SOURCES.md:109-111` records that `K_t` is
defined against the manufacturer's *"standard time rate"*, so unity-at-480-min is *"a product
choice, not a standard requirement"*. The out-of-range rule is downstream of exactly that choice
and sits on the same footing. The standard this document set for itself at **`ADR-018:109-111`** —
*a genuinely open item, marked, is a success; an invented clause number is this program's worst
failure* — is met here by marking the item, not by filling it.

**What "open" means operationally.** **P14** (out-of-range inputs) and **P15** may not proceed on
an assumption about out-of-range behaviour drawn from this document. What this ADR supplies is the
census, the three findings below, and the framing in (k.10). The rule itself is not here, and a
reader must not cite this commit as settling it.

### (k.7) What this ADR can rule without the owner

The three matters below are claim/effect facts about shipped code, not product choices, so they
are ruled here. **They are the only rulings in this section**: no sentence in (k.6)–(k.11) outside
them states what out-of-range behaviour ought to be.

**1. The long-end clamp is not neutral, and it is undisclosed.** `ADR-016:617-622` has already
found that **"The catalogue refutes the ceiling; it does not merely fail to support it."** This
ADR **concurs and re-derives nothing** — not the curve, not the finding. What it adds is the
*silence*: surface 2 emits **no `complianceNotes` entry and no warning** when it clamps, while the
same engine's own sub-hour floor **does** disclose when it fires (`SUB_HOUR_FLOOR_NOTE`,
`kt-floor-lead-acid.ts:157-164`, appended only on calculations where the floor actually applied —
landed **(k.4)**). Two clamps in one engine; one discloses, one does not.

> **FINDING (k.7.1): THE LONG-END CLAMP IS AN UNDISCLOSED DEFAULT, NOT A NEUTRAL ONE.** Past
> 480 min the served `Kt` is a flat `1.0` (`kt-factors.ts:27`) and `Kt` is a **divisor**
> (`engine-ieee485.ts:193`), so the clamp **overstates required capacity** there — a cost, not an
> undersizing, which is the direction landed **(k.1)** row 2 records and this finding does not
> reverse. **Whether to change that number is (k)'s and the owner's. That the customer is told
> nothing about it is not.**

**2. The `vrla` 1-minute entry `0.287` is unbacked — and, for `vrla`, masked.** The ratified
curve's lowest key is **5 min** (landed **(k.2)**), so `kt-factors.ts:17`'s `1: 0.287` has no
measured backing in this repository's own catalogue-derived curve. **This is added precision on
landed (k.1), not a correction of it:** (k.1) describes the interpolator, this describes the value
actually served. `getKtFactor` returns `applySubHourFloor(…, getTableKtFactor(…)).kt`
(`engine-ieee485.ts:73-82`) and `FLOORED_CHEMISTRIES = ["vrla"]`
(`kt-floor-lead-acid.ts:66-68`), so for `vrla` every duration at or below 5 min is served
**`0.1336`**, not `0.287` — pinned at `ieee485-characterization.test.ts:183-184` and
`ieee485-sub-hour-floor.test.ts:122-134`.

> **FINDING (k.7.2): SURFACE 1 IS LATENT FOR `vrla` AND LIVE FOR THE THREE UNFLOORED
> CHEMISTRIES** — `vla` `1 → 0.315` (`kt-factors.ts:30`), `lithium` `1 → 0.65` (`:43`), `nicad`
> `1 → 0.42` (`:56`). `vla`'s absence from `FLOORED_CHEMISTRIES` is deliberate (**DP-39**,
> `kt-floor-lead-acid.ts:60-65`; borrowing `vrla`'s floor is ADR-016 ruling (l.iii)'s call, not
> this item's). **Of the three, only `vla` is an in-scope live exposure**: lithium and NiCd are
> outside IEEE 485 entirely (`IEEE485-SOURCES.md:99-103`, already cited at `ADR-018:106`).

The `kt-factors.ts:3` header still asserts *"Values from IEEE Std 485-2020 Annex A tables."* That
attribution is **ADR-016 ruling (l)'s and is already owned there**; it is named here in this one
clause and re-ruled nowhere.

**3. The docstring is true today, and that is a standing constraint.** `utils-math.ts:28` reads
*"Clamps to table bounds at extremes."* It is **currently accurate** — `:38-41` does exactly that.

> **FINDING (k.7.3): WHOEVER IMPLEMENTS (k) INHERITS `utils-math.ts:28`.** Any change to the
> clamp that does not move that sentence **in the same commit** creates a fresh Claim ↔ Effect
> Parity violation under `.claude/rules/quality-gates.md:46`. This is a constraint on the
> implementer, not a defect today.

### (k.8) The short end and the long end are different questions

They are asked of the same interpolator, and one answer is not owed to both. The evidence is
already landed in **(k.1)**–**(k.3)**; what follows states only which question each end poses.

| | Short end | Long end |
| --- | --- | --- |
| Where the table stops | `vrla` first key **1 min** (`kt-factors.ts:17`); the ratified curve's lowest key is **5 min** | `vrla` last key **480 min** (`kt-factors.ts:27`); the catalogue runs to **14,400 min** |
| What the evidence says | Nothing measured below 5 min. The floor already clamps there by explicit decision **D2** (`kt-floor-lead-acid.ts:126-130`), which chose clamping over extrapolating *"a curve past its measured range"* | **755 of 2,813** catalogue rows sit past 480 min and the ratified curve keeps rising: **1.0399 at 600 min, n = 182**; **1.1719 at 1440 min, n = 151** |
| Who is exposed | `vla` and the unfloored chemistries — **not** `vrla`, per **(k.7.2)** | Every `vrla` duty cycle longer than eight hours, per **(k.7.1)** |
| The question | Keep clamping, or refuse below the measured grid | Extend, extrapolate, or refuse past the table's end |

Each figure keeps its own `n`, per the standing rule this document set at `ADR-018:469-471`:
1.0399 carries n = 182 and 1.1719 carries **n = 151**.

**`DR-DUR-001` bears on the long end and settles nothing about it.** It **flags** durations past
480 min at *error* severity, and those errors are **then not enforced** (landed **(k.3)**) — it
does not reject them. Any rule that made 480 min a real boundary meets the recorded position at
`discharge-rules.ts:412-426`, restated at `import-engine.ts:258-260`, that enforcing DR-DUR-001
*"would reject 80 of the 88 catalogued models on re-import"*.

### (k.9) Two constraints on any implementation of (k)

**1. The generic table is the fallback, so "refuse" at that layer is a hard failure, not a
degradation.** There is nothing behind `interpolateFromTable` / `getTableKtFactor` to fall back
to: it is the IEEE 485 path's **only** source of `Kt`. That is the material difference from
precedent A (landed **(k.4)**), where `capacityRatingFactorFor` throws
`DcSystemEngineError("duration_out_of_range", …)` (`dc-system/tables.ts:98-107`; union member at
`:65`) — the DC System engine is *a* sizing path, not the only one. Refusal is available at this
layer; it is not free at it.

**2. Any change at either boundary moves merged pins.** They assert today's clamped values
directly, so a boundary change is a **value edit against committed evidence** — deliberately so,
the same posture `ADR-016:548-552` records for the floor grid:

| Suite | Pins |
| --- | --- |
| `ieee485-characterization.test.ts` | `:177` (480 min → `1.0`), `:183-184` (1 min and 0.5 min → `0.1336`), `:185` (10,000 min → `1.0`) |
| `ieee485-characterization-matrix.test.ts` | `:107` (1 min → `0.1336`), `:111` (480 min → `1.0`), `:176` (`vrla` and `vla` size identically at 480 min) |
| `ieee485-sub-hour-floor.test.ts` | `:56`, `:122-134` — the D2 short-end clamp |
| `ieee485-duty-cycle-shapes.test.ts` | `:193` (1440 min under the high clamp), `:212` (the clamp is flat) |
| `ieee485-chemistry-drift.test.ts` | `:190` — the 480-min clamp masks chemistry differences |
| `ieee485-momentary-regression.test.ts` | `:44`, `:69` — the 1-minute floored path |

**This is the cost of changing, not a reason not to change.** It is stated so the owner can price
the options in (k.10), and for no other purpose.

**On DP numbering.** The substance of the two paragraphs above is what the program plan calls
**DP-20** and **DP-21**. **Neither is retrievable from this repository** — no committed file
defines them, and `docs/plans/EBATT-414-implementation-plan.md:344` uses "DP-21" for an unrelated
short-end decision. They are named here as program-plan decision points, **not as citable refs**,
the same treatment the retrieval note at `ADR-018:85-96` gives every unretrievable reference.

### (k.10) The decision, framed for the owner

**This is framing, not a ruling.** No option below is recommended, preferred, ranked or called the
obvious one; the numbering is enumeration order and carries no meaning. A consequence that is not
known is written **unknown** rather than omitted.

**Long end — durations past the table's last key.**

| # | Option | What a customer sees change | Merged evidence it moves |
| --- | --- | --- | --- |
| L1 | Keep the clamp and disclose it in `complianceNotes`, the way the floor discloses | A new note on any duty cycle past 480 min; **no number changes** | None of the pins in (k.9); note-text assertions only |
| L2 | Extend the table past 480 min over the ratified curve (1.0399 at 600 min, 1.1719 at 1440 min) | Required capacity **falls** past 480 min — `Kt` is a divisor and the extended values exceed `1.0` | `ieee485-duty-cycle-shapes.test.ts:193`, `:212`; `ieee485-characterization.test.ts:185`; `ieee485-chemistry-drift.test.ts:190` |
| L3 | Refuse durations past the table's last key | An error instead of a result on inputs that size today; meets (k.9) constraint 1 and `DR-DUR-001`'s advisory status (k.8) | The same pins as L2, plus `import-engine.test.ts:434` if the refusal is wired to validation |

**Short end — durations below the tabulated range.**

| # | Option | What a customer sees change | Merged evidence it moves |
| --- | --- | --- | --- |
| S1 | Keep clamping at the table's and the floor's first keys | Nothing | None |
| S2 | Refuse durations below the measured grid | An error instead of a result on sub-5-minute periods, which momentary loads produce routinely | `ieee485-momentary-regression.test.ts:44`, `:69`; `ieee485-sub-hour-floor.test.ts:122-134` |
| S3 | Rule only for the unfloored chemistries, leaving `vrla` on its floor | For `vla`, the one in-scope exposure (k.7.2); `vrla` output unchanged | `ieee485-characterization-matrix.test.ts:107` if `vla` moves; **unknown** for `lithium` and `nicad`, which are outside IEEE 485's scope entirely |

The two tables are separate on purpose (k.8): answering one does not answer the other, and an
answer to both may consistently pick different shapes.

**Restating the marker once:** the set above is the decision *stated*, not the decision *made*.
**(k) remains NOT ADJUDICATED HERE.**

### (k.11) One live claim/effect defect, recorded — not re-assigned

`SUB_HOUR_FLOOR_NOTE` (`kt-floor-lead-acid.ts:157-164`) tells the customer *"This floor is
provisional pending ADR-016"* (`:163`). ADR-016 has since ruled.

**The discharge is narrower than "the condition was discharged", and ADR-016 says so in terms.**
`ADR-016:530-537` discharges the *"PROVISIONAL, PENDING ADR-016"* marker at
`kt-floor-lead-acid.ts:14-16` **"as to the percentile choice, and only as to that"**: a single
percentile *"remains the wrong instrument on the 2.411× `ST`/`OPzV` evidence, and is superseded by
the per-class envelope **P15**."* The floor is therefore still provisional — provisional **pending
P15**, not pending ADR-016. A flat statement that ADR-016 discharged the condition would
contradict the ADR it cites.

**ADR-016 already recorded this and already assigned it. This ADR concurs; it does not
re-assign.** `ADR-016:541-546` records that the note *"goes stale on ratification"*, states that
*"This ADR does not edit that string"*, and names the owners: **P15**, which
`kt-floor-lead-acid.ts:14-16` records as removing or subsuming the floor, and the claim-surface
programme **`ieee485-claims-2026-08`**. Those are the owners. **ADR-018 names no others.**

**What this ADR adds, all three read on this checkout:**

- ADR-016's anchor for the note, `:155-162`, has **drifted**. The note is at `:157-164` and the
  stale phrase is on `:163`; a reader following `ADR-016:541`'s anchor lands two lines short.
- The note is **customer-visible** — landed **(k.4)** records it appended to `complianceNotes` on
  calculations where the floor fired. This is a shipped string making a stale claim to a customer,
  not an internal comment.
- It is therefore a live item under `.claude/rules/quality-gates.md:46` **Claim ↔ Effect Parity**,
  the gate this program applies to every other such string.

**This ADR does not edit the string**, for the reason landed **(k.5)** gives: an edit would put a
diff under `src/`, and this document's zero-byte `src/` diff is its only evidence that it changed
no behaviour.

---

## What this ADR does not do yet

- **(k)'s ruling, its OWNER-VERIFY marker and the owner's options framing land in this commit —
  and (k) itself stays open.** *Ruling (k) — the out-of-range rule*, subsections **(k.6)**–**(k.11)**
  above, rules the three claim/effect matters in **(k.7)** and nothing beyond them. **What the
  engine should do when a duration falls outside the tabulated range is NOT ADJUDICATED HERE and
  is the owner's** (**(k.6)**); the options in **(k.10)** are framing, carrying no recommendation,
  ranking or preference.
- **It does not adjudicate ADR-017's ruling (e).** `ADR-017:816-819` holds that *"P09 must not
  pick a number"* and that until the owner rules, neither capacity figure may be presented to a
  customer as the one to buy against. This ADR concurs — see **(b.10)**. Ruling (b), now landed,
  settles the *provenance and standing* of one factor; it does not settle the procurement
  question.
- **It touches no `src/` file** — still true at this commit, and still this document's only
  evidence that it changed no behaviour. Sprint 6 adds `scripts/verify-ebatt-438-out-of-range-runtime.ts`,
  which does **not** disturb that claim: it is a `tsx` script under `scripts/`, run by CI against a
  preview, and is never bundled into the Worker. The probe **records** rather than changes: legs A
  and B assert the 480-minute case still returns 120 Ah and the same three-note array, and **leg C
  pins the silent long-end clamp as a defect rather than endorsing it** — it inverts in the same
  commit as **(k)**'s implementation, citing this ADR.

---

## Cross-ADR contracts — DP-24, DP-43, DP-20 and DP-21

ADR-015, ADR-016 and ADR-017 are on disk and Accepted; this ADR lands last of the four, so every
contract below is discharged by **citing** the document that stated it first. **No sibling ADR is
edited by this sprint** — see the closing subsection.

### DP-24 — the arithmetic identity, already discharged

**Discharged by landed (b.9)** (`:322-357`), which quotes the contract from `ADR-017:845-846` and
satisfies it in the required direction: ADR-017 landed first (Accepted, 2026-08-19), so ADR-018
cites ADR-017 and asks no edit of it. That section is **not restated here**. This one adds only the
confirmation the contract asks for: **ADR-018 states no value and no direction for that identity
which disagrees with ADR-017's.** Both describe one product of two factors for the case pinned at
`dc-system-characterization.test.ts:196` — the first ADR-018's ruling **(b)**, the second ADR-017's
ruling **(c)** — and neither assigns a number the other contradicts.
The wording constraint at `ADR-017:841-843` binds every later reader: the depth-of-discharge divisor
**must not be described as a constant**, because no such constant exists in `src/`. It is the
**reciprocal of a user-selected `depthOfDischargePercent`**, read at `server/dc-system/engine.ts:44`
as `input.depthOfDischargePercent / 100`. That phrasing appears in this document twice and only
inside quotations of the prohibition — `:177` in **(b.4)**, and `:328` within the quotation at
`:327-334` in **(b.9)** — and it is deliberately not reproduced here.

### DP-43 — the shared `complianceNotes` array

**ADR-018 owns none of the three entries and takes no position on any of them.** The contract is
the three clauses under `ADR-017:848`; clause 2 (`ADR-017:870-872`) assigns entry `[0]` (the method
note) to **ADR-015**, `[1]` (Kt provenance) to **ADR-016** and `[2]` (design margin) to **ADR-017**.
ADR-016 accepts both clauses without amendment in its `### DP-43` at `:865` (acceptance at
`:882-885`), and ADR-015 takes the symmetric position in its
`## Cross-ADR contracts — ADR-017's shared exact-array pin` at `:774` (clause 2 at `:789-795`).
Three owners, three entries, none of them this ADR's — and **a ruling that takes no position cannot
deadlock the array**, which is the whole reason for recording it. Whoever re-pins the array next has
three constraints to satisfy, not four.
**ADR-018 prescribes no literal either.** Under EBATT-424 A7 the expected **string literals are
explicitly non-operative**, while **arity (3), ordering, the whole-array `toEqual` and the
`subHourFloorApplied` branch are operative** — clause 3, `ADR-017:873-877`. An ADR prescribing a
literal here would contradict a merged pin.

**The fourth anchor drift, read on this checkout.** The array is at
`src/__tests__/calculations/ieee485-characterization.test.ts:137-141` —
`expect(r.complianceNotes).toEqual([` at `:137`, the three entries at `:138`–`:140`, `]);` at
`:141`. The drift now on the record reads `:108-112` (the spec, pre-EBATT-424) → `:119-123`
(ADR-017 `:853`, `:861-863`) → `:122-126` (ADR-015 `:804-811`, ADR-016 `:887-891`) →
**`:137-141`**. A7's operative comment block — cited as `:109-118` by ADR-017 and as `:108-120` by
ADR-015 — is at `:123-135` here, its A7 paragraph at `:130-135`, with
`expect(r.warnings).toEqual([]);` at `:136` immediately above the array. **The durable instruction
is ADR-017's own, and this ADR repeats it rather than improving on it: anchor on the expression
`expect(r.complianceNotes).toEqual([`, not on the line number.**
The same decay reaches the index: `ADR-015:777-778` records ADR-017 as indexed at
`adr/ADR-INDEX.md:22`; once ADR-015's and ADR-016's rows landed it moved to `:24` — the row this
sprint appends after. Recorded here, not corrected in ADR-015.

**Interaction with (k), stated rather than softened.** Option **L1** in landed (k.10) (`:693`) —
*keep the clamp and disclose it in `complianceNotes`* — would, **if the owner picks it**, add a
**fourth** entry and therefore re-pin the whole array. That is a consequence of an option that is
**framed, not chosen**; ADR-018 takes no position on it, and the three DP-43 owners each keep their
entry either way. This is **not** "no interaction" — it is a live interaction contingent on a
decision nobody has yet made.

### DP-20 and DP-21 — named in the program plan, not retrievable here

Landed **(k.9)** (`:651-681`) already carries this in full: the substance of the two constraints on
any implementation of (k) is what the program plan calls **DP-20** and **DP-21**, and **neither is
retrievable from this repository** — no committed file defines them, and
`docs/plans/EBATT-414-implementation-plan.md:344` uses "DP-21" for an unrelated short-end decision.
This section **cites that finding and adds nothing to it**: no definition is reconstructed, and
neither name is silently dropped. ADR-016 mentions neither — division of labour, not disagreement,
the same reading the scope boundary at `:74-76` gives ADR-016's silence on (k).

**Concurrence, not amendment: ADR-018 edits no sibling ADR**, even where a sibling's anchor has
demonstrably drifted. ADR-015 states the rule at `:809-811` and ADR-016 at `:893-895`; this ADR
follows it. The current anchor is recorded **here**, the sibling left to the item that owns it.

---

## Consequences

### Positive

- **(b) is ruled**, so **P09** has a written provenance-and-standing ruling for `maxDOD` and
  `peukertN` — reference-only in the IEEE 485 path, with **(b.11)**'s `maxDOD` validation-warning
  carve-out — and no longer waits on this ADR.
- **(k)'s five surfaces are enumerated** with anchors, behaviour and direction of harm (**(k.1)**),
  so **P14** starts from a census rather than a grep, and the owner can price each **(k.10)** option
  against merged evidence.
- The **DP-24** identity is now stated by *both* of its ADRs, in one direction, with no disagreeing
  value; and the stale `SUB_HOUR_FLOOR_NOTE` claim has a recorded owner (**(k.11)**) rather than an
  assumption that ADR-016 discharged it.

### Negative

- **(k) remains open by ruling.** **P14 and P15 still carry an unresolved out-of-range dependency,
  and the long-end clamp keeps shipping meanwhile:** durations past 480 min are served `Kt = 1.0`
  silently, and because the engine divides by `Kt` (`engine-ieee485.ts:193`) that **overstates**
  required capacity — a cost, not an undersizing — against this repository's own ratified curve
  (**1.0399 at 600 min**, n = 182; **1.1719 at 1440 min**, n = 151, per **(k.8)**). No customer is told.
- The 1-minute `vrla` entry `0.287` (`kt-factors.ts:17`) still ships with **no catalogue backing**
  (**(k.7)** point 2). For `vrla` the sub-hour floor masks it; for the unfloored chemistries it
  does not.
- **`SUB_HOUR_FLOOR_NOTE` still tells customers the floor is "provisional pending ADR-016"**
  (`kt-floor-lead-acid.ts:163`), and **this ADR does not edit it**. Recording an owner is not
  fixing it — the string reaches customers unchanged at this commit.
- At roughly 950 lines after this sprint the document is past the length at which an ADR is read
  end to end — the cost of citing rather than asserting.

### Neutral

- **No runtime behaviour changes.** No file under `src/` is edited by this sprint or by any before
  it, so every calculated number, the bundle and cold start are unchanged **by construction**. The
  §8.A probe that *asserts* that against a live preview is **Sprint 6's deliverable; it is not built
  and has not been run at this commit.**
- `adr/ADR-INDEX.md` gains **exactly one row**; its pre-existing gaps are recorded under
  [References](#references), not repaired.

---

## References

**Standard and source material** — `docs/references/IEEE485-SOURCES.md`, 112 lines, the only citable
record of what each clause establishes; the clauses this ADR uses are tabulated at `:101-108` above
(§6.5 step (j) `:35-37`, §6.4.3 `:39-51`, §6.3.3 `:76-79`, §6.3.4 `:81-86`, Scope `:99-103`, *"Still
not settled by the standard"* `:105-112`). **IEEE Std 485-2020 itself is licensed to a single named
user, is gitignored, and is never opened, committed or quoted at length here** — no claim in this
document is taken from it directly.

**Sibling ADRs — all three on disk and read directly on this checkout**, which is why no `git show`
against a remote branch appears anywhere in this document; the spec's retrieval instruction names a
ref that no longer resolves, as `:86-97` records. Line counts are `wc -l` here and will drift.

- `adr/ADR-015-section-method-adjudication.md` — 1,009 lines, **Accepted 2026-08-22**, indexed `ADR-INDEX.md:22`; the section method, entry `[0]`.
- `adr/ADR-016-capacity-rating-factor-kt.md` — 1,007 lines, **Accepted 2026-08-23**, indexed `:23`; `Kt` provenance/normalisation/scope, entry `[1]`, #714 and #715.
- `adr/ADR-017-temperature-voltage-window-procurement.md` — 1,012 lines, **Accepted 2026-08-19**, indexed `:24`; temperature, voltage window, procurement, entry `[2]`; states DP-24 and DP-43.

**In-repo evidence, all four verified present at this commit** —
`docs/architecture-status/EBATT-420-capacity-fraction-derivation.md`, the ratified VRLA curve (k)
cites · `docs/architecture-status/EBATT-419-sub-hour-floor.md` ·
`scripts/audit/data/EBATT-408-raw-output.json`, the committed catalogue capture behind **(k.2)**'s
2,813 rows · `src/__tests__/scripts/ieee485-capacity-fraction-derivation.test.ts`.
**This spec** — `docs/agent-comms/EBATT-438/SPEC.md` · the sprint plans
`docs/plans/EBATT-438-implementation-plan.md` and
`docs/plans/EBATT-438-sprint{2,3,4,5,6}-implementation-plan.md`, all six present at this commit ·
`scripts/verify-ebatt-438-out-of-range-runtime.ts`, the §8.A probe — **landed in Sprint 6, in the
tree at this commit** (verified present, wired into `package.json` and
`.github/workflows/e2e-runtime-acceptance.yml` in the same commit).

**Issues — cited by their in-repo grounding, not by the tracker**, which the dispatch that wrote
this section could not read: **#700** sub-hour undersizing (`IEEE485-SOURCES.md:86`, `ADR-017:525`)
· **#705** what `Kt(t)` equals (`ADR-015:446`, `:484`, `:622`) · **#714** the Annex A attribution
(`ADR-016:217`, `:236`) · **#715** the missing-table fallback (`ADR-016:30`, its Sprint 4 row, and
landed `ADR-018:440-441`, `:546-548`) · **#304** the drawings-500 precedent behind the Runtime
Acceptance gate (`.claude/rules/quality-gates.md:32`).

**The ADR-INDEX gaps — recorded, deliberately not repaired.**
`ADR-013-floating-ui-react-popover.md` and a duplicated `ADR-012-cosmic-ui-design-system.md` are on
disk with **no row** — pre-existing, outside this item's scope. **Each dispatch appends only its own
row:** this one appended the ADR-018 row after the ADR-017 row at `ADR-INDEX.md:24`, changing no
other line of that file.

---

## Status of this ADR

**Six of six. This document is complete.**

| Sprint | Content | Status |
| --- | --- | --- |
| 1 | Front matter, Context, scope boundary, source retrieval, **(b)**'s evidence census | `c636ad73` |
| 2 | Ruling **(b)**, its provenance, DP-24 satisfaction, direction for P09 | `d5d47821`, corrected `20fad46c` |
| 3 | Ruling **(k)** part 1 — the five-surface census, catalogue range, precedents | `0d20dea6` |
| 4 | Ruling **(k)** part 2 — the ruling, the owner-verify marker, the owner's options, the stale-note defect | `f0b2eb26` |
| 5 | Cross-ADR contracts, Consequences, References, the `adr/ADR-INDEX.md` row | `7e8e167c`, corrected `15b0b9e1` |
| **6** | The §8.A runtime probe and its CI wiring | **this commit** |

**What Sprint 6 landed.** `scripts/verify-ebatt-438-out-of-range-runtime.ts`, wired into
`package.json` (`verify:runtime:ieee485-out-of-range`) and the `ebatt-269-runtime` job of
`.github/workflows/e2e-runtime-acceptance.yml` in the same commit, so it cannot ship unwired.
Two cookie-free POSTs against a real Workers preview: legs **A**/**B** assert the 480-minute
production case still returns `requiredCellCapacity` 120 and the three-note `complianceNotes`
array — this documentation-only ADR moved nothing — and leg **C** holds a 1,440-minute cycle,
asserting `worstCaseKt` and `periods[0].Kt` are the clamped `1.0` while `complianceNotes` is
byte-identical to leg B's. **Leg C is a census pin, not an endorsement:** that byte-identity *is*
the finding — nothing in the response discloses that the tabulated range ended at 480 minutes,
which is **(k.7)**'s claim/effect matter, now resting on the deployed edge rather than on a source
grep. Leg C asserts **no** capacity literal: the clamp is load-independent, whereas a capacity at
0.5 kW is pinned by no merged suite. When the owner rules **(k.6)** and P14/P15 implement it, leg C
is inverted in that same commit, citing this ADR.

**Ruled:** **(b)** in full — including **(b.11)**'s reference-only direction for P09 and its
`maxDOD` warning carve-out — and **(k.7)**'s three claim/effect matters. **Open by ruling rather
than by omission:**

- **The out-of-range rule (k) itself**, under the live OWNER-VERIFY marker at **(k.6)** (`:557`,
  ruling block `:559-563`). The census, the two implementation constraints and the framed options
  are here; the decision is the owner's, and no sentence in this document may be cited as making it.
- **ADR-017's ruling (e)** — which capacity figure a customer procures against. `ADR-017:816-819`
  holds that *"P09 must not pick a number"*; this ADR concurs at **(b.10)** and does not narrow it.

**Scope note carried from `IEEE485-SOURCES.md:99-103`:** IEEE 485 covers **lead-acid only**, vented
and VRLA; lithium and NiCd are out of the standard's scope entirely (NiCd sizing is IEEE 1115).
Both siblings carry the same note, and every ruling above is a lead-acid ruling.
`adr/ADR-INDEX.md` gained its ADR-018 row **in this commit**, held to the late sprint on purpose:
ADR-015, ADR-016 and ADR-017 were appending to that same table from concurrent dispatches, and an
early append would have turned a one-row addition into a merge conflict. See
[References](#references).

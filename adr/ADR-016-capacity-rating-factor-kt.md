# ADR-016 — Capacity Rating Factor (Kt): Provenance, Normalisation and Scope

**Status:** Accepted
**Date:** 2026-08-23
**Decision-makers:** Vanya (owner), EBATT-435 pipeline (planner / builder / reviewer)
**Companion documents:**

- [IEEE 485 source material — what each clause establishes](../docs/references/IEEE485-SOURCES.md)
- [Catalogue VRLA capacity-fraction derivation](../docs/architecture-status/EBATT-420-capacity-fraction-derivation.md)
- [ADR-015 — section method adjudication](ADR-015-section-method-adjudication.md)
- [ADR-017 — temperature, voltage window, procurement](ADR-017-temperature-voltage-window-procurement.md)

> Numbered 016 because 001–014 are taken (`ls adr/` immediately before this file was written;
> note `adr/` already holds two ADR-012s, so check the directory rather than the last number you
> remember). The slug `ADR-016-*` was verified free immediately before writing. **ADR-015**
> (section method) and **ADR-017** (temperature, voltage window, procurement) are both on disk
> and **Accepted**; **ADR-018** (depth of discharge) is not on disk here yet. `ADR-017:14-15`
> still records that ADR-015, ADR-016 and ADR-018 *"are not on disk here yet"* — that note
> predates ADR-015 and this file. **This ADR does not edit ADR-017 to correct it**; that file
> belongs to EBATT-418.

> **This ADR is authored incrementally across six sprints, and it is complete only when Sprint 6
> lands.** Progress at this commit:
>
> | Sprint | Adds | Landed |
> | --- | --- | --- |
> | 1 | front matter, Context, scope boundary, source retrieval, **(g)** what a capacity rating factor is | yes — `957e04ad` |
> | 2 | **(l)** the Annex A attribution, **(l.ii)** the site census | yes — `d6acb3eb`, corrected `b69c4e83` |
> | 3 | **(l.i)** the percentile, **(l.iii)** `vla`, ratification of the EBATT-420 derivation | yes — `a41e1283`, corrected `33ff5c99` |
> | 4 | **(a)** normalisation basis, **(j)** basis mismatch, **(j.ii)** out-of-scope chemistries, **#715** | yes — `235d5dd5`, corrected `b59738c7` |
> | 5 | PRD §8.8 row 8.2, cross-ADR contracts, Consequences, References, the `adr/ADR-INDEX.md` row | **yes — this commit** |
> | 6 | the §8.A runtime probe and its CI wiring | no |
>
> **(g), (l), (l.ii), (l.i), (l.iii), (a), (j), (j.ii), #715 and PRD §8.8 row 8.2 are ruled at this
> commit**, with the EBATT-420 ratification. **Row 8.2's recommendation stays owner-gated** under a
> live `UNVERIFIED` marker, and **(a)** — though ruled — leaves *which* basis replaces 480 min
> owner-gated under a second. A reader of this commit alone must not conclude the adjudication is done.

> **Base — DP-26.** Working branch `iwo/EBATT-435`, base commit **`2ece5069`**, which is
> `origin/main` at authoring time. Every `file:line` below was re-read against that tree; the spec
> was authored against `iwo/EBATT-429` @ `8093f9b4`, and no anchor is carried across unchecked.

---

## Context

The shipped IEEE 485 engine divides by a dimensionless `Kt` read from four hard-coded tables
(`src/lib/calculations/server/tables/kt-factors.ts`), attributes those values to *"IEEE Std
485-2020 Annex A tables"* (`kt-factors.ts:3`), and prints a version of that attribution in the
paid deliverable. Nothing in the repository states what a capacity rating factor **is**, which
of two different quantities the tables hold, what normalisation basis they assume, or where
values may legitimately come from. This ADR settles those questions.

### What is open — the matters this ADR carries

Named here so a reader knows the scope. **None of them is ruled in this section**; all but PRD
§8.8 row 8.2 are ruled in their own sections below.

- **Sprint 1:** **(g)** — what a capacity rating factor is, and where its values may come from.
- **Sprint 2:** **(l)** the Annex A attribution; **(l.ii)** the site census.
- **Sprint 3:** **(l.i)** the sub-hour percentile; **(l.iii)** whether a `vla` floor
  may borrow `vrla`'s; and ratification of the EBATT-420 catalogue derivation.
- **This commit (Sprint 4):** **(a)** the 480-min normalisation basis; **(j)** the nameplate basis
  mismatch; **(j.ii)** the `vla` / `nicad` / `lithium` tables; **#715** the missing-table fallback.
- **Sprint 5:** **PRD §8.8 row 8.2** — is `C_t` cell-conditional from the start, collapsing the two
  stages into one computation? **Owner-gated**, and assigned to ADR-016 by
  `docs/prds/IEEE485-DCSC-RELATIONSHIP.md`.

### The commercial exposure

The exposure is commercial, not academic. `src/components/tools/IEEE485PDFReport.tsx:696` prints
*"• Capacity Rating Factors (Kt) from IEEE 485-2020 Annex A tables"* in the **paid** deliverable,
and `src/components/tools/LegacyIEEE485SizingCalculator.tsx:1820` prints *"Where Kt is the
Capacity Rating Factor from IEEE 485-2020 Annex A,"* in user-facing educational copy. Ruling
**(l)** adjudicates both in Sprint 2. **This ADR edits neither file**, in this commit or any
later one — the wording of an in-product claim surface belongs to the sibling programme
`ieee485-claims-2026-08`, whose item EBATT-424 already replaced the **engine-emitted** wording
with `IEEE485_KT_PROVENANCE_PREFIX` (`constants-public.ts:298-299`) and the **certificate**
wording with `IEEE485_KT_BASIS_LABEL` (`:314-315`) and `IEEE485_KT_DATA_SOURCE_LABEL` (`:311`).

### Scope boundary — this ADR rules, it does not implement

**No sentence in this document instructs an edit to any file under `src/`.** Every code
reference below is a citation of what the code does today, recorded so that the items which do
implement — **P14** (voltage-window inputs), **P15** (the per-class envelope) and the claim-surface
items of `ieee485-claims-2026-08` — have an unambiguous target. Changing the engine, the tables or
any printed string is their work, not this ADR's and not this commit's: the sprint that wrote
this section changed **zero runtime bytes**.

### Source retrieval — where the clause text comes from

IEEE Std 485-2020 is **licensed to a single named user**, is gitignored (`docs/IEEE485_Standard/`),
and must never be committed or quoted at length. No claim in this ADR is taken from the standard
directly. The citable artifact is `docs/references/IEEE485-SOURCES.md` — **112 lines**, 6,563
bytes, in the working tree, merged by PR #719 and read in full while this section was written.
Line anchors of the form `IEEE485-SOURCES.md:NN-NN` below resolve against it at `2ece5069`.

`ADR-017:54-71` states the retrieval discipline in full and it applies here unchanged: every
clause claim is only as strong as that findings file, and if the file cannot be retrieved,
**stop** — do not reconstruct a clause number from memory.

---

## Ruling (g) — What a capacity rating factor is

The whole of §6.4.3 as this repository records it is `IEEE485-SOURCES.md:39-51`. Every claim
below carries its own narrower anchor into that range.

### (g.1) `R_t` and `K_t` are two different quantities

- **`R_t`** is *"amperes each **positive plate** supplies for `t` min at 25 °C to a definite
  minimum cell voltage"*, and `C_t = R_t` (`IEEE485-SOURCES.md:41-42`). Its units are amperes per
  positive plate.
- **`K_t`** is *"the ratio of rated Ah capacity (at a standard time rate) to the amperes the cell
  supplies for `t` min"*, and `C_t = 1/K_t`, *"so `F = max Σ [A_P − A_(P−1)] K_t`"*
  (`IEEE485-SOURCES.md:43-44`). Taking that definition at its word, it is an ampere-hour capacity
  over a current — dimensionally a time, not amperes per plate.

Both define the same `C_t` that the §6.4.2 sizing equation divides by (`IEEE485-SOURCES.md:21`),
which is precisely why they are confused: `C_t` accepts either, but not interchangeably.

### (g.2) `R_t ≠ 1/K_t` — different units

`IEEE485-SOURCES.md:45` states it in four words: *"`R_t ≠ 1/K_t` — different units."*

**This is the confusion ruling (g) exists to end.** `R_t` is per positive plate; `K_t` is per
cell and referenced to that cell's rated capacity. A number lifted from an `R_t` source and used
where the engine expects a `K_t`-shaped value — or the reverse — is wrong by a factor that varies
with plate count, and no amount of interpolation recovers it. Any future work that sources `Kt`
values must state **which of the two quantities** its source publishes before a value is
accepted.

### (g.3) The values must be manufacturer-derived and cell-specific

`IEEE485-SOURCES.md:46-47`, quoted verbatim:

> **"The values are obtained from battery manufacturers for each positive plate design and
> various minimum cell voltages."** There is no generic table in the standard.

**RULED:** anything labelled IEEE 485 sizing requires **manufacturer-derived, cell-specific**
capacity rating values, keyed to a positive-plate design and a minimum cell voltage. A single
table applied to every product of a chemistry is not what §6.4.3 describes.

This is now backed by **clause text**, not inferred from the Annex A argument. The structural
argument — that Annex A is informative, that its curve is a hypothetical cell from a fictional
company, and that the shipped attribution is therefore false — is ruling **(l)** and lands in
Sprint 2. **(g.3) stands on `:46-47` alone and does not depend on (l).**

### (g.4) The formula shape is sound — this ADR concurs with ADR-015

`IEEE485-SOURCES.md:48-51`:

> Note: the engine's dimensionless table with `ΔA × (t/60) / Kt_shipped` is algebraically
> equivalent to `ΔA × K_t` **if** the shipped value is a capacity fraction `C(t)/C_rated`.
> The per-period formula shape is therefore sound; the defects are the `t` used, the
> discarded negatives, and the values themselves.

**`ADR-015:178-209` already ruled this**, and ADR-016 **concurs**. ADR-015's pull-quote
(`ADR-015:195-205`) bounds the fix to three things — the `t` used, the discarded negatives, and
*"the values themselves — the shipped `Kt` table's provenance and correctness, which are
**ADR-016's**, not this ADR's"* (`ADR-015:201-202`).

**ADR-016 accepts that item-3 handover.** Provenance and correctness of the shipped tables are
this ADR's to rule, and Sprints 2–4 rule them. Nothing in this document originates the
formula-shape position; it cites ADR-015's.

The operative sentence for an implementer: **the engine's `(loadChange × timeToEnd) / 60 / Kt` at
`engine-ieee485.ts:172-173` is that same product, so a reader of (l) must not conclude the engine
needs replacing.** Whether the shipped values *are* capacity fractions is a separate question,
ratified below in this commit.

### (g.5) EODV is the key `K_t` is meaningless without

`K_t` is defined against *"a definite minimum cell voltage"* (`IEEE485-SOURCES.md:41-42`) — the
end-of-discharge voltage, EODV. A capacity rating factor quoted without one names no point on a
rating curve.

The engine has no such input: `ieee485InputSchema` (`src/lib/calculations/shared/schemas.ts:24-40`)
accepts `loads`, `batteryType`, `temperature`, `designMargin`, `systemVoltage` and an optional
`agingFactor`, and nothing that carries a minimum cell voltage. The shipped tables are therefore
keyed on duration alone.

**P14 owns adding EODV as a first-class input** — `ADR-017:44` records P14 as the voltage-window
inputs item. **This ADR does not schedule P14 and does not specify its fields.** It states the
requirement P14's lookup must satisfy: a capacity rating value is selected by *(cell design,
minimum cell voltage, duration)*, and (g) governs that lookup when it exists.

> **RULING (g): A CAPACITY RATING FACTOR IS A CELL-SPECIFIC, MANUFACTURER-DERIVED QUANTITY,
> KEYED TO A POSITIVE-PLATE DESIGN AND A MINIMUM CELL VOLTAGE.** `R_t` and `K_t` are distinct
> quantities in distinct units and `R_t ≠ 1/K_t` (`IEEE485-SOURCES.md:41-45`); §6.4.3 obtains
> both from manufacturers *"for each positive plate design and various minimum cell voltages"*
> (`:46-47`); and there is no generic table in the standard from which either could be read.
> The engine's per-period term structure is **not** implicated — ADR-016 concurs with
> `ADR-015:195-205` that the formula shape is sound and accepts its item-3 handover of table
> provenance and correctness.
>
> **(g) settles what the quantity is and where values may come from. It does not settle** the
> 480-min normalisation basis **(a)**, the nameplate basis mismatch **(j)**, whether the shipped
> `vla`, `nicad` and `lithium` tables may carry an IEEE 485 attribution **(j.ii)**, or the truth
> of the Annex A attribution **(l)**. **All four are ruled in their own sections below**, each on
> its own argument rather than on (g) — though (a) and (j) use (g)'s definition of `K_t`'s basis.

---

## Ruling (l) — The Annex A attribution is false

`kt-factors.ts:3` states *"Values from IEEE Std 485-2020 Annex A tables."* This ruling settles
whether that sentence is true. It is not — and the defect is stronger than "unverifiable". The
whole of what this repository records about Annex A is `IEEE485-SOURCES.md:53-58`, quoted
verbatim and in full:

> ### Annex A — informative
>
> Titled "Battery and cell sizing **examples**". Built on *"Figure A.3 — Hypothetical
> composite rating curve for XYZ cell manufactured by ABC Company."* **All annexes A–H are
> informative.** Any claim that shipped Kt values come "from IEEE Std 485-2020 Annex A
> tables" is false — see issue #714.

### The chain

1. Annex A is titled *"Battery and cell sizing **examples**"* (`:55`). It is a worked-example
   annex — it demonstrates the method of §6.4 on a specimen; it does not publish reference data.
2. The curve those examples are built on is *"Figure A.3 — Hypothetical composite rating curve
   for XYZ cell manufactured by ABC Company"* (`:55-56`). The cell is **hypothetical** and the
   manufacturer is **fictional**. A number read off that figure characterises nothing that
   exists.
3. **All annexes A–H are informative** (`:57`). Nothing in Annex A is normative, so nothing in it
   can be cited as the authority for a shipped value.
4. Therefore **no generic Kt table exists in IEEE 485** — not in Annex A, not anywhere, and not
   for any chemistry. There is no artefact of the shape `Annex A Table A.1`.
5. Therefore `kt-factors.ts:3` is **false, not merely unverifiable.** The distinction is the
   point of this ruling: an unverifiable claim might be true but unchecked, and the remedy would
   be to check it. This claim cannot be true, because there is no table from which the four
   shipped tables could have been taken. Whatever they are, they are not that.

Filed under issue **#714**. **(l) and (g.3) are independent routes to the same place.** (g.3)
already ruled, from `IEEE485-SOURCES.md:46-47` alone, that §6.4.3 obtains capacity rating values
from manufacturers *"for each positive plate design and various minimum cell voltages"* — a
clause-text argument. (l) is a structural argument about what an informative annex is. **Neither
rests on the other**, and defeating one would leave the other standing.

### What (l) does not settle

- **Where the shipped values actually came from**, and whether they are capacity fractions
  `C(t)/C_rated` in the sense (g.4) requires. That is ratified below in this commit, against
  EBATT-420.
- **Whether `vla`, `nicad` or `lithium` may carry an IEEE 485 attribution at all.** That is
  **(j.ii)**, ruled below, and it turns on chemistry scope, not on annex structure. (l) is
  deliberately settled on structure alone so the two arguments stay separable: the
  chemistry-scope premise has been advanced and **retracted** once already in this repository
  (`ieee485-methodology-claims-guard.test.ts:93-112`), and (l) must not inherit its fate.
- The sub-hour percentile **(l.i)** and the `vla` borrow **(l.iii)** — both ruled below in this
  commit, after (l.ii).
- **Naming the annex is not what is ruled false.** Two propositions must not be blurred. *Naming
  Annex A as a data source* remains legal: G10 (`ieee485-methodology-claims-guard.test.ts:283`)
  forbids only naming the annex as Kt's **normative authority**, and the guard's own rationale
  (`:106-108`) records that a blanket ban *"would forbid naming the annex as what it is,
  informative examples"*. What (l) rules false is the **provenance** claim — that the shipped
  numbers were taken from a table in the standard. Both propositions hold at once.

> **RULING (l): THE ANNEX A ATTRIBUTION IS FALSE, NOT MERELY UNVERIFIABLE.** Annex A is an
> informative *"Battery and cell sizing examples"* annex built on a *"Hypothetical composite
> rating curve for XYZ cell manufactured by ABC Company"*, and all annexes A–H are informative
> (`IEEE485-SOURCES.md:53-58`). **No generic Kt table exists in IEEE 485, for any chemistry.**
> `kt-factors.ts:3`'s *"Values from IEEE Std 485-2020 Annex A tables"* therefore names a source
> that does not exist. **(l) is settled on annex structure alone**: it does not rest on (g), on
> chemistry scope, or on where the values did come from — that is ratified below in this commit.
> **Naming the annex as a data source is not ruled false**; only the provenance claim is.

### (l.ii) The site census

**Method, and its limits.** Verified at branch `iwo/EBATT-435`, commit **`0e2208af`**.
`git diff --stat 2ece5069 0e2208af -- src/ scripts/ package.json .github/` is **empty**, so the
tree described here is byte-identical under `src/` to the base recorded at :38-40 and Sprint 1's
anchors still resolve. Every anchor below was re-read at `0e2208af` before being printed.

The census is **by grep and by propagation**, because grep alone is insufficient: the engine emits
its Kt note into `complianceNotes` at `engine-ieee485.ts:263-267`, and **seven** modules consume
it without containing the string themselves — four rendering plus three forwarding, declared at
`ieee485-floor-notice-surface-guard.test.ts:112-124`. That note now carries the EBATT-424
wording, so the propagation surface is clean; had it not been, no grep would have found it.

**The ten-site list this spec inherited is four months stale:** six of its ten were remediated by
**EBATT-424** (`ieee485-claims-2026-08`), and five anchors have moved. The *"anchor at
`0e2208af`"* column supersedes the inherited one wherever they differ.

#### Table 1 — the ten inherited sites

| # | Inherited anchor | Anchor at `0e2208af` | State |
| --- | --- | --- | --- |
| 1 | `kt-factors.ts:3` | unchanged | **LIVE** — *"Values from IEEE Std 485-2020 Annex A tables."* |
| 2 | `utils-math.ts:11` | unchanged | **LIVE** — *"…Kt factor interpolation per Annex A recommendation."* |
| 3 | `engine-ieee485.ts:204` | **`:263-267`** (import `:12`; prefix interpolated `:265-266`) | **REMEDIATED** — emits `IEEE485_KT_PROVENANCE_PREFIX`; no `Annex A` in the file |
| 4 | `IEEE485ComplianceCert.tsx:58-64` | comment `:58-64`; `getKtBasisLabel()` **`:65-67`** returning `IEEE485_KT_BASIS_LABEL` at `:66`; consuming row **`:82`** | **REMEDIATED** — retraction comment stands |
| 5 | `IEEE485ComplianceCert.tsx:155` | `:155` is `fontSize: 10,` in the `methodBullet` style block (`:154-159`) | **REMEDIATED** — no `Annex A` anywhere in the file |
| 6 | `IEEE485PDFReport.tsx:696` | unchanged | **LIVE** — in the **paid** deliverable |
| 7 | `LegacyIEEE485SizingCalculator.tsx:1820` | unchanged | **LIVE** — user-facing educational copy |
| 8 | `compliance-cert-ieee485.test.ts:333-344` | block **`:333-345`**; assertion **`:343`** | **INVERTED** — `expect(ktRow).not.toMatch(/Annex\s+A/i)`, all four chemistries |
| 9 | `compliance-cert-ieee485.test.ts:229-233` | block `:229-233`; assertion **`:231`** | **INVERTED** — `expect(rows[6].parameter).toContain('§6.4.3')` |
| 10 | `ieee485-characterization.test.ts:122-126` | unchanged (entries `:123-125`) | **REMEDIATED** — the pinned array carries the EBATT-424 wording; no `Annex A` |

**Four remain LIVE: sites 1, 2, 6 and 7.** Sites 3, 4, 5 and 10 were remediated; 8 and 9 were
inverted. Five inherited anchors were wrong and are corrected above (rows 3, 4, 5, 8, 9).

#### Table 2 — the rest of the repository

A case-insensitive sweep for `Annex\s+A` over the working tree at `0e2208af` — excluding
`node_modules`, `.git`, build output, the gitignored `docs/IEEE485_Standard/`, this file, and the
pipeline's own artefact directories (`docs/plans`, `docs/agent-comms`, `docs/reviews`,
`docs/test-reports`, `docs/architecture-status`) — returns **42 hits across 14 files**, of which
only **4** are Table 1 sites — its four **LIVE** ones; the other six match nothing, remediation
having removed the string. Table 2 classifies all 42, so the other **38** are not unfinished work.

| Class | Count | What it is | Anchors |
| --- | --- | --- | --- |
| **LIVE OFFENDER** | **4** | Attributes shipped Kt values to an Annex A table | `kt-factors.ts:3`, `utils-math.ts:11`, `IEEE485PDFReport.tsx:696`, `LegacyIEEE485SizingCalculator.tsx:1820` |
| **RESIDUAL** | **1** | A source comment that names the in-repo table *as* "the Annex A table" | `shared/types.ts:29` |
| **GUARD — aligned with (l)** | **28** | Test, constant and probe code that **forbids** the claim or records its retraction | `ieee485-methodology-claims-guard.test.ts` ×19 (rationale `:93-112`; G10 `:283`; failure messages `:333-390`), `compliance-cert-ieee485.test.ts` ×4 (`:223-224`, `:325`, `:330`), `verify-ebatt-424-provenance-runtime.ts` ×3 (`:4`, `:283`, `:295`), `constants-public.ts:281`, `method-content.test.tsx:34` |
| **DIAGNOSTIC** | **3** | Names the *pre-remediation* Kt value in a runtime probe, without endorsing it | `verify-ebatt-419-sub-hour-floor-runtime.ts:106`, `:213`, `:217` |
| **DOCUMENTARY** | **6** | Prose about the attribution | `IEEE485-SOURCES.md:53`, `:57`; `IEEE485-DCSC-RELATIONSHIP.md:552`, `:553`, `:556`; `e2e-runtime-acceptance.yml:724` |
| **Total** | **42** | | |

**`method-content.test.tsx:34` is the trap in this table.** A grep reads it as an eleventh
offender. It is not: it is one entry of a `FORBIDDEN_CLAIMS` array (`:29-37`), introduced under
the comment *"the Legacy methodology panels asserted these; none is traceable to
engine-ieee485.ts, so no body may reintroduce them"* and iterated at `:76`. It **forbids**
`Annex A` in the methodology-panel bodies — a guard aligned with (l), whose deletion would reopen
the very defect (l) rules against. The same reading error applies to the other 27 guard-class
hits, most of which quote the false claim precisely in order to assert against it.

**The residual is listed apart deliberately.** `shared/types.ts:29` reads *"…rather than taken
from the shipped Annex A table."* No customer sees this server-side type comment and it claims no
provenance, but it does name the in-repo table by the attribution (l) rules false. It was **not**
in the inherited ten-site list.

#### The six remediations are ratified

EBATT-424's replacement shape is correct under (g) and (l), and this ADR **endorses it as the
target the live sites should converge on**: attribute the **method** to §6.4.3 and the **data**
to the in-repo catalogue, naming neither the annex nor a table that does not exist.

| Path | Constant | Anchor | Consumed at |
| --- | --- | --- | --- |
| engine note | `IEEE485_KT_PROVENANCE_PREFIX` | `constants-public.ts:298-299` | `engine-ieee485.ts:12` → `:265-266` |
| certificate, system-parameters row | `IEEE485_KT_BASIS_LABEL` | `:314-315` | `IEEE485ComplianceCert.tsx:19` → `:66` → row `:82` |
| certificate, assumptions row | `IEEE485_KT_DATA_SOURCE_LABEL` | `:311` | `IEEE485ComplianceCert.tsx:20` → `:117` |

`IEEE485ComplianceCert.tsx` is the already-correct surface and is the pattern to copy. Note the
constant→surface mapping: `IEEE485_KT_PROVENANCE_PREFIX` is consumed by the **engine only**, not
by the certificate. :75-76 above asserted otherwise and is corrected in this commit.

#### This ADR does not order re-pinning

The inherited plan instructed *"ENUMERATE THEM and RE-PIN the three DELIBERATELY."* **That
instruction is discharged, not pending.** Sites 8, 9 and 10 were not deleted-to-green: `:343`
asserts `not.toMatch(/Annex\s+A/i)` across `vrla`, `vla`, `nicad` and `lithium`; `:231` asserts
`toContain('§6.4.3')`; and `ieee485-characterization.test.ts:122-126` pins the engine's exact
notes array, which now carries the EBATT-424 wording. Each was **rewritten in place to assert the
opposite** of what it once required — which is the outcome (l) endorses.

**Re-pinning any of them to assert `Annex A` would be a regression, and this ADR does not order
it.** The same holds for all 28 guard-class sites in Table 2. Nothing in this document may be
read as authorising the deletion, weakening or inversion of a guard.

#### The four live sites — ownership and exposure

They are claim-surface work, not adjudication. **This ADR does not edit them and does not schedule
another programme's item** — claim surfaces belong to `ieee485-claims-2026-08`. Exposure varies:

| Site | Surface | Exposure |
| --- | --- | --- |
| `IEEE485PDFReport.tsx:696` | **paid deliverable** | Highest — a paying customer receives the false attribution in writing |
| `LegacyIEEE485SizingCalculator.tsx:1820` | user-facing educational copy | High — customer-visible in the running app |
| `kt-factors.ts:3` | server-only source comment | Low — no customer sees it; it misleads the next engineer |
| `utils-math.ts:11` | server-only source comment | Low — as above, and it additionally attributes the *interpolation method* to an annex "recommendation" |

All four are **live at this commit**. Nothing in this document has changed any of them.

#### The PRD's mandate/forbid contradiction is discharged

`docs/prds/IEEE485-DCSC-RELATIONSHIP.md:556-559` records that the repo *"both **mandates and
forbids** the string `Annex A`"*. **Both halves are stale at `0e2208af`:**

- The "mandates" half cites `compliance-cert-ieee485.test.ts:175,257`. Those assertions no longer
  require `Annex A`; EBATT-424 inverted them to `:231` and `:343` (Table 1, sites 9 and 8).
- The "forbids" half cites `ieee485-methodology-claims-guard.test.ts:74`. `Annex A` is no longer
  in that list. The guard's rationale block (`:93-112`) records its removal, and G10 (`:283`) now
  forbids the narrower thing — naming the annex as Kt's normative authority — while permitting
  the annex to be named for what it is.

**Nothing in the repository mandates the string. The contradiction has resolved.** **This ADR
does not edit that PRD** — the stale note is another programme's to correct.

> **RULING (l.ii): THE ATTRIBUTION IS LIVE AT FOUR SITES PLUS ONE RESIDUAL COMMENT; EVERYTHING
> ELSE MATCHING `Annex A` IS A GUARD, A DIAGNOSTIC OR PROSE, AND MUST STAY.** Of **42** matches at
> `0e2208af`, **4** are live offenders (`kt-factors.ts:3`, `utils-math.ts:11`,
> `IEEE485PDFReport.tsx:696`, `LegacyIEEE485SizingCalculator.tsx:1820`), **1** is a residual
> comment (`shared/types.ts:29`), and **37** are guards, diagnostics or documentation. **The
> "re-pin the three" instruction is discharged** — sites 8, 9 and 10 were inverted, and re-pinning
> them would be a regression. **EBATT-424's replacement shape is ratified** as the convergence
> target: method to §6.4.3, data to the in-repo catalogue. **This ADR edits no claim surface and
> schedules no item**; the four live sites belong to `ieee485-claims-2026-08`.

---

## Ratification of the EBATT-420 derivation

Ruling (l) established that the shipped tables did **not** come from IEEE 485. This section
settles the companion question (l) left open — **where a defensible capacity-fraction curve for
`vrla` does come from** — and the answer is already committed:
`docs/architecture-status/EBATT-420-capacity-fraction-derivation.md` (**325 lines**), derived
offline from the production capture `scripts/audit/data/EBATT-408-raw-output.json`. **This ADR
ratifies that record by citation: it re-derives nothing**, re-runs no audit, opens no production
database.

### The curve, and the size of the divergence

Ten of the record's **seventeen** rows (`EBATT-420…md:92-110`), spanning the range; the omitted
seven (45, 90, 180, 240, 360, 720, 1200 min) are consistent with these and five of them have no
shipped counterpart. Shipped values confirmed against `kt-factors.ts:11-22`.

| Duration | n | Derived median Kt | Shipped `vrla` | Shipped ÷ derived |
| --- | --- | --- | --- | --- |
| 5 | 97 | 0.1956 | 0.439 | **2.244** |
| 10 | 97 | 0.3026 | 0.536 | 1.771 |
| 15 | 128 | 0.3336 | 0.596 | 1.786 |
| 30 | 128 | 0.4643 | 0.711 | 1.531 |
| 60 | 128 | 0.6256 | 0.822 | 1.314 |
| 120 | 182 | 0.7312 | 0.908 | 1.242 |
| 300 | 182 | 0.9067 | 0.988 | 1.090 |
| 480 | 182 | 1.0000 | 1.000 | 1.000 |
| 600 | 182 | 1.0399 | — | — |
| 1440 | 151 | 1.1719 | — | — |

**`n` is not constant down that column and must not be read as one population**: it counts the
series carrying a row at that duration, and *falls* to 151 at 1440 min. The shipped table stops
at 480 min, so the last two rows have no counterpart.

**Do not describe this divergence as "monotonic".** The record forbids the word outright at
`:114-119`, correcting a blocked predecessor that used it, and its formulation is the one to
restate: the divergence *"grows as duration falls, from 1.090× at 300 min to 2.244× at 5 min,
with one inversion at the 15 → 10 min step"* (1.7864 → 1.7714), and *"any restatement of this
curve that reintroduces the word 'monotonic' is wrong."*

The shipped table therefore reads **2.244× high** against catalogue evidence at 5 minutes, and
because the engine *divides* by `Kt`, high reads **understate** required capacity — the unsafe
direction. That is what made an interim floor necessary, and what (l.i) governs.

### Population (DP-29) — ratify 152, and the equal counts are a coincidence

The record closed its inherited `UNVERIFIED` marker with a **negative** result (`:154-176`),
against the blocked predecessor's claim that the 182 anchorable series were *"numerically the
same 182 of 213 that EBATT-408 classifies `measured`"*:

| Quantity | Value |
| --- | --- |
| Anchorable series | 182 |
| `measured` series | 182 |
| **Intersection — measured-and-anchorable** | **152** |
| **Symmetric difference** | **60** (30 each way) |

**The equal 182/182 counts are a coincidence**, refuted at `:173-176`; the inherited *"182
anchorable **or** 152"* framing predates that result and must not be repeated. The two
populations do different jobs and this ADR keeps them apart: the **182-series** curve above is
the wider comparison against the shipped table, while the **152-series** intersection is what any
*conservative bound* rests on — and is the population (l.i) below adjudicates.

> **RULING: THE EBATT-420 DERIVATION IS RATIFIED AS THE EVIDENCE BASE FOR `vrla` CAPACITY
> FRACTIONS.** Its curve, its populations and its method are adopted by citation of
> `docs/architecture-status/EBATT-420-capacity-fraction-derivation.md`; **this ADR re-derives
> nothing and re-runs nothing.** The population for a conservative bound is the **152
> measured-and-anchorable** series, not the 182 — the equal 182/182 counts are a coincidence
> (`:164-176`). The divergence from the shipped table **grows as duration falls, with one
> inversion at the 15 → 10 min step**, and the word "monotonic" is forbidden for it
> (`:114-119`). **Ratifying the derivation is not ratifying the shipped table:** the 2.244× gap
> at 5 min is the defect (l.i) bounds and P15 must close.

### (l.i) The percentile

`kt-floor-lead-acid.ts:14-16` marks the shipped sub-hour floor **"PROVISIONAL, PENDING ADR-016"**
and names this ruling as what fixes the percentile. This is that ruling.

#### What ships is not a plain percentile cut

The five committed grid values (`kt-floor-lead-acid.ts:93-97`, `vrla` only) against the record's
per-duration P10 cut over the same 152-series population (`EBATT-420…md:209-216`):

| Duration | Shipped floor | Record's P10 at that duration | Status |
| --- | --- | --- | --- |
| 5 | 0.1336 | 0.1336 (n=84) | measured |
| 10 | **0.1698** | **0.2315** (n=84) | **CONSTRUCTED** — borrowed from 15 min |
| 15 | 0.1698 | 0.1698 (n=113) | measured |
| 30 | 0.2955 | 0.2955 (n=113) | measured |
| 45 | **0.4879** | **0.5190** (n=84) | **CONSTRUCTED** — borrowed from 60 min |
| (60) | not floored — outside the range | 0.4879 (n=113) | the 45-minute borrow's source |

Three of the five are the measured cut; **two are not**, and both differ from the record's P10.

**Two phrases are forbidden here, each by its own source, and a later editor must reintroduce
neither.** *"Monotonic"* for the divergence curve (`EBATT-420…md:114-119`, above); and *"the
measured P10"* for this grid — `kt-floor-lead-acid.ts:28-29` states it in terms: *"Do NOT
describe this table as 'the measured P10' (record §2.1)."* The accurate formulation is the
source's own at `:27-28`: **the running minimum from the long end down.**

#### Why the construction was necessary — a population artefact, not physics

The raw per-duration cut is unusable as a floor curve because it **falls 0.2315 → 0.1698 across
10 → 15 min**. `kt-floor-lead-acid.ts:24-27` gives the cause: *"because the 29 OPzV series enter
the population only at 15/30/60 min; a floor curve that descended as duration rose would be a
population artefact, not physics."* `EBATT-420…md:267-270` attributes that inversion to the same
uneven coverage. A capacity fraction cannot fall as duration rises; this cut does, because the
population composition changes underneath it.

#### Direction check — both borrows are conservative, and "repairing" them is not

**The engine divides by `Kt` (`kt-floor-lead-acid.ts:109`), so a *lower* floor *raises* required
capacity**, and both constructed entries move downward — 0.1698 < 0.2315 and 0.4879 < 0.5190 —
so both are conservative. **An editor who "corrected" the 10-minute entry up to 0.2315 would
silently cut required capacity there by 27 %** (a factor of 1.363) — never mistake that for a fix.

#### A single percentile is the wrong instrument, and P15 supersedes it

The remaining defect is structural, not a wrong choice of number: because the population's
*composition* changes with duration, **no single percentile over it is conservative for every
construction class.** The record's per-class medians size the problem (`EBATT-420…md:255-267`) —
at 15 min, `ST` is **0.4108** (n=43) against `OPzV` **0.1704** (n=31), a **2.411× spread** inside
one chemistry, and `OPzV` carries **no 5-minute row at all**, *"absence, not zero"* (`:267`). A
per-class envelope — **P15** — is the right instrument; this ruling does not pre-empt its shape.

> **RULING (l.i): THE SHIPPED SUB-HOUR FLOOR IS RATIFIED AS THE INTERIM BOUND, AND IT IS P10
> RUNNING-MINIMUM-REPAIRED FROM THE LONG END DOWN — NOT A PLAIN PERCENTILE CUT.** P10 over the
> **152 measured-and-anchorable** series is the correct interim percentile; the 10- and
> 45-minute entries are **constructed** bounds borrowed from 15 and 60 min, both moving
> **downward**, which raises required capacity and is the conservative direction. The
> "PROVISIONAL, PENDING ADR-016" marker at `kt-floor-lead-acid.ts:14-16` is **discharged as to
> the percentile choice, and only as to that**: a single percentile remains the wrong instrument
> on the 2.411× `ST`/`OPzV` evidence, and is superseded by the per-class envelope **P15**.

**Two consequences, neither of which is an edit made here.**

1. **`SUB_HOUR_FLOOR_NOTE` (`kt-floor-lead-acid.ts:155-162`) goes stale on ratification.** It
   tells the customer the floor *"is provisional pending ADR-016"*, and that condition is now
   discharged. **This ADR does not edit that string, and nothing above should be read as saying
   it has been edited** — the wording is live and unchanged at this commit. The owners are
   **P15**, which `:14-16` records as removing or subsuming the floor, and the claim-surface
   programme `ieee485-claims-2026-08`, exactly as (l.ii) named them for the four live sites.
2. **No value and no test may be touched under this item.**
   `src/__tests__/calculations/ieee485-sub-hour-floor.test.ts` hard-pins all five grid values
   (`COMMITTED_FLOOR` `:35-41`; whole-object `toEqual` `:62-66`), so any percentile change is a
   test-breaking value edit against committed evidence — deliberately so. Because this ruling
   **ratifies what shipped**, nothing need change and no test may be re-pinned or weakened. That
   is a constraint on the reader, not a report of work done.

### (l.iii) The `vla` borrow

EBATT-419 floored `vrla` only and left `vla` alone, deferring the question here:
`FLOORED_CHEMISTRIES = ["vrla"]` (`kt-floor-lead-acid.ts:65`), with the rationale at `:60-63`
that *"the catalogue holds ZERO `vla` rows … so any `vla` floor would be invented rather than
measured. Borrowing `vrla`'s is ADR-016 ruling (l.iii)'s call, not this item's."* This is it.

**The evidence base, verified at this commit.** The committed capture
`scripts/audit/data/EBATT-408-raw-output.json` (1,003,569 B) carries exactly two chemistry
values — **2,962 `VRLA`** and **267 `LiFePO4`** — and a case-insensitive search of the whole file
for the substring `vla` returns **zero** occurrences. The (l.i) population is `vrla`-only, so a
`vla` floor drawn from it would assert something about a construction never measured.

**But "zero `vla` rows" describes the capture, not an invariant, and the gap is a live trigger.**
`scripts/import-batteries.ts:202` is not the only chemistry writer, as the inherited framing had
it: it reads `const chemistry = isLiFePO4 ? "LiFePO4" : "VRLA";`, but
`src/lib/atlas/promotion-writer.ts:55` types `chemistry: "VRLA" | "LiFePO4" | "NiCd" | "VLA"` and
upserts into the **same** `batteries` table (`:84`). A `VLA` row can therefore enter through
Atlas promotion at any time, and would be sized against the shipped `vla` table
(`kt-factors.ts:24-36`) with **no floor applied** — a table carrying exactly the attribution (l)
found false. **Whether production D1 holds such a row today is not established here:** this ADR
states only what the committed capture contains and that the write path exists, both verified,
and opens no production database.

**EBATT-419's restraint is ratified.** The guard at `kt-floor-lead-acid.ts:119-120` returns
`{ kt: tableKt, floored: false }` for any chemistry absent from the grid, and
`ieee485-sub-hour-floor.test.ts:120-129` pins that `vla`, `nicad`, `lithium` and an unknown
chemistry pass through unchanged. **That is correct and this ADR does not order it changed** —
leaving a chemistry unfloored is honest; giving it a borrowed floor would not be.

> **RULING (l.iii): A `vla` FLOOR MAY NOT BORROW `vrla`'s — NOT SILENTLY, AND NOT AT ALL ON
> PRESENT EVIDENCE.** The catalogue capture holds **zero `vla` series**, so a borrowed floor
> would be an invented number wearing a measurement's authority; `vla` is a different plate
> construction and nothing in the record licenses transferring a `vrla` cut onto it.
> **`FLOORED_CHEMISTRIES = ["vrla"]` is ratified as correct** (`kt-floor-lead-acid.ts:65`) and
> **DP-39 is recorded**: `vla` is unfloored *by decision on absent evidence*, not by oversight.
> **The exposure this leaves is named, not closed** — a `VLA` row promoted via
> `promotion-writer.ts:55` would be sized on an unfloored table whose attribution (l) ruled
> false. Closing it requires **measured `vla` data**, which is the catalogue's work and P15's.
> **Whether the `vla` table may carry an IEEE 485 attribution at all is (j.ii), ruled below**;
> (l.iii) rules the borrow only. **This ADR changes no chemistry scope and edits no table.**

---

## Ruling (a) — The 480-minute normalisation basis

Every shipped table ends at `480: 1.0` — `kt-factors.ts:22` (`vrla`), `:35` (`vla`), `:48`
(`lithium`), `:61` (`nicad`). Nothing in that file records why 480 minutes, and nothing records
what the unity is unity *of*. This ruling settles whether that normalisation is a requirement of
the standard or a choice this product made.

**The definition puts the basis on the manufacturer, not on a constant.** (g) established from
`IEEE485-SOURCES.md:43-44` that `K_t` is the ratio of rated Ah capacity **at a standard time
rate** to the amperes the cell supplies for *t* minutes — the numerator's rating basis is the
cell's own. Cited here rather than re-quoted; (g) carries the passage in full.

**The repository already files 480 minutes as unsettled.** `IEEE485-SOURCES.md:109-111`, under
the heading *"Still not settled by the standard"* (`:105`), verbatim:

> - **The 480-minute normalisation basis.** `K_t` is defined against the manufacturer's
>   "standard time rate", so the unity-at-480-min assumption is a product choice, not a
>   standard requirement.

**The catalogue refutes the ceiling; it does not merely fail to support it.** The EBATT-420
derivation ratified above gives a median capacity fraction of **1.0399 at 600 min**
(`EBATT-420-capacity-fraction-derivation.md:107`, n = 182) and **1.1719 at 1440 min** (`:110`,
n = 151) — and `utils-math.ts:40-41` clamps any duration at or past the table's last key to that
key's value, so every duty cycle longer than eight hours is served exactly `1.0`, across the
whole region this repository's own measured curve contradicts.

**DP-40 is recorded, and this is where it lands.** EBATT-420 states 480 minutes as its basis and
explicitly declines to rule it — *"This is the derivation's stated basis. P21 does not rule on
it, and nothing here should be read as ratifying it"* (heading `:62`, text `:64-66`). ADR-016 is
the file that rules it.

**What a correct normalisation is keyed to.** `K_t` is cell-specific by (g), so its basis is too:
a value must be normalised to **the product's own rating basis** — the time rate its nameplate
states — not to a constant shared across four chemistries. Whether the product then *publishes* a
480-min-normalised table is a presentation decision downstream of that, and the owner's.

> **RULING (a): UNITY AT 480 MINUTES IS A PRODUCT CHOICE, NOT A STANDARD REQUIREMENT — AND IT IS
> NOT RATIFIED AS CORRECT.** §6.4.3 defines `K_t` against the manufacturer's standard time rate
> (`IEEE485-SOURCES.md:43-44`), and `:109-111` records the unity-at-480-min assumption as
> unsettled by the standard. The choice is additionally **contradicted above 480 minutes** by the
> ratified catalogue curve (1.0399 at 600 min, 1.1719 at 1440 min), a region the shipped tables
> reach by clamping (`utils-math.ts:40-41`). A capacity rating value must be normalised to **the
> product's actual rating basis**, per cell, not to a global constant. **DP-40 is recorded.**
> **Which basis the product should adopt instead is owner-gated and remains open at this
> commit** — this ruling settles that the present basis is a choice and is unsupported, not what
> replaces it.

<!-- UNVERIFIED: the 480-minute normalisation basis is a product choice with no standard backing,
and is contradicted by the ratified catalogue curve past 480 min. REQUIRES OWNER VERIFICATION.
What the product should normalise to instead — each product's own nameplate time rate, or a
published 480-min table with the choice disclosed as a choice — is not decided here and is the
owner's call. -->

**That marker is part of this ruling, not an editorial aside.** (a) is ruled *and* still carries
an owner-gated decision; reading the blockquote alone as closing the question is a misreading.

---

## Ruling (j) — The nameplate basis mismatch

The engine divides a duty-cycle amp-hour figure by `Kt` — `engine-ieee485.ts:172-173`,
`(period.loadChange * period.timeToEnd) / 60 / period.Kt` — and the result is compared against a
catalogue nameplate `nominal_capacity_ah`. That division is only coherent if the table's
normalisation basis and the nameplate's rating basis are the same basis. This ruling settles
whether they are established to be.

**What EBATT-408 actually establishes.** Its ruling, verbatim (`EBATT-408.md:138-140`):

> `nominal_capacity_ah` is the authoritative nameplate field. `amps` carries a systematic offset
> of roughly 2× against it at a C10-like reference, of undetermined origin.

Three qualifications travel with that sentence and must not be dropped:

- **The offset is recorded as a range, not a factor.** `:170-173` gives **≈1.86–2.42 at a C10
  reference, median ≈2.02**, dominant non-OPzV family ≈2.00, and states plainly: *"No conversion
  factor is named … Inventing a clean '×2' would be false precision that a downstream item would
  then encode."*
- **The C10 reference is a stated assumption, not a finding.** `:175-178`: *"The ≈2 reading
  **assumes** the nameplate is a C10 (or similar multi-hour) rating, which is standard for these
  product families and is **certain for OPzV** — the DIN designation `10 OPzV 1000` *is* '1000 Ah
  at C10'."*
- **It is bounded, not unknown.** Same passage, `:178-180`: the ratio approaches 1.0 only at
  ~60 min, and *"under every plausible nameplate basis the ratio exceeds 1."*

**The mismatch, in its honest form.** The shipped tables **assert** a 480-minute normalisation
(ruled a product choice by (a) above, with no standard backing). The nameplate's rating basis is
**not established anywhere in this repository** beyond "multi-hour, C10-like — certain for OPzV,
standard for the other families, assumed." So the two bases are not established to coincide, and
one of the two is asserted without evidence. **This is not a clean "480 versus 600 minutes"
numeric gap, and this ADR does not state it as one** — `EBATT-408.md:170-173` refuses exactly
that arithmetic, and encoding it here is the false precision that record was written to prevent.
**This ruling derives nothing new**: it is (a) plus EBATT-408 read together — no ratio is
recomputed, no capture re-opened, and no conversion factor named here either.

> **RULING (j): THE TABLES' NORMALISATION BASIS AND THE NAMEPLATE'S RATING BASIS ARE NOT
> ESTABLISHED TO COINCIDE, AND A `Kt` KEYED TO ONE AND DIVIDED INTO THE OTHER IS UNSOUND UNTIL
> BOTH BASES ARE STATED PER PRODUCT.** The table side asserts unity at 480 minutes — a product
> choice by (a), unsupported by the standard. The nameplate side is authoritative as a *field*
> (`EBATT-408.md:138-140`) but its *basis* is an assumption (`:175-178`), with the offset
> recorded as a range and no single factor named (`:170-173`). **The defect is a basis mismatch,
> not a magnitude**, and this ADR names no correction factor. Closing it requires each product's
> rating basis stated on the row — the catalogue's work — and the envelope work **P15** carries.
> **This ADR names that owner; it does not schedule it, and it edits no table and no catalogue
> row.**

---

## Ruling (j.ii) — The `vla`, `nicad` and `lithium` tables

(l) ruled the Annex A attribution false for the file as a whole. This ruling settles the
narrower scope question: which of the four shipped chemistries may carry an **IEEE 485**
attribution at all.

**The standard's own scope, verbatim** (`IEEE485-SOURCES.md:99` heading, `:101-103`):

> Lead-acid only — vented and VRLA. **Lithium and NiCd are out of scope entirely**; NiCd sizing
> is IEEE 1115. The "IEEE 485 uses 1.1 for lithium" premise is false and traces to the superseded
> in-house unified-formula document, not to any standard.

**What ships:** four tables under one Annex A header (`kt-factors.ts:3`) — `vrla:11`, `vla:24`,
`lithium:37`, `nicad:50`. **ADR-017 already ruled this same scope question for its own factors,
and this ADR follows it rather than re-arguing it.** `ADR-017:491` rules `nicad`'s `agingFactor`
**no — IEEE 1115**; `:495` cites the same scope text; and `:509` sets the discipline: the
out-of-scope values *"may
well be defensible on manufacturer data or on IEEE 1115. What is not defensible is citing IEEE
485 as their authority."* **Rule the attribution; decline to rule the values.** That restraint is
forced here, not stylistic: **no IEEE 1115 source text exists in this repository** — `1115`
appears only as a named standard in `IEEE485-SOURCES.md:102` and in ADR-017 — so there is nothing
against which the `nicad` values could be adjudicated.

The three tables fail for **two different reasons**, and collapsing them would be wrong:

| Table | In IEEE 485 scope? | The defect | May claim IEEE 485? |
|---|---|---|---|
| `vla` (`:24`) | **yes** — vented lead-acid | **provenance**: (l)'s false Annex A attribution applies identically, and (l.iii) ruled the catalogue holds **zero `vla` series** | **method yes, values no** |
| `nicad` (`:50`) | **no** — IEEE 1115 governs | **scope** | **no** |
| `lithium` (`:37`) | **no** | **scope**, and separately provenance | **no** |

**`nicad`'s values are not ruled on.** Their origin is unrecorded, this ADR does not speculate
about it, and no IEEE 1115 text exists here to adjudicate them against. **`lithium` is doubly
unsupportable:** beyond scope, #702 established the catalogue's LiFePO4 rows are synthetic
`nominal_capacity_ah / (t/60)` fill-in carrying zero rate information
(`CATALOGUE-COVERAGE-AUDIT.md:70-71`, `:111`; `EBATT-408-ratio-basis.ts:20-22`), and the shipped
table corroborates that from the artefact itself — it reaches unity at **300** minutes
(`kt-factors.ts:47-48`), not 480, so it does not even share the normalisation (a) rules on. A
lithium derate is a **current and BMS-limit constraint, not a capacity fraction**, and should not
be modelled as a `Kt` at all; **P15** owns that. **`vla`'s distinction is load-bearing:** it is
*in* scope, so its defect is not scope but (l)'s false attribution plus (l.iii)'s empty evidence
base — method yes, values no. It must not be lumped in with the other two.

> **RULING (j.ii): `nicad` AND `lithium` MAY NOT CARRY AN IEEE 485 ATTRIBUTION AT ALL; `vla` MAY
> CARRY THE METHOD BUT NOT THE VALUES.** `IEEE485-SOURCES.md:101-103` puts lithium and NiCd out
> of scope entirely and assigns NiCd sizing to IEEE 1115, so a 485 citation over `kt-factors.ts:37`
> and `:50` is false on its face — the same conclusion `ADR-017:491-509` reached for the same two
> chemistries' aging factors, by the same route. **Whether those values are good engineering is
> not ruled here** (`ADR-017:509`'s discipline; no IEEE 1115 text is in this repository).
> `vla` is inside the standard's scope, so its defect is (l)'s provenance defect, not scope —
> and (l.iii) already ruled its evidence base empty. **`vrla` is the only table whose scope and
> method are both sound**, its values still subject to (l).

**This ADR removes no chemistry, edits no table, and changes no test.** The four live claim sites
(l.ii) censused belong to the sibling programme `ieee485-claims-2026-08`, and the envelope work
belongs to **P15**. Nothing above should be read as a report that any of it has been done.

> **Amended 2026-12-07 by [ADR-077](ADR-077-lfp-standby-sizing.md):** the lithium current and BMS-limit constraint that (j.ii) handed to P15 is modelled there, and the `lithium` table leaves the sizing path when that ADR's programme (`lfp-sizing-2026-12`) lands.

> **Amended 2026-12-10 by [ADR-081](ADR-081-nicd-ieee1115-sizing.md):** the NiCd `Kt` step ruled out of scope in (j.ii) is implemented as a cell-specific derivation under IEEE Std 1115-2025, keyed to one printed end-of-discharge voltage and capped at the shipped generic NiCd factor. NiCd remains outside IEEE Std 485 and may still carry no IEEE 485 attribution.

---

## Issue #715 — A missing chemistry table is an error, not `Kt = 1.0`

`getTableKtFactor` (`engine-ieee485.ts:35-42`) reads a table by chemistry key and, on a miss,
returns unity — `:40`, verbatim: `if (!table) return 1.0;`. This ruling settles whether that is
an acceptable default.

**It is not a benign default, because `Kt` is a divisor.** The engine computes
`cellSizeContribution = (period.loadChange * period.timeToEnd) / 60 / period.Kt`
(`engine-ieee485.ts:172-173`). Substituting `1.0` for a true factor **below** unity makes the
quotient **smaller**, so the computed cell size is **lower** than the duty cycle requires. Every
sub-480-minute entry in the `vrla`, `vla` and `nicad` tables is below unity, and `lithium`'s is
below unity at every duration under 300 minutes — `lithium` alone reaches unity early, at `300`
(`kt-factors.ts:11-62`, unity at `:47`; the same early-unity fact (j.ii) rules on above). So the
fallback understates for **every duration a real duty cycle uses** on three of the four
chemistries, and for every duration under 300 minutes on the fourth. The failure mode of a missing
chemistry table is therefore **silent undersizing of a safety-related DC system** — the direction
that strands a load, not the direction that wastes money.

**And it is silent.** No warning is raised, no `complianceNote` is emitted, nothing is thrown: a
result computed against no table is indistinguishable from one computed against a real table, in
the UI and in the paid PDF alike.

**The same codebase already fails loudly for the analogous condition.** On the DC System
Configurator path, `capacityRatingFactorFor` (`src/lib/calculations/server/dc-system/tables.ts:98-107`
— note the full path; `server/tables/` is a *different* directory and holds `kt-factors.ts`)
throws on a lookup miss rather than defaulting: `throw new DcSystemEngineError("duration_out_of_range",
…)` at `:101-104`, where `DcSystemEngineError` is a typed class at `:72-80` carrying a
machine-readable `code`. Its sibling `temperatureCorrectionFactorFor` (`:84-95`) does the same for
a non-tabulated temperature. **The IEEE 485 path is the inconsistent one**, not the DCSC path, and
the precedent for the correct shape is already in this repository.

> **RULING (#715): AN ABSENT CHEMISTRY TABLE IS AN ERROR CONDITION, NOT A DEFAULT.**
> `engine-ieee485.ts:40`'s `return 1.0` is wrong in **direction** — `Kt` is a divisor
> (`:172-173`), and every tabulated sub-480-min value is below unity save `lithium`'s at
> 300 min (`kt-factors.ts:47`), so the fallback silently **understates** required capacity for
> every real duty cycle. The engine must instead fail with
> a typed, machine-readable error in the shape of `DcSystemEngineError`
> (`dc-system/tables.ts:72-80`, thrown at `:101-104`), and **must never return `1.0` for a
> chemistry it has no table for**.

**This ADR rules; it does not implement.** `engine-ieee485.ts` is unedited at this commit and
nothing above reports otherwise. The owning item is **issue #715**, the ruling is **not
discharged until #715 lands**, and no reader should conclude the fallback has been fixed. What
error shape the API surfaces, and what the client renders in its place, are that item's to
specify.

---

## The two-stage question — PRD §8.8 row 8.2

§8.8 of `docs/prds/IEEE485-DCSC-RELATIONSHIP.md` carries one open row assigned to this ADR and marked
owner-gated. `:378`, verbatim:

```
| 8.2 | Is `C_t` cell-conditional from the start, collapsing the two stages into one computation? | **ADR-016 (P17)** — owner-gated |
```

The PRD does not merely defer the row — it forbids deciding it anywhere else. `:276`:

> **[OPEN] ruling needed — this is ADR-016 (P17) territory and must not be decided here.**

**Half the answer is already ruled above.** (g.3) (`:133`) holds that §6.4.3 obtains capacity rating
values *"from battery manufacturers for each positive plate design and various minimum cell
voltages"*, and RULING (g) (`:188`) makes that binding: a value is selected by *(cell design, minimum
cell voltage, duration)* (`:183-186`). In its **values**, `C_t` is therefore already cell-conditional,
not read from one table shared by every product of a chemistry.

**The other half — the collapse — is foreclosed by ratified owner doctrine, not by this ADR.** PRD §9
is marked binding at `:392` (*"This section is RATIFIED OWNER DOCTRINE. Unlike §8, it is binding."*),
and §9.3 (`:454`) answers the challenge directly. `:462-465`, verbatim:

> *"What the discharge tables cannot be used for is to account for the intermittent and
> momentary / peak loads that are in some load lists — this is where the IEEE485 sizing
> formula earns its keep — it does take into account the peak and intermittent or momentary
> loads."*

A discharge table expresses sustained current to an end voltage over a duration; only the §6.4.2
duty-cycle method expresses intermittent, momentary or peak loads. The PRD concludes at `:472` that
*"§8.2's reading is therefore **not adopted**"*.

> **RULING (PRD §8.8 row 8.2): THE TWO STAGES STAND. `C_t` BECOMES CELL-CONDITIONAL IN ITS VALUES
> WITHOUT THE SIZING STAGE DISSOLVING.** Making the capacity rating factor cell-specific — which (g)
> requires — changes *which number* the sizing stage divides by (`engine-ieee485.ts:172-173`). It does
> not remove the stage, because the duty cycle that stage consumes carries intermittent and momentary
> loads no discharge table can express (`:462-465`, ratified binding at `:392`). Cell-conditional
> **values** and a two-stage **computation** are not alternatives: the first is an input to the second.

**The residue, named and not scheduled.** What stands in for a shared per-chemistry table until
cell-specific values exist is **P15**'s per-class envelope work (`:528`, `:537`); #715 above already
rules an *absent* table an error, not a default. This ADR names that owner without scheduling it, as
at `:699`, `:744` and `:760`.

<!-- UNVERIFIED: PRD §8.8 marks row 8.2 owner-gated. This section states the reasoning and the
recommendation — the two stages stand, and C_t becomes cell-conditional in its values only. The
recommendation itself REQUIRES OWNER VERIFICATION. Nothing in the product changes on the strength of
this section, and nothing above reports that anything has. -->

---

## Cross-ADR contracts — DP-24 and DP-43

### DP-43 — the shared `complianceNotes` array

**DP-43** is the `ieee485-integrity-2026-08` decision point covering the `complianceNotes` array — one
merged test pin that four ADRs share. Neither it nor DP-24 appears above, so both are defined here on
first use. `ADR-017:870-872`, clause 2 of its three-clause contract, verbatim:

> **Each ADR constrains exactly one entry.** ADR-015 owns the method note, ADR-016 owns the
> Kt-provenance note, and **ADR-017 owns only the design-margin note**. This ADR takes **no
> position** on the other two, and the three must not prescribe mutually unsatisfiable contents.

and clause 3, `:873-877`:

> **ADR-017 prescribes no literal for it, and neither should the others.** Under EBATT-424 A7
> (`ieee485-characterization.test.ts:109-118`) the expected **string literals are explicitly
> non-operative**, while **arity (3), ordering, the whole-array `toEqual` and the
> `subHourFloorApplied` branch ARE operative**.

**ADR-016 accepts both clauses without amendment.** It owns entry `[1]`, the Kt-provenance note, and
**prescribes no literal for it** — that literal is EBATT-424's and moves with the engine. This ADR
rules on what the entry may *claim* (a §6.4.3 provenance, not an Annex A one, per (l)), never on its
characters; arity, ordering and the whole-array `toEqual` are what bind.

**The anchor, and why it keeps moving.** The array is at
`src/__tests__/calculations/ieee485-characterization.test.ts:122-126` — `toEqual([` at `:122`, entries
`:123-125`, closing `]);` at `:126` — re-read at this commit and already recorded in (l.ii)'s Table 1
row 10 (`:300`). It sits below a rationale comment every touching item extends, so an anchor here has
drifted twice on the record: `:108-112` → `:119-123` (EBATT-424's A7 comment, per `ADR-017:861-863`) →
`:122-126`. **ADR-017 still carries the superseded `:119-123`** at `:853`, in that correction
blockquote, and again in its Status block; **this ADR does not edit ADR-017**, which belongs to
EBATT-418 exactly as `:19-20` records — so a maintainer who "corrects" `:122-126` back on ADR-017's
authority lands inside the comment block. `ieee485-characterization.test.ts` **is not edited by this
ADR**, and sites 8, 9 and 10 of (l.ii)'s census (`:298-300`) are deliberately inverted or remediated
pins from EBATT-424, not to be re-pinned.

**One thread is open, and this ADR does not close it.** Clause 2 assigns the method note to
**ADR-015**, which is on disk and Accepted — and which, as landed, takes **no position** on the array:
`complianceNotes` and `toEqual` return **zero** hits across its 441 lines, and it names neither the
test file nor an anchor. That is an assignment ADR-015 has not exercised — an open thread, not a
conflict — which ADR-016 does not resolve on ADR-015's behalf.

### DP-24 — the two factors of one arithmetic identity

Ruling **(b)** (depth of discharge) belongs to **ADR-018** (P19) and ruling **(e)** to **ADR-017**;
`ADR-017:946` records the two as DP-24 partners on that identity. **ADR-016 touches neither factor** —
its rulings concern the provenance, normalisation and scope of `Kt` alone, and silence here is not
disagreement but the division of labour DP-24 exists to keep. **ADR-018 is not on disk in this tree**,
as `:15` already records.

### Concurrence with ADR-015 (P07) — the formula shape

(g.4) (`:149`) is titled for this concurrence; this is what it concurs with. ADR-015 has **already
ruled**, at `:195-196`:

> **RULING: THE PER-PERIOD FORMULA SHAPE IS SOUND.** The term structure at
> `engine-ieee485.ts:172-173` is not a defect and must not be replaced.

It bounds the fix to three things (`:196-202`) — the `t` used, the discarded negatives, and *"the
values themselves — the shipped `Kt` table's provenance and correctness, which are **ADR-016's**, not
this ADR's. Nothing here rules on a table value."* (`:201-202`) — repeating that division at `:207-208`
and `:419-420`. **The two documents agree, and the deferral is now discharged:** the fix is **scoped**,
not a rewrite of the sum, and rulings (g), (l), (l.i), (l.iii), (a), (j) and (j.ii) above are the
values half ADR-015 deferred (its premise-check at `:207-209` holds either way).

---

## Consequences

### Positive

- **P14** starts from a written requirement rather than a re-reading of the standard: a capacity rating
  value is keyed to *(cell design, minimum cell voltage, duration)* (`:183-186`, RULING (g) at `:188`).
- **P15** has a ratified evidence base for the per-class envelope: the 2.411× `ST`/`OPzV` spread and the
  P10 running-minimum repair (`:528`, `:537`).
- **P09** (arithmetic) and **P19** (ADR-018, ruling (b)) gain a settled neighbour: (l) rules the Annex A
  attribution false, so `Kt` is no longer open while they work the others (`ADR-017:44`, `:946`).
- (l.ii)'s census gives the four live claim sites anchors and an owner (`ieee485-claims-2026-08`), and
  EBATT-419's sub-hour floor and #715 each have a ruling to point at.

### Negative

- **Two matters stay owner-gated, and both gate work:** which basis replaces 480 min, under the live
  marker at `:645`; and row 8.2's recommendation, under the marker above.
- A `vla` floor still rests on **no measured data** (`:592`), and four claim sites remain live in
  production — one in the **paid** PDF deliverable (`IEEE485PDFReport.tsx:696`). Named, not remediated.

### Neutral

- **No production code path is changed by EBATT-435.** No calculation, no schema, no D1, no ops action;
  every customer-visible number is byte-identical before and after. Sprint 6's §8.A probe is what
  asserts that against a live preview — **it is not built or run at this commit.**
- `adr/ADR-INDEX.md` gains exactly one row; its pre-existing gaps are recorded below, not repaired.

---

## References

**Standard and source material** — `docs/references/IEEE485-SOURCES.md`, the source of (g)'s `:41-45`,
`:46-47`, `:48-51` and of the `:101-103` scope note ·
`docs/architecture-status/EBATT-420-capacity-fraction-derivation.md`, the ratified VRLA derivation ·
`docs/prds/IEEE485-DCSC-RELATIONSHIP.md` — §8.8 row 8.2 (`:276`, `:378`), §9.3 (`:454`, `:462-465`,
`:472`), §10.2 (`:540`, `:552-554`, lifting the #714 certificate gate).

**This spec** — `docs/agent-comms/EBATT-435/SPEC.md` (programme `ieee485-integrity-2026-08` plan rev 11,
item **P17**) · `docs/plans/EBATT-435-implementation-plan.md` and
`…-sprint{2,3,4,5}-implementation-plan.md` · `scripts/verify-ebatt-435-kt-provenance-runtime.ts`, the
§8.A probe — **Sprint 6's deliverable, not in the tree at this commit**.

**Sibling ADRs** — **ADR-015** (P07), the section method: on disk, **Accepted 2026-08-22**; shares the
array pin and owns its first entry, not yet claimed (DP-43 above) · **ADR-017** (P18), temperature,
voltage window and procurement: on disk, **Accepted 2026-08-19**; owns the third entry and states the
DP-43 contract at `:870-877` · **ADR-018** (P19), ruling (b), depth of discharge: **not on disk here**.

**Issues** — #714, #715, #702, #719 · **related specs** — EBATT-408, EBATT-418, EBATT-419, EBATT-420,
EBATT-424.

**The ADR-INDEX gap — recorded, deliberately not repaired.** The ADR-016 row is *inserted* between the
ADR-014 and ADR-017 rows, in numeric position rather than appended, so the table reads **014 → 016 →
017** and gains no fresh out-of-order row. `ADR-013-floating-ui-react-popover.md`,
`ADR-015-section-method-adjudication.md` and a duplicated `ADR-012-cosmic-ui-design-system.md` are on
disk with **no row** — pre-existing, not repaired here. Each dispatch adds only its own row; ADR-015
defers its own to Sprint 6 (`:437-438`).

---

## Status of this ADR

**Five of six. This document is not complete until Sprint 6 lands.**

| Sprint | Content | Status |
| --- | --- | --- |
| 1 | Front matter, Context, scope boundary, source retrieval, **(g)** | `957e04ad` |
| 2 | **(l)** the Annex A attribution, **(l.ii)** the site census | `d6acb3eb`, corrected `b69c4e83` |
| 3 | **(l.i)** the percentile, **(l.iii)** `vla`, the EBATT-420 ratification | `a41e1283`, corrected `33ff5c99` |
| 4 | **(a)**, **(j)**, **(j.ii)**, **#715** | `235d5dd5`, corrected `b59738c7` |
| **5** | PRD §8.8 row 8.2, cross-ADR contracts, Consequences, References, the index row | **this commit** |
| 6 | The §8.A runtime probe and its CI wiring | **not landed** |

**Ruled:** (g), (l), (l.ii), (l.i), (l.iii), (a), (j), (j.ii), #715, PRD §8.8 row 8.2 and the EBATT-420
ratification. **Open by ruling rather than by omission:** which basis replaces 480 min (`:645`), and
row 8.2's recommendation — both owner-gated, both under a live marker. **Scope note carried from
`IEEE485-SOURCES.md:101-103`:** IEEE 485 covers **lead-acid only**, vented and VRLA; lithium and NiCd
are out of the standard's scope entirely (NiCd sizing is IEEE 1115), so every ruling above is a
lead-acid ruling. `adr/ADR-INDEX.md` gained its ADR-016 row in this commit (see [References](#references)).

## Addendum — owner ruling 2026-11-26: the measured VLA envelope and its two caveats

**What changed after this ADR.** EBATT-801 (migration 0107) seeded 25 EverExceed OPzS VLA products with 2,698 discharge rows. EBATT-804 then derived a VLA class envelope from those rows. That supersedes the "no measured data" premise for `vla` stated under Negative above. Below 480 min, VLA now sizes on the derived OPzS envelope rather than the generic `vla` table. At comparison time a VLA-only ×1.056 converts the sheet's 20 °C ratings to 25 °C, using IEEE 485 Table 1 and the ADR-017 value. The served rows themselves are not converted. On production, 0.5 kW for 60 min moved from 18 Ah to 44 Ah.

**Ruling (owner, 2026-11-26): accept the move, keep the conversion, and record two caveats.** Reversing the conversion would need a source that does not yet exist.

1. **Specific gravity.** The temperature factors in IEEE 485 Table 1 are stated for cells of 1.215 nominal specific gravity. The EverExceed OPzS sheet ("OPzS technical", 2009) states an electrolyte density of 1.25 kg/l. The ×1.056 factor is applied outside the gravity it was tabulated for.
2. **Data tolerance.** The same sheet says its performance data "may be +/-5% of figures shown". The ×1.056 uplift rests on that data. Applied to a rating that is reading high, the conversion moves in the non-conservative direction.

**What would reopen it:** a manufacturer datasheet stating 25 °C ratings, or a temperature-correction table for 1.25 s.g. OPzS cells. The owner also accepted OD-5 on the same date: the seed keeps 456 discharge rows the import validator flags (352 `DR-DUR-001`, 104 `DR-MON-002`), as explained in `docs/ops/2026-11-24-everexceed-opzs-seed.md`.

# ADR-023: RU-Slotting Engine — House Elevation Templates × House Rack Profiles, Enumeration + Scoring, No ILP

| Field | Value |
|---|---|
| **Status** | Accepted (EBATT-582 Sprint 4 gate, 2026-10-04 — the owner waived review of the `(judgement)` constants and delegated approval to the operator, who checked the pinned goldens against the spec's hand computation) |
| **Date** | 2026-09-07 (stub); updated 2026-10-04 (EBATT-582 Sprint 4: final constants and pinned goldens) |
| **Domain** | Architecture / Calculation |
| **Decision-makers** | Vanya (owner, D2 2026-09-07); PRD v2 review session |
| **Companion documents** | [PRD v2 §4.2](../docs/prds/EBATT-DS-COMPONENTS-PRD-v2-2026-09-07.md), [`engine-rack-config.ts`](../src/lib/calculations/server/engine-rack-config.ts) (the template) |

## Context

Placing rectifier sub-racks, distribution, metering and changeover panels in a 19″ rack is a small, well-understood problem: a DC designer recognises a handful of canonical top-to-bottom orderings. The Worker runtime is CPU-metered; the two shipped engines (`engine-rack-config`, `dc-system/engine`) are deterministic enumeration + scoring with canonical prune orders and byte-order total ordering. No catalog row carries usable RU today.

## Decision

1. Enumerate **profiles × elevation templates** (3 house profiles × 3 house templates ≤ 9 layouts), greedy top-down fill within a template, never permute individual units.
2. Hard prunes in the canonical order `ru_overflow → depth → load → heat → compat`; five soft scores with `(judgement)` constants; total order composite desc → usedRu asc → profileId → templateId (byte order).
3. **Rack profiles are house constants** in `src/lib/calculations/shared/equipment-rack-profiles.ts` (owner decision D2), promoted to catalog rows in a later spec if demand appears. No migration in P2.
4. Derived demand: `modules = ceil(kW·1000 / P_module) + redundancy`, `subracks = ceil(modules / slots)`, heat at demand power not installed count.
5. Server-only (`import "server-only"`), fixture-driven; three golden fixtures committed (PRD v2 §4.2 G1–G3).

## Alternatives considered

- **ILP / CP-SAT** — pros: provably optimal packing; cons: WASM dependency, unbounded CPU on Workers, non-deterministic timing, solves a problem whose optimum is a class ordering. Rejected (house rule, PRD v1 §5 and v2 §9).
- **Per-unit permutation search** — pros: no templates to maintain; cons: factorial blow-up, produces orderings no designer would accept. Rejected.
- **Catalog-driven rack profiles in P2** (`cabinets.category='rack_mount'` + `usable_ru`) — pros: admin-editable; cons: a migration and admin work before any engine exists. Deferred (D2).

## Consequences

- **Positive:** transfers the reviewer discipline of the shipped engines unchanged; ≤ 9 layouts per request; deterministic goldens.
- **Negative:** templates are opinionated; a customer with an unusual layout needs a new template (an enum edit + a fixture).
- **Risks:** `(judgement)` scoring constants need domain review. The owner waived that review for the demo (2026-10-04); the constants are demo-grade and should be revisited with the first branded site's own layouts.

## Templates

Canonical class order, top → bottom (`RU_TEMPLATES` in [`engine-ru-slotting.ts`](../src/lib/calculations/server/engine-ru-slotting.ts)):

| id | tiers, top → bottom | classes with no tier |
|----|---------------------|----------------------|
| `telecom-standard` | `meter_panel` → `dc_distribution`, `mccb_panel` → `ac_changeover` → `subrack`×N → `bms_panel` → `battery_changeover` → `inverter_space` | none |
| `substation-eye-level-meter` | `mccb_panel`, `dc_distribution` → `subrack`×N → **`meter_panel` pinned** → `ac_changeover` → `bms_panel` → `battery_changeover` → `inverter_space` | none |
| `compact-wall` | `subrack`×N → `mccb_panel`, `dc_distribution` → `meter_panel` | `ac_changeover`, `battery_changeover`, `bms_panel`, `inverter_space` → the layout prunes as `compat` |

- **Fill rule (judgement):** units are never permuted. Within a tier, units go in the tier's class order; explicit units are in `componentId` byte order, then derived sub-racks top-down. Every non-pinned unit takes the highest free contiguous run of its `ruHeight`.
- **Pin rule (judgement):** a pinned meter takes the free run whose centre is nearest `meterEyeLevelM`. On an exact tie it takes the lower `startRu`. A unit that finds no free run makes the layout `ru_overflow`.

## House constants

All values are `(judgement)`. The owner waived their review at this gate (2026-10-04); they are demo-grade, not yet domain-reviewed.

- `RU_MM` 44.45.
- Floor plinth 100 mm.
- Wall mounting height 1,300 mm (Q2). This is the underside above the floor, stored as `plinthMm`.
- Top allowance 50 mm.
- Meter eye level 1.6 m (`RU_SLOTTING.METER_EYE_LEVEL_M_DEFAULT`).
- `maxCandidates` default 10 (`RU_SLOTTING.MAX_CANDIDATES_DEFAULT`).

Profiles ([`equipment-rack-profiles.ts`](../src/lib/calculations/shared/equipment-rack-profiles.ts)):

| id | usableRu | widthMm | depthMm | maxLoadKg | heatBudgetW | plinthMm |
|----|----------|---------|---------|-----------|-------------|----------|
| `wall-12u-600` | 12 | 600 | 450 | 60 | 600 | 1300 |
| `floor-24u-600` | 24 | 600 | 500 | 300 | 1500 | 100 |
| `floor-42u-800` | 42 | 600 | 700 | 600 | 3000 | 100 |

- **Q3:** `floor-42u-800` keeps `widthMm` 600. The id suffix is the external depth, and the id is API surface.
- **Known DSC-P4 consequence:** a wall profile's `plinthMm` is free air below a wall-hung cabinet, not a plinth block. A renderer must not draw it as a 1.3 m pedestal.

## Prune order

The first failing reason is counted. The keys of `stats.pruned` are emitted in this order.

1. `ru_overflow`: Σ `ruHeight` > `usableRu`, or the fill could not place a unit.
2. `depth`: any non-null `depth_mm` in use, including the derived module, is greater than `depthMm`. A null depth is a `dataGaps` entry, never a silent pass.
3. `load`: the unrounded total weight is greater than `maxLoadKg`.
4. `heat`: `heatBudgetW` is non-null and the unrounded total heat is greater than it.
5. `compat`: the derived demand is incompatible, or the template has no tier for a demanded class. Derived compat requires three things:
   - the module's `series` is non-null and in the sub-rack's `accepts_module_series`;
   - the module's `voltage_dc` equals `demand.voltageDc`;
   - the sub-rack's `voltage_dc` is null or equals `demand.voltageDc`.

**Q4:** an explicit `rectifier_module` or `subrack` is rejected as `wrong_component_class`. Modules and sub-racks enter only through `demand.derived`.

## Scores

`scoreRuLayout` is in [`engine-ru-scoring.ts`](../src/lib/calculations/server/engine-ru-scoring.ts). Each axis is `round3`. `composite` is the `round3` of the mean of the five rounded axes.

| axis | formula | neutral case |
|------|---------|--------------|
| `heavyLow` | `1 − centroidRu / usableRu`. The centroid is the weight-weighted mean of the slot centres `startRu − 1 + ruHeight / 2`. A sub-rack's weight includes its fitted modules | total slotted weight 0 → 0.5 |
| `meterErgonomics` | `clamp01(1 − maxDev / METER_PENALTY_RANGE_M)`, where `maxDev` is the largest distance in metres between a meter slot centre and `meterEyeLevelM` | no meter → 0.5 |
| `contiguity` | 1 when the sub-racks form one unbroken run, else `SPLIT_SUBRACKS` | 0 or 1 sub-rack → 1 |
| `headroom` | `min(1, freeRu / usableRu / HEADROOM_FULL_FREE_FRACTION)` | none |
| `heatMargin` | `clamp01(1 − totalHeatW / heatBudgetW)`, using the unrounded heat | `heatBudgetW` null → 0.5 |

**`RU_SCORING` (judgement):**
- `NEUTRAL` 0.5
- `METER_PENALTY_RANGE_M` 1.0
- `HEADROOM_FULL_FREE_FRACTION` 0.5
- `SPLIT_SUBRACKS` 0.5

**Rounding:** `totalWeightKg` and `totalHeatW` are `round1`. `rectifierKwInstalled` and every score are `round3`.

**Total order:** composite desc → `usedRu` asc → `profileId` asc → `templateId` asc. Strings compare by code unit, never `localeCompare`. Results are capped at `maxCandidates` and then given the ids `elevation-1…` best-first. `stats` always reflect the full enumeration.

## Pinned goldens

Copied from [`goldens.json`](../src/__tests__/calculations/fixtures/ru-slotting/goldens.json). The fixture is the Sprint 2 component fixture. Explicit units are `generic-mccb-panel-2u-125a` ×1 and `generic-meter-panel-1u` ×1. Derived demand is 48 V, n+1, `eltek-flatpack2-48-2000-he` in `eltek-flatpack2-shelf-1u-4pos`.

**G1** — 6 kW, `wall-12u-600`. The demand resolves to 4 modules, 1 sub-rack and 8 kW installed. Every candidate has `usedRu` 4, 21.6 kg and 242 W. `stats` is 3 evaluated / 3 feasible.

| id | template | slots (top-down) | heavyLow | meterErgonomics | contiguity | headroom | heatMargin | composite |
|----|----------|------------------|----------|-----------------|------------|----------|------------|-----------|
| `elevation-1` | `substation-eye-level-meter` | mccb @ 11, sub-rack @ 10, meter @ 7 | 0.185 | 0.989 | 1 | 1 | 0.597 | 0.754 |
| `elevation-2` | `compact-wall` | sub-rack @ 12, mccb @ 10, meter @ 9 | 0.111 | 0.922 | 1 | 1 | 0.597 | 0.726 |
| `elevation-3` | `telecom-standard` | meter @ 12, mccb @ 10, sub-rack @ 9 | 0.222 | 0.789 | 1 | 1 | 0.597 | 0.722 |

**G2** — 20 kW, `floor-24u-600`. The demand resolves to 11 modules, 3 sub-racks fitted 4/4/3 and 22 kW installed. Every candidate has `usedRu` 6, 42.9 kg and 795 W. `stats` is 3 evaluated / 3 feasible.

| id | template | slots (top-down) | heavyLow | meterErgonomics | contiguity | headroom | heatMargin | composite |
|----|----------|------------------|----------|-----------------|------------|----------|------------|-----------|
| `elevation-1` | `telecom-standard` | meter @ 24, mccb @ 22, sub-racks @ 21/20/19 | 0.158 | 0.545 | 1 | 1 | 0.47 | 0.635 |
| `elevation-2` | `substation-eye-level-meter` | mccb @ 23, sub-racks @ 22/21/20, meter @ 19 | 0.128 | 0.322 | 1 | 1 | 0.47 | 0.584 |
| `elevation-3` | `compact-wall` | sub-racks @ 24/23/22, mccb @ 20, meter @ 19 | 0.088 | 0.322 | 1 | 1 | 0.47 | 0.576 |

**G3** — 80 kW, `wall-12u-600`. The demand resolves to 41 modules, 11 sub-racks and 82 kW installed. There are no candidates: `stats` is 3 evaluated / 0 feasible, `pruned { ru_overflow: 3 }`.

## Q1 outcome

Option (a) was chosen (owner decision at the `dsc-p2` authoring gate, 2026-10-04). The scoring formulas and the 1,300 mm wall mounting height are kept. G1 therefore ranks `substation-eye-level-meter` first. On a cabinet hung at 1.3 m, that template puts the meter centre at 1.589 m, against 1.811 m for `telecom-standard`.

The `telecom-standard` layout is asserted on its own candidate, found by `templateId`. It is not asserted as `candidates[0]`.

Option (b) was rejected: it lowers the mounting height until a golden matches a sentence. Option (c) was rejected: per-axis weights are an API surface that no consumer asked for.

If the owner overrides Q1 here, only `WALL_MOUNT_HEIGHT_MM`, the regenerated golden and this section change.

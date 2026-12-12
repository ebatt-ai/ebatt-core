# ADR-054: Standard Systems Are Versioned, Publisher-Owned Catalogue Products; Performance Claims Are Verified Before a Badge

> **TL;DR** A DC standard system or a PV/hybrid package is a catalogue product owned by its publisher, published in immutable versions, scoped to a market, and referenced by id + version everywhere. A PV package's performance claim carries an ebatt verification state, and "Verified by ebatt" renders only from a current verified run.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33; owner input "standardised-system catalogues") |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Catalogue / Verification |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [08](../docs/multi-tenancy/08-STANDARD-SYSTEM-CATALOGUES.md), [02 §2](../docs/multi-tenancy/02-DOMAIN-MODEL.md#2-catalogue-p2-p4) (I17–I19), ADR-046, ADR-052, `migrations/0063_dc-systems-catalog.sql`, `migrations/0064_dc-systems-catalog-seed.sql`, `src/lib/calculations/server/dc-system/engine.ts`, `src/lib/hybrid-calculator/engine/` |

## Context

The DC System Configurator recommends from `dc_systems`: 2,183 rows from a retired Django tool, 2019–2020 data, all `unreviewed`, with a free-text vendor name and no owner (`0063:7-31`, `0064:1-13`). The only import is an admin full-table replace (`src/lib/dc-systems/queries.ts:86-90`). There are no weight, vendor heat output, chemistry or version fields. The owner wants manufacturers (and, through them, distributors) to publish and maintain their own ranges, and local installers to publish PV/hybrid packages with a performance claim. The hybrid engine cannot verify such a claim today: its year is synthetic per seed, and it reports no minimum SoC, loss-of-load hours or autonomy (00 §1.15).

## Decision

1. A **standard system** is a product (ADR-046) of category `standard_system` with `system_kind` (`dc_standby` | `pv_hybrid`), `publisher_org_id`, typed spec (extended `dc_systems`; new `pv_packages`), BOM lines and a **market scope** (global, territory list, or base + radius).
2. **Versions are immutable** once published; edits create a new version and supersede the old one. This holds for every publisher, the operator custodian included: no writer deletes a `dc_systems` row, so an id once issued always names the same system and version (EBATT-717, DV-11). Every reference stores id + version.
3. **Publishing is per owner:** upsert keyed on (`publisher_org_id`, `system_code`) with a diff preview; first publication waits for operator approval; data vintage is mandatory. The operator-custodian import is the same diff keyed on `system_code`: unchanged rows are left alone, a changed row becomes a new published version, a row absent from the file is withdrawn, and custodian rows publish directly because the operator is the approver. The full-table replace is retired (owner decision 2026-11-14; EBATT-717).
4. **Existing rows** become operator-custodian rows under brands Eltek and Eaton, keeping `review_status` and `data_vintage` verbatim, until those manufacturers claim them. Every price carries its vintage label. A price whose vintage ended more than 24 months ago shows "price on request" in every market and for every publisher, with the vintage still named; the row stays recommendable on its technical fit (OD-37, amending OD-15's market condition; EBATT-703).
5. **Distributors** attach offers with their own prices; manufacturers may publish a recommended price or none, never a locked reseller price (OD-8, OD-10).
6. **PV claims** (load W × h/day in a window, autonomy days, minimum SoC, design month, reference location) are verified by method v1 (08 §4.3; OD-12): power and autonomy checks are arithmetic, solar sufficiency is simulated over a fixed 20-seed set with NASA POWER climatology. Outcomes: `verified` / `not_met` / `inconclusive`. A `not_met` claim cannot be published. A change of package, engine version or dataset sets the badge to `re-checking` until re-run.

## Alternatives considered

- **Keep the global table and add `manufacturer_id` only.** Cons: no versions, so quotes would cite a row that later changed; global replace remains. Rejected.
- **Show publisher claims unverified with a disclaimer.** Cons: unchecked marketing copy under the ebatt name; breaks Claim ↔ Effect. Rejected.
- **Verify with PVGIS TMY first.** Pros: real hourly data, deterministic. Cons: needs an hourly-irradiance input path in the engine; Pacific coverage unverified. Deferred as a cross-check (OD-12).
- **Let distributors copy and edit manufacturer rows.** Cons: duplicates and drift. Rejected (ADR-046 offers instead).

## Consequences

- **Positive:** manufacturers own their data; quotes are reproducible; buyers see which claims ebatt checked.
- **Negative:** verification compute (about 1–4 s per package); an operator review queue to staff.
- **Risks:** a "verified" badge on synthetic weather is disputed. Mitigation: published method, seeds and dataset; `inconclusive` rather than a guess; PVGIS cross-check later.

## Supersedes / amends

Extends ADR-046 (standard systems are a product category) and ADR-052 (integer money for package prices). Amends the DCSC import route's scope.

## Open detail (settled at spec authoring)

The `pv_packages` DDL and the verification-run record schema. (The method and tolerance, OD-12, and the treatment of the old catalogue rows, OD-15, were decided on 2026-10-11.)

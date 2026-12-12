# ADR-022: `power_components` as a Separate Flat-Column Table (no `cabinets` extension, no EAV)

| Field | Value |
|---|---|
| **Status** | Proposed (stub — to be completed by the DSC-P1-S1 planner; owner ratifies at the P1 authoring gate) |
| **Date** | 2026-09-07 |
| **Domain** | Architecture / Data |
| **Decision-makers** | Vanya (owner); PRD v2 review session 2026-09-07 |
| **Companion documents** | [PRD v2 §4.1](../docs/prds/EBATT-DS-COMPONENTS-PRD-v2-2026-09-07.md), [program plan](../docs/plans/DS-COMPONENTS-program-plan-2026-09-07.md) |

> Numbered 021 from `git ls-tree origin/main adr/` @ `03824234` (highest existing: 020; no remote branch carries 021+). Re-check before writing the final text.
>
> **Rev 2 (2026-10-02):** migrations `0074`–`0078` have since been taken (head `0078` on `d5327f62`). The migration number is assigned from the head **at dispatch**; `migrations/` is a frozen deploy-gate path for ebatt, so the sprint that adds it parks for the owner, who applies it.

## Context

Rectifier modules, sub-racks and panels mount *into* 19″ racks, are specified in rack units, and are consumed by a different engine (RU slotting) than cabinets are (`computeLayout` / `engine-rack-config`). `cabinets` (0008/0017/0059/0061) already carries 30+ columns for enclosed cabinets and open battery racks; every cabinet query, CSV round-trip and admin tab would have to filter out components if they shared the table. The first branded site's white-label (ADR-026) needs tenant-scoped rows from day one.

## Decision

Create `power_components` (migration number = next free at dispatch; `0079` at the earliest) with flat, typed, nullable columns, `component_type` as CHECK-free TEXT, per-class Zod refinement at the boundary, `tenant_id TEXT NULL` (NULL = global), `UNIQUE (manufacturer_id, model_number, tenant_id)`, and `source_citation NOT NULL` + `review_status` + `data_vintage` provenance columns. DDL and refinement table: PRD v2 §4.1.

## Alternatives considered

- **Extend `cabinets`** — pros: one admin tab, one CSV path; cons: poisons every cabinet query, mixes two engines' inputs, sub-racks are not cabinets. Rejected.
- **EAV / JSON attribute blob** — pros: schema never changes; cons: breaks the CSV round-trip (the owner's seed path), no indexes/UNIQUE, validation moves to the client. Rejected (house pattern 0017/0061/0063 is flat columns).
- **Separate table per class** — pros: tight types; cons: nine tables for nine classes, joins for every list. Rejected.

## Consequences

- **Positive:** additive Zod edits add hybrid classes without migrations; tenant scoping is a WHERE clause; CSV import/export reuses the cabinets pattern verbatim.
- **Negative:** the widest class carries ~8 NULL columns; a second admin tab and a second CSV schema to maintain.
- **Risks:** `accepts_module_series` as a JSON-array TEXT is unindexed — acceptable at ≤ 200 rows; revisit if the catalog exceeds ~2,000 rows.

## To complete before Accepted

- Final column list as landed; both migration numbers; the `manufacturers.vendor_type` value used for the first branded site.
- **Ruled by the owner 2026-10-02 (PRD §0.4 A6): adopted.** The landed DDL must use the CC0 NetBox `devicetype-library` names for the rack-facing columns where semantics match (`u_height` in 0.5 U steps, `is_full_depth`, `airflow`, `weight` + `weight_unit`), so third-party telecom gear can later be imported without a mapping layer.

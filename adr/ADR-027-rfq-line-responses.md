# ADR-027: Per-Line Vendor Confirmation Table `rfq_line_responses`; "Indicative (envelope)" vs "Vendor confirmed" Vocabulary

| Field | Value |
|---|---|
| **Status** | Superseded by ADR-048 (2026-10-11; DSC-P6 was absorbed into MT-P1A-S3/S4 on the generic quote header, owner decision OD-6; the per-line confirmation idea survives as ADR-048 `quote_lines` confirmation) |
| **Date** | 2026-09-07 |
| **Domain** | Architecture / Quotes |
| **Decision-makers** | Vanya (owner); PRD v2 review session 2026-09-07 |
| **Companion documents** | [PRD v2 §4.6](../docs/prds/EBATT-DS-COMPONENTS-PRD-v2-2026-09-07.md), [`migrations/0009_quote-engine.sql`](../migrations/0009_quote-engine.sql) L118 (`quote_responses`), [`migrations/0072`](../migrations/0072_quote-requests-source-type-codification.sql), [`migrations/0071`](../migrations/0071_rfq-schedule-documents.sql) |

## Context

The product promise is: indicative envelope from the platform, firm dims and price back from the vendor. `quote_responses` is battery-shaped — `offered_chemistry`, `offered_capacity_ah`, `battery_snapshot_json` are NOT NULL — so a vendor cannot answer an equipment RFQ line-by-line without either a table rebuild (0072 shows the cost on a table with three FK children) or a new child table. `TECH_SCHEDULE` documents already attach to RFQs through `rfq_schedule_documents` (0071); `source_type` is an app-layer enum (0072).

## Decision

1. `source_type = 'equipment_rack'` (app-layer enum edit); `source_data_json` carries `EquipmentRfqSourceData` (PRD v2 §4.6).
2. New additive table `rfq_line_responses` keyed by `(quote_response_id, line_no)` with confirmed model / RU / dims / weight / unit price / lead time. `quote_responses` is **not** widened.
3. The schedule document reuses `TECH_SCHEDULE` with a new producer mirroring the P4500S "Proposed Equipment" table; no `EQUIPMENT_SCHEDULE` doc type.
4. Pinned UI strings: `Indicative (envelope)` before a line response exists, `Vendor confirmed` after; never upgraded by any other path.

## Alternatives considered

- **Widen `quote_responses` (make battery columns nullable)** — pros: one table; cons: rebuild migration on a table with three FK children + a self-referential FK, and every battery-quote consumer must handle NULLs it never expected. Rejected.
- **Store confirmations in `source_data_json`** — pros: no migration; cons: buyer-owned JSON mutated by vendors; unqueryable. Rejected.
- **New `EQUIPMENT_SCHEDULE` doc type** — pros: explicit; cons: every 0071 schedule query keys on `TECH_SCHEDULE`. Rejected.

## Consequences

- **Positive:** additive migration; per-line comparison is a join; the vocabulary is a byte-pinned pair that e2e can assert.
- **Negative:** a second response shape for the vendor portal to render.
- **Risks:** a vendor confirming a *different* model than requested — captured by `confirmed_model_number`; UI must show the substitution, not hide it.

## To complete before Accepted

- Final DDL and migration number; the producer's column list; the portal form fields.

# ADR-048: Generic Quotes with One Accountable Prime; Firmness Is Computed

> **TL;DR** A generic quote (one seller, one buyer) with typed lines that can be sourced from a supplier's quote lines. Firmness is computed. Supersedes ADR-027 and re-bases DSC-P6, whose design needs placeholder battery values.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33; implements OD-5) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Quotes |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [02 §4](../docs/multi-tenancy/02-DOMAIN-MODEL.md#4-demand-quotes-and-leads-p2-p3-p5), ADR-027, ADR-034, `docs/adrs/ADR-0003-battery-snapshot-freeze.md`, [DS-COMPONENTS PRD v2 §4.6](../docs/prds/EBATT-DS-COMPONENTS-PRD-v2-2026-09-07.md) |

## Context

`quote_responses` is battery-shaped: `battery_snapshot_json`, `offered_chemistry`, `offered_capacity_ah`, `offered_voltage` are NOT NULL (`migrations/0009_quote-engine.sql:118-151`). ADR-027 (a Proposed stub, never built) and the planned DSC-P6 hang equipment line confirmations on a `quote_responses` row through `rfq_line_responses.quote_response_id`. An equipment-only response would therefore need placeholder battery values to exist. Buyers need one accountable party for a multi-supplier system (P3, K4). eBatt is not merchant of record (OD-5).

## Decision

1. A generic **Quote** header: one seller org, one buyer org, optional RFQ, project, version, status, `valid_until`, currency, market, totals in integer minor units, FX snapshot, importer of record.
2. **Quote lines** of kind `product | service | freight | allowance | rebate`, each with `supplier_org_id`, optional `offer_id`, optional **`sourced_from_line_id`** (a line on a supplier's quote to the prime), authorisation snapshot, `cost_minor` (seller-only), warranty holder, `confirmation` (`indicative | confirmed`), `engine_check`, and a frozen `snapshot_json` (ADR-0003 generalised).
3. A supplier's reply to an RFQ **is a Quote** (seller = supplier, buyer = RFQ owner or prime). ADR-027's per-line confirmation becomes `confirmation = confirmed` on that supplier quote's lines. Its pinned strings stay: `Indicative (envelope)`, `Vendor confirmed`.
4. **Firmness** is computed (02 I13). Only the stored state renders "Firm price", "Vendor confirmed" or "Indicative (envelope)".
5. Issued quotes are immutable; changes create a version. Acceptance files the PDF to the doc register.
6. The legacy battery RFQ path keeps `quote_responses`; a read adapter shows it in the new buyer view.

## Alternatives considered

- **ADR-027 as written (child of `quote_responses`).** Cons: placeholder battery values on every equipment response; no prime. Rejected (superseded).
- **Widen `quote_responses`.** Rejected for ADR-027's reason: rebuild of an FK target with three children (D1 lesson, `0043`).
- **One quote per supplier, no prime (Mirakl split cart).** Rejected: fails P3, one accountable party.

## Consequences

- **Positive:** one model for supplier replies, prime quotes and the first branded site's own quotes; multi-party is a link, not a new system.
- **Negative:** two quote paths during migration.
- **Risks:** buyers misread "Vendor confirmed" on a line as a firm whole quote. Mitigation: whole-quote firmness badge computed separately.

## Supersedes / amends

Supersedes ADR-027. Amends DSC-P6-S1 (absorbed into MT-P1A-S3/S4, owner decision OD-6): build the equipment RFQ round-trip on this header instead of `rfq_line_responses`; money as integer minor units (ADR-052).

## Open detail (settled at spec authoring)

DDL; the legacy adapter's field map; PDF layout; acceptance terms text.

# ADR-046: Universal Catalogue — Product Registry, Offers, Organisation Overlays, Trust Tiers

> **TL;DR** One master product per brand + model (thin registry over the existing typed spec tables), organisation offers for commercial terms, overlays instead of `catalog_scope`, and trust tiers T0–T3 that rise only by named actions.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Data / Catalogue |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [02 §2](../docs/multi-tenancy/02-DOMAIN-MODEL.md#2-catalogue-p2-p4), [03 §3](../docs/multi-tenancy/03-TARGET-ARCHITECTURE.md#3-catalogue-architecture-p2-p4), [04](../docs/multi-tenancy/04-BENCHMARKS.md), ADR-012, ADR-022, ADR-026, `docs/adrs/ADR-0001-manufacturer-tier-ebatt-owned-curation-overlay.md` |

## Context

Five catalogues and three manufacturer identities coexist (00 §1.4). "Global" means rows owned by the `ebatt` site for batteries (`src/lib/batteries/visibility.ts:25-31`) but `tenant_id IS NULL` for power components (`src/lib/components/queries.ts:22-25`). `vendor_listings` embeds its own product data (`0040:24-54`), so two distributors of one Eltek rectifier create two product copies. ADR-012 intended `tenant_id` as the trust mechanism, but the shipped system uses a separate Atlas knowledge base plus a promotion gate (00 §2, D1).

## Decision

1. **Brand** (with a publisher org, or the operator as custodian) → **Product**: one master row per (brand, model number), a thin registry pointing into the existing typed spec tables (`spec_table`, `spec_id`). No EAV; new categories get typed tables (ADR-022's rule).
2. `visibility` is `public` or `org_private` (+ owner org). "Global" means `public`, nothing else.
3. **Offers** carry an organisation's commercial terms (price in integer minor units, currency, validity, stock with `stock_as_of`, lead time, territories, visibility). They never change engineering values.
4. **Org overlays** (enable, recommend, default, hide) replace `catalog_scope`; the three scope values map onto overlay defaults for one release.
5. **Trust tiers** T0 discovered → T1 operator-entered (with `review_status` carried verbatim, so the 24 seeded Eltek components stay `unreviewed`) → T2 publisher-verified → T3 evidence-backed. A tier rises only through its named action. Provenance columns (`source_citation`, `review_status`, `data_vintage`) are kept.
6. Search-before-create is mandatory; duplicates are merged.

## Alternatives considered

- **Keep per-tenant copies (`tenant_id` on product rows).** Pros: no migration. Cons: duplicates per distributor; no way to know two offers are the same product. Rejected.
- **Full PIM with attribute sets (EAV).** Rejected (ADR-022: breaks CSV round-trip and indexes).
- **Platform as sole curator (Aurora).** Rejected as the end state: the thesis is publisher self-publishing (H2). Kept as the starting state: the operator is custodian until a brand is claimed.

## Consequences

- **Positive:** one product, many offers; engines untouched; provenance survives; the federation unit becomes obvious (ADR-050).
- **Negative:** a backfill over four typed tables; overlay joins on every catalogue read.
- **Risks:** product matching errors merge two real products. Mitigation: merge requires an operator action and is reversible (merge log).

## Supersedes / amends

Amends ADR-034: a design instance's `catalogueRef` points at `product_id`, whose spec pointer resolves to the typed table ADR-034 lists. Supersedes ADR-012's mechanism (trust by tenant) while keeping its principle (discovered data never pollutes the curated catalogue). Supersedes ADR-026's `catalog_scope` semantics; ADR-026's brand columns stay. Completes ADR-022's open "manufacturers.vendor_type for the first branded site" item by moving roles to ADR-045.

## Open detail (settled at spec authoring)

Category taxonomy v1; matching rules (normalised model numbers); the merge log; the T3 evidence checklist.

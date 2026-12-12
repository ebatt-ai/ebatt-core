# ADR-055: One RFQ Pipeline for Three Entry Points; Catalogue ↔ Design Studio Escalation and Matching

> **TL;DR** The Design Studio, the DC System Configurator and the PV Package Finder all create the same RFQ, invitations and generic quotes. A standard system opens in the Design Studio (or Hybrid Calculator) as a persisted starting design with its origin kept, and a custom design is offered matching standard systems within tolerance.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Quotes / Design Studio |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [08 §5](../docs/multi-tenancy/08-STANDARD-SYSTEM-CATALOGUES.md#5-integration-contract-between-the-tiers-mt-t1-adr-055), ADR-048, ADR-034, `src/lib/dc-systems/send-to-studio.ts`, `src/app/room-layout-3d/charger-envelope.ts`, `src/hooks/useRequestQuote.ts`, `migrations/0070_project-context-dc-system-result.sql` |

## Context

The DCSC already hands its result to the Design Studio in two ways: a one-shot `sessionStorage` payload with dimensions only, read once and expiring after 30 minutes (`send-to-studio.ts:1-76`), and the persisted project snapshot `dc_system_result_json`, which the studio reads to draw the charger envelope (`charger-envelope.ts:4-5`, `:111-113`). A DCSC quote request stores `selectedSystemId` (`useRequestQuote.ts:366-388`), but submission matches every vendor instead (`src/lib/quotes/queries.ts:551-573`). The AI assistant's project record omits the DC result (`src/lib/ai/project-record.ts:52`). There is no PV catalogue and no route back from a custom design to a standard one.

## Decision

1. **One pipeline.** Every entry point creates `quote_requests` (with buyer `org_id`, origin `site_id`, and `standard_system_id` + `version` where a standard system is involved) → `rfq_invitations` with stored reasons (`site_owner`, `selected_publisher`, `derived_from_publisher`, or a channel-policy rule) → generic quotes (ADR-048) → acceptance into the doc register.
2. **Escalation is persisted.** `POST /api/v1/projects/{id}/design/from-standard-system` writes the selection and `origin = { id, version }` to the project; the Design Studio (DC) and the Hybrid Calculator (PV, until a PV studio mode exists) hydrate from the project. The `sessionStorage` bridge is retired.
3. **Origin carries to RFQs.** An RFQ from a derived design pre-invites the standard system's publisher beside the buyer's own choices (07).
4. **Matching is deterministic.** DC: same voltage, Ah and charger A within [need, need × 1.25] (OD-33, owner-tunable), in the buyer's market, published only; a row is claimed as a match only when the need and the row state the same rating basis (rate hours, end cell voltage per cell and reference temperature, equal after the rounding the `dc_systems` import applies, with no conversion between bases; OD-39 and the owner's ruling of 2026-11-14, EBATT-729). The need's basis is the IEEE 485 result's stated basis with the design end voltage; a DC System Configurator need states none. A row inside the tolerance with no common basis is listed separately as not claimed as a match, with its basis or "rating basis not stated"; where the required capacity was not computed at the design end voltage, the match says so. PV: verified claims covering the project's load, hours and autonomy. Results list differences; a price comparison appears only when both prices exist.
5. **ProjectContext and AI.** `dc_system_result_json` (exists) and `pv_package_result_json` (new) carry id + version + snapshot, and the AI project record includes both.

## Alternatives considered

- **Keep the `sessionStorage` bridge.** Cons: lost on reload or across devices; no origin; no RFQ link. Rejected.
- **Separate RFQ flows per tool.** Cons: three inboxes for vendors, three routing rule sets. Rejected.
- **Escalate PV packages into a new Design Studio PV mode now.** Deferred (OD-32); the Hybrid Calculator is the custom path for PV today.

## Consequences

- **Positive:** vendors see one inbox; buyers move between tiers without retyping; quotes cite exactly what was chosen.
- **Negative:** the studio's DC hydration path changes; the RFQ gains columns.
- **Risks:** matching suggestions read as endorsements. Mitigation: show differences, data vintage and trust tier on every suggestion.

## Supersedes / amends

Retires the configurator → studio `sessionStorage` bridge (EBATT-306). Extends ADR-048 with entry-point reasons.

## Open detail (settled at spec authoring)

The escalation endpoint contract and the `pv_package_result_json` shape. (The matching tolerance was decided as OD-33.)

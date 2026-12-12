# ADR-047: Brand Authorisation, Territories and Per-Brand Channel Policy

> **TL;DR** Territories, brand authorisations with a visible source, and per-brand channel policies set by publishers: site-owner routing first, then buyer's choice among authorised partners with consent. No price parity, no margin settlement.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33; implements owner decision OD-4 as amended in 07) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Marketplace / Routing |
| **Decision-makers** | Vanya (owner); channel framework supplied 2026-10-10 |
| **Companion documents** | [07-CHANNEL-RULES](../docs/multi-tenancy/07-CHANNEL-RULES.md), [02 §3](../docs/multi-tenancy/02-DOMAIN-MODEL.md#3-channel-p5), [01 K2, K3, K15](../docs/multi-tenancy/01-TENANT-ARCHETYPES.md) |

## Context

RFQs are matched against every active vendor with no territory or authorisation filter (`src/lib/quotes/queries.ts:551-573`, `src/lib/quotes/matching.ts:90-97`); region is one of six continents (`0009:78-79`); the buyer's client picks the lead's vendor (`src/app/api/v1/vendor-leads/route.ts:36`). A first branded site's customer's RFQ can reach that site's competitor (R3). Real authorisations are per brand per territory, usually self-declared and rarely explicit about exclusivity (K2); manufacturers sell direct and through partners at once (K3).

## Decision

1. **Territory** is a hierarchy (country → state/region; island groups), seeded for AU, NZ and Pacific Island countries (OD-3); the first Pacific markets are Cook Islands and Niue, then Fiji, Samoa and Tonga (OD-25).
2. **Brand authorisation** = brand × org × role × territory × product scope × exclusivity × conditions × validity, with a **source**: `self_declared`, `publisher_granted` or `operator_verified`. The source is always displayed.
3. **Channel policy** is set by each brand's publisher per territory, with platform defaults: direct threshold on the brand's own content (evaluated once at RFQ submission from the design), strategic buyer orgs, deal-registration window and approval, max partners per lead (3), response SLA, SI value-add share, aggregation window.
4. **Routing:** site-owner routing first (an RFQ on a white-label site goes to the site owner, Phase 1); otherwise buyer's choice of prime among qualified orgs, each brand's policy deciding the sourcing path; contact details move only by consent; every invitation stores its reason.
5. **Never built:** price-parity enforcement and margin-split settlement (07 rules 2b, 3b).

## Alternatives considered

- **Adopt the owner's framework verbatim.** Pros: familiar channel-programme terms. Cons: single-manufacturer assumptions break multi-brand systems; price parity and "primary distributor" auto-routing carry competition and privacy risk (07 §1). Rejected in part; amended version adopted.
- **Pure open marketplace (any vendor, any lead).** Today's behaviour. Rejected: causes R3 and channel conflict.
- **Inferred authorisation (from trade-body membership or listings).** Rejected (Octopart mislabelling, 04 §1).

## Consequences

- **Positive:** R3 closed; publishers control their channel without eBatt arbitrating each deal; explainable routing.
- **Negative:** publishers must maintain line cards; defaults apply when they do not.
- **Risks:** competition-law and privacy exposure if rules drift toward price coordination or unconsented disclosure. **Legal review is a Phase 3 entry criterion.** Nothing in this record is legal advice.

## Open detail (settled at spec authoring)

The AU/NZ competition-law and privacy review, completed before Phase 3 ships (OD-24, owner action OA-4; OD-8 and OD-9 already taken); default policy values; dispute flow for contested self-declared authorisations.

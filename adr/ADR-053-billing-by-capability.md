# ADR-053: Billing by Capability and Licence; No Transaction Fee

> **TL;DR** Credits move to organisations; lead credits only for consented releases; licences gate capabilities; subscriptions after H9 is validated; no transaction fee (OD-5). A seeding window (OD-14) keeps publishing free and raises the starter grant to 10 until 31 Mar 2027 or 50 active publishers.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33; implements OD-5 and OD-14) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Billing |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | ADR-011, `src/lib/credits/types.ts`, `src/lib/vendor-listings/leads-write-queries.ts`, `src/app/commercial-licence/page.tsx`, [01 H9](../docs/multi-tenancy/01-TENANT-ARCHETYPES.md) |

## Context

Revenue today: buyer credit packs for PDF reports (Stripe one-off payments), vendor lead credits (1 per unlock, 3 free on approval, ADR-011), and commercial licences sold offline. Vendor credits sit in the user-credits table under `user_id = String(manufacturerId)` (`leads-write-queries.ts:93-107`). Owner decision OD-5: eBatt stays a software-and-leads platform; the buyer contracts with and pays the prime; no transaction fee for now.

## Decision

1. **Credits move to organisations**: an `org_credits` ledger replaces the `String(manufacturerId)` convention; buyer personal orgs keep report credits.
2. **Lead credits** are charged only for a lead release the buyer consented to (07 rule 3c).
3. **Subscriptions per capability** (Stripe subscriptions, Workers fetch client) are introduced only after H9 is validated; until then hosted white-label and self-host licences stay contract-billed, recorded as licence rows that gate capabilities (02 I5; ADR-045).
4. **No transaction fee and no payment handling between buyer and seller.** Reconsider only with an explicit owner decision, because it makes eBatt a party to every order.
5. **Seeding window (OD-14).** Publishing is free for every tenant type until 31 Mar 2027 or 50 active publishers, whichever comes first. Inside the window the vendor starter grant is 10 credits instead of 3. Both limits live in `schema/config.json`. After the window the grant returns to 3, and publishing stays free until a pricing decision taken after H9; nothing starts charging automatically. Detail: [08 §3.4](../docs/multi-tenancy/08-STANDARD-SYSTEM-CATALOGUES.md#34-seeding-window-od-14).

## Alternatives considered

- **Transaction fee / marketplace of record.** Rejected for now (OD-5).
- **Free for vendors forever** (vendor-portal PRD §11 #1). Superseded by ADR-011's credits in practice; kept as the default for publishers (C1) to encourage self-publishing (H2).

## Consequences

- **Positive:** no payment-facilitation, refund or escrow obligations; simple to explain.
- **Negative:** revenue tied to leads and licences, not deal value.
- **Risks:** lead credits feel like paying for a buyer who never responds. Mitigation: SLA re-routing after 2 business days and a refund for leads the buyer withdraws within 48 h (OD-28).

## Supersedes / amends

Amends ADR-011 (the credit store moves from `user_id` strings to organisations; the starter grant stays, at 10 during the seeding window and 3 after it).

## Open detail (settled at spec authoring)

Plan matrix per capability after H9 interviews; Stripe product naming per site (`stripe_product_prefix`). (The refund rule was decided as OD-28: refund within 48 h of a buyer withdrawal; re-route after a 2-business-day SLA.)

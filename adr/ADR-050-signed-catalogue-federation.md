# ADR-050: Signed, Versioned Catalogue Feed for Self-Hosted Instances

> **TL;DR** Federate catalogue entities only, as a signed (Ed25519), cursor-based feed. Anyone may consume; publishing and routed leads need a registered instance and a commercial licence.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33; implements OD-2) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Federation / Licensing |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [03 §4](../docs/multi-tenancy/03-TARGET-ARCHITECTURE.md#4-federation-for-self-hosted-instances-p7-od-2), [02 example (d)](../docs/multi-tenancy/02-DOMAIN-MODEL.md), `src/app/open-source/page.tsx`, `src/app/commercial-licence/page.tsx` |

## Context

The engineering core goes to AGPL-3.0; tenancy administration, catalogue promotion, quote acceptance, lead release and billing are promised as a proprietary `ee/` layer (`src/app/open-source/page.tsx:87-92`), which does not exist in the repo yet (00 §1.13). Catalogue data is licensed separately. Self-hosters must share one model with hosted eBatt (P7). Owner decision OD-2: the AGPL core consumes a signed feed; publishing and routed leads need a commercial licence.

## Decision

1. Federate **catalogue entities only** (brands, products with typed specs, document metadata, public authorisations, offers). Never projects, RFQs, quotes, private products or users.
2. **Pull feed** with cursors (JSON Lines pages; weekly snapshot plus deltas), each page signed with Ed25519 via WebCrypto. Consumers pin the hosted key; keys rotate with overlap.
3. **Consume** is open to any instance, rate-limited, with each record's data-licence terms attached.
4. **Publish** requires a registered instance (id, public key, org, commercial licence). Records are validated, deduplicated and tiered exactly as hosted input (ADR-046).
5. Routed leads reach self-hosters by signed webhook carrying only consented data.
6. Eventual consistency with declared freshness windows; offers carry `stock_as_of`.

## Alternatives considered

- **Full database sync.** Cons: leaks private data; schema coupling across versions. Rejected.
- **Live API calls from self-hosted instances to hosted.** Cons: self-hosted availability depends on hosted. Rejected as the only path; the feed allows offline caching.
- **Allow AGPL instances to publish.** Rejected by OD-2: publishing and lead release are the commercial layer.

## Consequences

- **Positive:** self-hosters stay on the same model; catalogue data quality is preserved.
- **Negative:** a public endpoint to operate; key management.
- **Risks:** data licensing: manufacturer data may not be redistributable. Mitigation: per-record `data_licence`; records without redistribution rights are excluded from the public feed.

## Open detail (settled at spec authoring)

Feed schema v1; key rotation procedure. The `ee/` boundary was decided on 2026-10-11 (OD-7): federation publish is `ee/`; consume is core.

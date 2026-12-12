# ADR-045: Capabilities Composed per Organisation; Tools Gated by Capability

> **TL;DR** Eight capabilities (C1–C8) compose per organisation; archetypes are onboarding presets only; a server-side manifest gates tools by capability and licence.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Multi-tenancy / Product |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [01 §1, §3](../docs/multi-tenancy/01-TENANT-ARCHETYPES.md), [02 §1](../docs/multi-tenancy/02-DOMAIN-MODEL.md), [03 §6](../docs/multi-tenancy/03-TARGET-ARCHITECTURE.md#6-extension-points-p7), `migrations/0069_manufacturer-vendor-type.sql` |

## Context

The only role model is `manufacturers.vendor_type IN ('battery','dc_system','both')` (`0069:9-11`). Every site gets every tool. Exemplars combine roles (the first branded site: publisher + distributor + integrator + service; Helios likewise; 01 §2), and different organisations need different tools (P6).

## Decision

1. Eight capabilities: C1 Publisher, C2 Distributor, C3 Integrator, C4 Installer/EPC, C5 Engineering Services, C6 Field Service, C7 Buyer, C8 Specifier. An organisation holds any subset; each grant has a status and evidence.
2. Archetype presets (A1–A7 in 01 §3) are onboarding defaults only, never stored as a type.
3. A server-side tool manifest maps tools and routes to capabilities. A site exposes the tools its owner org's capabilities and licence allow; an acting org sees org tools it holds.
4. Capability grants that confer trust (C1 for a brand, C4 in a territory) need evidence: brand ownership, or a credential (ADR-047 and the Credential entity).

## Alternatives considered

- **Fixed tenant types.** Pros: simple. Cons: cannot represent the first branded site or Helios without duplicate orgs. Rejected.
- **Free-form permission sets (Salesforce-style).** Pros: flexible. Cons: complexity built for arbitrary schemas (04 §1). Rejected for now; per-membership permissions cover the need.

## Consequences

- **Positive:** P6 solved by data, not code; presets keep onboarding short.
- **Negative:** one more check per request (cached with the ActorContext).
- **Risks:** capabilities granted without evidence look like endorsements. Mitigation: show `pending` capabilities to their own org only.

## Open detail (settled at spec authoring)

The tool manifest list; presets' exact capability sets; which grants need operator review.

## Implementation note (site-vendor-only AI tool gating, EBATT-896)

EBATT-896 (PRs [#2942](https://github.com/ebatt-ai/ebatt/pull/2942), [#2946](https://github.com/ebatt-ai/ebatt/pull/2946); two sprints; deployed 2026-12-05, worker `68b64d4a-cc8b-4141-83c0-733976f76f3f`, commit `43a328882581`) extends the manifest with a site setting that withholds vendor discovery on a site which has contracted not to show other vendors. On a site whose `tenants.site_settings` carries `"siteVendorOnly": true`, `src/lib/ai/tool-manifest.ts` returns `vendorDiscovery: false`, and `isToolEnabled` refuses exactly `listManufacturers`, `matchManufacturers`, `recommendAtlasManufacturer` and `searchLocalVendorProducts` for the operator, org and closed kinds; every other `BASE_TOOLS` name stays enabled and `estimateSystemCost` keeps its C4 gate. `GET /api/v1/ai/tools`, the chat route and the unregistered-tool repair all read the same manifest.

This stretches rule 3 above. Rule 3 exposes the tools the owner organisation's capabilities and licence allow; this setting hides four tools regardless of capability, because the site's vendor-only promise is about which vendors are listed, not which capabilities the owner holds. The owner accepted the default on 2026-12-05 (PRD §12 Q4, OD-50). The trade-off is deliberate and fail-closed: when the manifest's `tenants` read throws, `siteToolAccessOrClosed` now returns `CLOSED_UNREAD` — the four vendor tools withheld, `calculateIEEE485` still enabled — where it previously returned "base tools only"; on `ebatt` (rule 1) and on any setting-off site the manifest is unchanged. The setting is read from D1 on every request, so it takes effect on the next request rather than after the 3,600 s tenant KV expiry that governs the rest of the site. No migration, schema, route or capability is added.

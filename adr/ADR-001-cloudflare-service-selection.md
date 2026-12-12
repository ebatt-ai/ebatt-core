# ADR-001: Cloudflare Service Selection Strategy

**Status:** Accepted

## Context

eBatt.ai and the shared platform require a distributed infrastructure that provides low-latency global access, serverless scaling, and cost-effective data storage. The specifications reference multiple Cloudflare services (Workers, KV, D1, R2, Durable Objects) but lack clear guidance on when to use each service.

From decision candidates analysis:

- 62 references to Cloudflare patterns across specs
- Multiple specs define bindings without explaining selection rationale
- Risk of inconsistent service usage leading to performance issues

## Decision

Adopt a service selection matrix based on data access patterns:

| Service             | Use Case                                            | Avoid For                         |
| ------------------- | --------------------------------------------------- | --------------------------------- |
| **Workers**         | Request routing, auth validation, API endpoints     | Stateful coordination             |
| **KV**              | Session tokens, feature flags, cached configs       | Frequent writes, complex queries  |
| **D1**              | User profiles, calculation results, relational data | High-write contention             |
| **R2**              | PDF reports, battery datasheets, media assets       | Small/frequent data               |
| **Durable Objects** | Real-time calculations, per-user state, booking     | Global singletons, stateless APIs |

Selection criteria:

1. **Read/Write ratio**: High-read → KV; balanced → D1
2. **Data size**: >1MB → R2; <100KB → KV/D1
3. **Consistency needs**: Strong → Durable Objects; eventual → KV
4. **Query complexity**: Relational → D1; key-based → KV

## Consequences

### Positive

- Clear decision framework for infrastructure choices
- Optimized latency by matching service to access pattern
- Cost efficiency through appropriate service selection

### Negative

- Requires refactoring specs with incorrect service assignments
- Learning curve for developers unfamiliar with Cloudflare ecosystem

### Neutral

- All services accessed via Worker bindings (consistent developer experience)

## References

- `ebatt-spec-01-battery-calculator-interface-spec` lines 158-160 (bindings)
- `ebatt-spec-04-integration-architecture-specification` (Cloudflare patterns)
- Cloudflare Best Practices: https://developers.cloudflare.com/durable-objects/best-practices/

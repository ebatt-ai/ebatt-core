# ADR-049: Shared D1 with `org_id`, One Data-Access Kernel, Quantified Split Triggers

> **TL;DR** Keep one shared D1 with `org_id`, enforced by one data-access kernel and a CI guard. Move an organisation's private tables to its own database only on measured triggers T1–T5.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Security / Data |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [03 §2](../docs/multi-tenancy/03-TARGET-ARCHITECTURE.md#2-isolation-strategy-p1-p8-fixes-r1r3-r7-r8), [00 §4](../docs/multi-tenancy/00-AS-IS-REVIEW.md#4-tenant-isolation-risks-ranked), [04 §2](../docs/multi-tenancy/04-BENCHMARKS.md), ADR-012 (per-tenant DB rejected), `scripts/worker-constraint-guard.ts` |

## Context

Isolation today is per query: about 20 of 80+ tables carry `tenant_id`, and 65 of 139 authenticated route files never mention a tenant (00 §1.1). Thirteen isolation risks trace mostly to design facts, not careless queries (00 §4). D1 caps a database at 10 GB (not raisable), sets jurisdiction only at creation, and cannot join across databases (04 §2). The current database's size is unverified.

## Decision

1. Keep **one shared D1** for hosted tenants, with `org_id` on every org-owned row.
2. All reads and writes of org-owned tables go through a **data-access kernel** that requires an `ActorContext` and injects the org predicate or visibility clause.
3. A **static CI guard** (`org-scope-guard`, modelled on `guard:worker`) fails the build on SQL that touches an org-owned table without `org_id`, except reviewed `-- org-scope: platform` lines. Its baseline only shrinks.
4. Extend the EBATT-530 ownership census with an "other org" probe for every owned id.
5. Move an org's **private** tables to its own D1 only on these triggers: T1 shared DB ≥ 6 GB; T2 one org ≥ 30 % of private rows, storage or writes; T3 p95 write latency > 100 ms for 7 days with replicas in use; T4 jurisdiction requirement; T5 contract clause. Multi-org records never move.

## Alternatives considered

- **Database per tenant now.** Pros: hard isolation, per-tenant restore. Cons: catalogue, RFQs and quotes span orgs and cannot join across databases; binding sprawl (ADR-012's reasons). Rejected as default; kept as T2–T5 exit.
- **Workers for Platforms per tenant.** Rejected: for untrusted tenant code (04 §2).
- **Per-query discipline only (status quo).** Rejected: it let R1–R13 accumulate unnoticed, and the worst of them (R1–R3) come from design facts that per-query care cannot fix.

## Consequences

- **Positive:** isolation becomes a property checked by CI; split criteria are measurable, not a judgement call.
- **Negative:** large refactor of query sites behind the kernel, staged by table.
- **Risks:** the guard's SQL detection misses dynamic SQL. Mitigation: kernel-only accessors for new tables; dynamic SQL banned for org-owned tables.

## Open detail (settled at spec authoring)

The org-owned table list; the guard's matching rules; first `wrangler d1 info` size reading (operator action before `mt-p1a`).

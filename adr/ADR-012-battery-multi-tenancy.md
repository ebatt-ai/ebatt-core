# ADR-012: Battery Catalog Multi-Tenancy via `tenant_id`

- **Status:** Accepted
- **Date:** 2026-05-22
- **Spec:** EBATT-234 — Multi-Tenant Batteries Foundation (`tenant_id` on `batteries` + `manufacturers`)
- **Deciders:** iwo-dbos planner / builder / Vanya Smythe (operator decision 2026-05-22)

## Context

The eBatt.ai platform stores battery reference data in two D1 tables (`batteries`, `manufacturers`). As of EBATT-234, these tables are a single global namespace shared by all consumers. This creates a trust-isolation problem for Phase D:

- **Operator-curated batteries** (95 rows, EverExceed import) are manually verified. They are high-trust.
- **Atlas-discovered batteries** (EBATT-235) are autonomously extracted from manufacturer datasheets. Quality is unverified at ingest time. They must not pollute the curated catalog.
- **Future vendor catalogs** (out of scope here) will add a third tier.

Without a tenant isolation column, EBATT-235 cannot write `'atlas'`-provenance rows to D1 without immediately surfacing them in the same API responses used by designers, room-layout tools, and the AI assistant. There is no safe way to separate the datasets after the fact without a schema change.

Migration `0004_multi-tenancy.sql` (an earlier spec) already added `tenant_id` to user-facing tables and created the `tenants` table. `resolveTenant(request, env)` is the canonical resolver — it reads the Host header, hits KV, falls back to D1, ultimately defaults to `'ebatt'`. EBATT-234 extends the same proven pattern to the battery catalog tables.

The decision was forced by the operator's Phase D directive: "Atlas-discovered batteries must be tenant-isolated from operator-curated batteries for trust/quality tracking." Requirement captured in the EBATT-234 spec source note referencing the operator decision of 2026-05-22.

## Decision

Add `tenant_id TEXT NOT NULL DEFAULT 'ebatt'` to both `batteries` and `manufacturers` D1 tables via migration 0036, and thread the `tenant_id` parameter through every read and write path in the codebase. All existing behavior is preserved — every route resolves tenant via `resolveTenant(request, env)`, which returns `'ebatt'` for the canonical `ebatt.ai` host. All 95 existing battery rows are backfilled to `tenant_id='ebatt'` by the migration.

We will NOT add cross-tenant query capability, per-tenant UI badges, or vendor namespaces in this spec — those are EBATT-235+ scope.

The `manufacturers` UNIQUE constraint is rebuilt from `(name)` to `(tenant_id, name)` — two tenants can each have a "Saft" row. The `(manufacturer_id, model_name)` UNIQUE on `batteries` is unchanged.

Tenant consistency between `batteries.tenant_id` and the referenced `manufacturers.tenant_id` is enforced at the application layer in `upsertBattery` (not via SQL trigger — D1 STRICT does not support triggers reliably). This guard throws an explicit error on mismatch rather than silently inserting an inconsistent row.

The `manufacturers` table is rebuilt using the SQLite-documented table-recreate pattern (`CREATE TABLE manufacturers_new AS SELECT...; DROP TABLE manufacturers; ALTER TABLE manufacturers_new RENAME TO manufacturers`) because D1 STRICT mode does not allow `ALTER TABLE ... ADD CONSTRAINT` or `DROP CONSTRAINT`.

**Deploy status:** Deployed 2026-05-22. Worker `921962ab-1433-42b3-8f18-776aa7e07bad` live at `ebatt.ai`. Migration 0043 applied (slot 0036 was taken by the time of deploy). See D1 Migration Mechanics postscript below for the approved architectural amendment to the manufacturers table scope.

## Consequences

- **Positive:** EBATT-235 (Atlas Ingestion-Dump Receiver) is unblocked — it can write rows under `tenant_id='atlas'` without polluting the operator-curated catalog. `resolveTenant()` is unchanged; no new resolver infrastructure. All 95 existing production rows survive the migration with `tenant_id='ebatt'`. The composite indexes `idx_batteries_tenant_model` and `idx_batteries_tenant_mfr` preserve read p95 latency.
- **Negative:** One additional D1 round-trip on every `upsertBattery` call (the cross-tenant FK guard reads `manufacturers.tenant_id` before insert). This is acceptable — battery writes are admin-only and infrequent. The migration must run before the worker deploy and cannot be rolled back safely once EBATT-235 has written `'atlas'` rows (the down migration drops all non-`'ebatt'` rows with a DATA WARNING).
- **Neutral / open:** Per-tenant battery picker UI (showing trust badges), cross-tenant search, and vendor namespaces are explicitly out of scope. The tenant consistency guard is application-layer only; a future spec could strengthen it with a computed column or trigger if D1 STRICT support improves.

## Alternatives Considered

- **Global namespace with a separate `atlas_batteries` table.** Rejected because it would require a parallel query path in every reader, duplicating the entire batteries/manufacturers schema. Denying the use of existing `resolveTenant()` infrastructure and existing composite-index patterns makes this more complex, not less.
- **Soft-delete / `is_curated` boolean flag.** Rejected because it doesn't generalize to future vendor namespaces (`tenant_id='vendor:enersys'` etc.) and doesn't compose with the existing `tenants` table and `resolveTenant()` resolver. A boolean flag is a two-valued special case of a string tenant discriminator.
- **Separate D1 databases per tenant.** Rejected because D1 cross-database JOINs are not supported, and EBATT-235 needs the same `manufacturers` rows for FK resolution. Binding proliferation in `wrangler.jsonc` would be hard to manage.

## References

- Spec: `docs/agent-comms/EBATT-234/SPEC.md`
- Migration up: `migrations/0043_battery-tenant-scoping.sql` (slot 0036 was taken at deploy time)
- Migration down: `docs/migration-rollbacks/0043_battery-tenant-scoping.down.sql` (relocated from `migrations/` to avoid wrangler mis-detecting it as a pending migration)
- Deploy runbook: `docs/runbooks/EBATT-234-deploy-runbook.md`
- Existing tenant resolver: `src/lib/api/tenant.ts`
- Prior multi-tenancy migration: `migrations/0004_multi-tenancy.sql`
- Related spec (depends on this): EBATT-235 — Atlas Ingestion-Dump Receiver
- Related ADRs: ADR-010 (config centralization — precedent for using existing infrastructure rather than forking)

---

## D1 Migration Mechanics Postscript (2026-05-22)

**Approved amendment: `manufacturers` table stays global (no `tenant_id` column).**

The original decision above required tenant-scoping both `batteries` and `manufacturers` via a SQLite table-recreate pattern: `CREATE TABLE manufacturers_new (...); INSERT INTO manufacturers_new SELECT ...; DROP TABLE manufacturers; ALTER TABLE manufacturers_new RENAME TO manufacturers`. This pattern is well-established in the SQLite documentation and was used in 4 prior eBatt.ai migrations.

**What failed:** The D1 remote API enforces FK constraints at the HTTP transport layer, independently of any PRAGMA settings. Specifically:
- `PRAGMA foreign_keys = OFF` — ignored by D1 remote API (attempt-13: `DROP TABLE manufacturers` fails because `batteries.manufacturer_id` FK is enforced)
- `PRAGMA defer_foreign_keys = TRUE` — also ignored by D1 remote API for the same reason (attempt-14: same failure despite all 4 prior migrations using this pattern successfully on other tables)

The key distinction: prior migrations that used `PRAGMA defer_foreign_keys = TRUE` did NOT involve dropping a table that is the target of an FK from another table. D1 remote API appears to enforce FK constraints on `DROP TABLE` regardless of PRAGMA state. The via-api.sh approach (POSTing all statements as a single HTTP request) did not resolve this — the API still enforces FKs per-statement before committing the batch.

**Operator decision (commit `f6e9926f`):** Rather than attempting a two-step migration (recreate `batteries` without FK → recreate `manufacturers` → recreate `batteries` with FK restored), the operator simplified the migration to a pure `ALTER TABLE batteries ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'ebatt'`. Manufacturers remain a global reference table — the UNIQUE constraint stays as `(name)`, and no `tenant_id` column is added.

**Implications for EBATT-235:** The original spec assumed `manufacturers` would also be tenant-scoped, so `upsertManufacturer` could insert an `'atlas'`-tenant "Saft" row without conflicting with the `'ebatt'`-tenant "Saft" row. Since manufacturers are now global, EBATT-235's `upsertManufacturer` must either: (a) find-or-create manufacturers in the global namespace (safe — manufacturer names are stable reference data), or (b) accept that EBATT-235-imported batteries may share manufacturer rows with operator-curated batteries (which is actually desirable for deduplication). The cross-tenant FK guard in `upsertBattery` (`params.tenant_id !== manufacturer.tenant_id`) should be relaxed for the manufacturers-global case in EBATT-235.

**The `idx_manufacturers_tenant_name` index** mentioned in the original spec was NOT created (no `tenant_id` column on `manufacturers`). Only `idx_batteries_tenant_model` and `idx_batteries_tenant_mfr` were created.

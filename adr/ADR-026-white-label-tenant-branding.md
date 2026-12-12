# ADR-026: White-Label via the Existing `tenants` Row + Branding Columns + `tenant_id`-Scoped Catalog; No Second Worker

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-04 — the owner approved EBATT-585 at the dsc-pw authoring gate, ratifying this direction; the Sprint 1 and Sprint 5 migration gates were approved by the operator under the owner's additive-migration delegation) |
| **Date** | 2026-09-07 |
| **Domain** | Architecture / Multi-tenancy |
| **Decision-makers** | Vanya (owner, D1 2026-09-07); PRD v2 review session |
| **Companion documents** | [PRD v2 §4.0](../docs/prds/EBATT-DS-COMPONENTS-PRD-v2-2026-09-07.md), [`migrations/0004_multi-tenancy.sql`](../migrations/0004_multi-tenancy.sql), [`src/lib/api/tenant.ts`](../src/lib/api/tenant.ts), [ADR-012 (battery multi-tenancy)](ADR-012-battery-multi-tenancy.md), SYSTEM-008 plan |

## Context

The first branded site's operator wants a branded DC-system configurator on the eBatt engine (consulting + licence). SYSTEM-008 already shipped Host-header tenant resolution (`resolveTenant`, KV-cached, 21 call sites), a `tenants` table with identity/CORS/cookie/Stripe fields, and `tenant_id` on users/sessions/credits/api_keys. It did not ship logo/colour/product-name fields, a client-side brand context, or tenant-scoped catalogs. `worker-entry.ts` hard-codes `TENANT_ID='ebatt'` for cron sweeps.

## Decision

A branded-site tenant is **one `tenants` row** plus four additive columns (`logo_url`, `primary_color_hex`, `product_name`, `catalog_scope`), a server-side `TenantBrand` context provided from the root layout, and catalog scoping through `power_components.tenant_id` (NULL = global) applied in the list route per `catalog_scope`. The branded site's domain binds only through `tenants.domain`. *As-built amendment (EBATT-585 Sprint 5, owner input I3, 2026-10-04):* `tenants.domain` = the branded site's host is the **primary** at launch (the tenant-row migration). When the customer host (Cloudflare for SaaS custom hostname) is live, the switch is a one-row UPDATE migration plus a 301 redirect rule from the old host. There is no `alias_domains` column and never a second tenant row. No second worker, no fork, no theme editor. PW audits the cron `TENANT_ID` hard-code and fixes it only if a branded-site user row would be swept wrongly (finding below: it is not misfiled, but it fails; the fix is a follow-up).

**Amended by ADR-060 (EBATT-682, 2026-11-10).** The as-built "no alias column" rule is reversed for hostnames: `tenant_domains` (migration `0095`) records every host a tenant answers on, with `tenants.domain` kept as the denormalised primary. There is still no second tenant row, and the branded site's host keeps answering (as the primary today, as an alias after the operator switch). No 301 rule ships; each host answers as the same tenant with its own host-only session cookie. See [ADR-060](ADR-060-tenant-hostnames-primary-and-aliases.md).

## Alternatives considered

- **Separate worker / fork** — pros: total isolation; cons: doubles deploys, secrets, migrations, and CI for one customer; contradicts SYSTEM-008's whole point. Rejected.
- **The first branded site as a skin over the global Eltek catalog** — pros: no CSV work; cons: a branded-site configurator recommending Eltek modules is not the product its operator is buying. Rejected (D1).
- **Full SYSTEM-008 (theme editor, terminology service, custom-domain UI)** — deferred; PW takes only what the MVP needs.

## Consequences

- **Positive:** one migration, one row, a few dozen lines of brand plumbing; every later tenant is a row.
- **Negative:** `catalog_scope` semantics must be honoured by every future catalog route. Cabinets are out of scope here. *Amended (EBATT-BUGFIX-1531, 2026-10-06):* batteries are no longer "global"; battery **reads** honour `catalog_scope` too (see "As built (EBATT-BUGFIX-1531)" below).
- **The first branded site's catalogue at launch:** the launch scope is `tenant_plus_global` (owner input I4), so the branded site sees the global Eltek rows until it imports its own and the scope is switched to `tenant_only`. This is a known tension with the "skin over the global Eltek catalog" rejection above; it is an owner decision (I4), taken because `tenant_only` shows an empty catalogue until the branded site's rows exist.
- **Risks:** Stripe checkout metadata per tenant already exists (`stripe_product_prefix`) but the branded site's billing is licence-based, not per-report — confirm nothing in the credits path assumes `ebatt`.

## As built (EBATT-585 Sprints 1–5)

The former "To complete before Accepted" items, filled in:

- **Columns as landed** (`migrations/0081_tenant-branding.sql`): `logo_url`, `primary_color_hex`, `product_name` (nullable TEXT; NULL = today's eBatt UI) and `catalog_scope TEXT NOT NULL DEFAULT 'tenant_plus_global'`. There is no CHECK constraint (house rule): `CATALOG_SCOPES` in `src/lib/api/tenant.ts` owns the vocabulary, and unknown values map to the default. The values are read only through `tenantBrandFields` / `tenantCatalogScope`, which tolerate pre-0081 KV-cached tenant JSON and validate the colour (`^#[0-9a-fA-F]{6}$`) and the logo URL before either reaches markup.
- **The branded row:** the tenant-row migration, a plain INSERT of the owner's I1–I4 values (a pre-existing row for the branded tenant fails loudly rather than being skipped).
- **Demo alias / domain (I3):** a domain switch plus a 301 redirect rule, not an `alias_domains` column — see the amended Decision paragraph.
- **Scope rule:** `catalog_scope` governs catalogue **reads** only. The list route `GET /api/v1/components` and the equipment-rack optimize route (`POST /api/v1/equipment-racks/optimize`) pass `tenantCatalogScope(tenant)`. Write paths (CSV export, CSV import, admin PATCH) keep the default scope, which is the writable superset; write permission stays `canWriteComponent`. `VISIBLE: Record<CatalogScope, …>` in `src/lib/components/queries.ts` makes a new scope value a compile error until it has a SQL clause.
- **Cron audit (`src/worker-entry.ts` `TENANT_ID = 'ebatt'`):** the hard-code reaches only `autoSettleStaleClarifications`. Its stale-thread SELECT has no tenant filter, and each thread is settled with `tenantId: 'ebatt'` and `authority: 'system'`. For a branded-site project's stale clarification thread, `saveGeneratedDocument` takes the new-document branch and calls `generateDocNumber`, which looks the project up under `tenant_id = 'ebatt'` and throws (`src/lib/doc-register/doc-number.ts`). The per-thread catch counts it as failed. **Effect: the settlement fails and is retried, and fails, on every daily run; it does not misfile a document under `ebatt` and consumes no `ebatt` doc number.** This is a functional gap (branded-site threads never auto-settle), not cross-tenant leakage. *Unverified inference:* this assumes a branded-site user's project is created under `project_contexts.tenant_id` = the branded site's tenant; the project-create route was not traced end to end. If it were created under `ebatt`, the save would succeed and file under `ebatt`. **Follow-up owed (owner op O4):** before branded-site users can raise vendor clarification threads, the operator opens an issue to derive the tenant per thread from `project_contexts.tenant_id`. No fix ships in EBATT-585.
- **Runtime Acceptance probe:** `dsc-pw-tenant-brand` (`scripts/verify-dsc-pw-tenant-brand.ts`, CI leg `.github/ra-legs/1600-dsc-pw-tenant-brand.sh`), legs RA-PW-seed and RA-PW-a–j; RA-PW-j asserts the 0082 row, the branded site's title, brand colour, logo asset and catalogue on the branded site's host.
- **Status:** left `Proposed (complete …)`. The owner's inputs are recorded in the EBATT-585 spec, but no ratification is; the owner flips this to Accepted at the Sprint 5 migration gate.

## As built (EBATT-BUGFIX-1531)

- **Rule.** Battery catalogue **reads** honour `catalog_scope`. A "global" battery row is a row owned by `DEFAULT_TENANT_ID` (`'ebatt'`), **not** a row with a NULL tenant: `batteries.tenant_id` is `TEXT NOT NULL DEFAULT 'ebatt'` (migration 0043), and making it nullable needs a table rebuild that fails on remote D1 because of the FK. The eBatt tenant's catalogue is the platform catalogue. One helper owns the clause, `visibleBatteryClause` in `src/lib/batteries/visibility.ts`:

  | scope | clause | binds |
  |---|---|---|
  | `global` | `b.tenant_id = ?` | `[DEFAULT_TENANT_ID]` |
  | `tenant_only` | `b.tenant_id = ?` | `[tenantId]` |
  | `tenant_plus_global` | `b.tenant_id IN (?, ?)` | `[tenantId, DEFAULT_TENANT_ID]`; for `tenantId === DEFAULT_TENANT_ID` it is `= ?` with one bind |

  For the eBatt tenant every scope yields the pre-fix SQL, so eBatt results are unchanged.
- **Where it applies.** `getBatteries`, `getBatteryById`, `searchBatteries` and `getBatchDischargeRates` (`src/lib/batteries/queries.ts`) require a `BatteryVisibility`, so `tsc` rejects a caller that passes a bare tenant id. Host-resolved routes (battery list, detail, search, advanced search, select, export, hybrid match-products) build it with `batteryVisibility(tenant)`. Callers that hold only a tenant id (the IEEE 485 calculate route, the AI battery, calculation, project-write and recommendation tools, and the workflow battery-select executor) use `batteryVisibilityForTenantId`, which reads the scope from the tenant row through `resolveTenantById`. The AI tools' cached battery reads carry the visibility in their KV cache key, so one tenant's cached result is not served to another.
- **Writes are unchanged.** This fix changed no write path; each keeps its pre-existing tenant behaviour. `getBatteryByModelName`, the `upsertBattery` existence check, CSV import and datasheet approval bind only the caller's own tenant id. Deactivate/reactivate (`setBatteryDeactivated`) is a by-id `super_admin` operation with no tenant filter, and Atlas promotion (`src/lib/atlas/promotion-writer.ts`) upserts on the global `(manufacturer_id, model_name)` key. This fix changed neither of them.
- **Not covered.** Seven battery reads had no tenant filter before this fix and still have none: quotes `response-queries.ts`, `project-workflow/step-executors.ts`, `validate/battery/route.ts`, `ai/tools/validation-tools.ts`, `validation/import-validator.ts`, `atlas/promotion-product-queries.ts`, and `document-queries.ts` `getDocumentById`. This matters only if a tenant ever uses `tenant_only`.
- **Side effect.** The `ethospower` tenant (migration 0004) also has the default `tenant_plus_global` scope, so it now reads the eBatt catalogue as well.
- **Runtime Acceptance probe:** `ebatt-bugfix-1531-catalog-scope` (`scripts/verify-ebatt-bugfix-1531-catalog-scope.ts`, CI leg `.github/ra-legs/1780-ebatt-bugfix-1531-catalog-scope.sh`), legs RA-1531a–f.

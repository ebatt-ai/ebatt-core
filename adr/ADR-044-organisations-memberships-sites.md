# ADR-044: Organisations, Memberships and Sites Are Separate Entities

> **TL;DR** Separate who (organisation), what (membership roles, capabilities) and where (site). One acting organisation per request; platform roles only for operator-org members; a personal organisation for every user. Fixes R1, R2, R7, R8 at the root.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / Multi-tenancy |
| **Decision-makers** | Vanya (owner); master-plan review 2026-10-10 |
| **Companion documents** | [02 §1](../docs/multi-tenancy/02-DOMAIN-MODEL.md#1-identity-and-tenancy-p1-p6), [03 §2.1](../docs/multi-tenancy/03-TARGET-ARCHITECTURE.md#21-request-pipeline), [00 §1.1–1.2](../docs/multi-tenancy/00-AS-IS-REVIEW.md), ADR-026, ADR-040, `migrations/0004_multi-tenancy.sql` |

## Context

A `tenants` row is a site: one hostname, brand, cookie domain and catalogue scope (`migrations/0004_multi-tenancy.sql:6-20`). There is no record of the business behind it. Users have one home tenant and one global role (`migrations/0038a_users-role-expert-rebuild.sql:39`, `:55-56`); vendors are a separate login pool tied to a `manufacturers` row (`0009:30-44`). Cross-site staff access is a code constant (`src/lib/auth/tenant-access.ts:5-10`). Real organisations hold several roles at once (K1) and need their own admins. A global `admin` role lets any tenant's admin read every tenant's RFQs and documents (R1) and write the global catalogue (R2).

## Decision

1. Introduce **Organisation** (`business` | `personal` | `operator`), **Membership** (user × org × role `owner|admin|member|viewer`, `project_access`, `can_see_cost`) and keep **Site** = today's `tenants` row plus `owner_org_id`.
2. Every request resolves one **acting organisation** from the user's memberships. The Site decides presentation and tool set only.
3. Platform roles (`admin`, `super_admin`) take effect only for members of the operator organisation.
4. Every user gets a personal organisation (backfilled), so ownership can move from `user_id` to `org_id`.
5. Vendor logins stay in `manufacturer_users`. A vendor user becomes a member of the vendor's organisation on first sign-in to the main app with the **same verified email**. There is no bulk conversion, so nothing collides with the globally unique `users.email` (`0038a:39`).
6. Site admission: members of the site's owner org, users registered on that site (its buyers), and operator staff. Users registered elsewhere stay out, keeping ADR-040's owner decision (option C). `TENANT_STAFF_ACCESS` and the email-domain rule are retired.

## Alternatives considered

- **Keep tenant = organisation; add roles per tenant.** Pros: no new entity. Cons: the first branded site would need one tenant per role, and a site-less organisation (HCB as a supplier with no white-label site) cannot exist. Rejected.
- **Per-tenant duplicate user accounts.** Rejected for the reason ADR-040 gives: `users.email` is globally unique.
- **Organisation hierarchy (parent/child orgs) now.** Deferred: no exemplar needs it yet (01 §2); groups such as Bapcor → HCB can be modelled later as an org connection.

## Consequences

- **Positive:** fixes R1, R2, R7 and R8 at the root; models HCB, the first branded site and Enatel honestly; one login for buyer and vendor work.
- **Negative:** an org switcher in the UI; every user-owned query needs migrating behind the kernel (ADR-049); vendor portal auth converges with user auth.
- **Risks:** backfill mistakes assign rows to the wrong org. Mitigation: backfill to personal orgs only, except rows created on the branded site's host by the branded site's staff, which are listed and reviewed before assignment.

## Supersedes / amends

Amends SYSTEM-008 (tenant becomes site only) and ADR-026 (site gains an owner org). Supersedes ADR-040's rule table; its session-resolution and logout mechanics stay.

## Open detail (settled at spec authoring)

Final DDL and migration numbers; org-switcher UX; the list of branded-site rows to reassign; whether ethosPower keeps a site.

## Implementation note (MT-P0-S2 interim, EBATT-647)

EBATT-647 (PRs #1756, #1762, #1768; deployed 2026-11-07, worker `2720dbdf-a544-4736-be7e-b2648d6099aa`) implements rule 3 in its Phase 0 interim form, before organisations exist. `src/lib/api/authorization.ts` exports `OPERATOR_TENANT_ID = "ebatt"`, `PlatformRole` (`admin | super_admin`), `OPERATOR_ONLY_ERROR` and `requirePlatformRole(context, minimumRole)`, which keeps the `requireRole` hierarchy and additionally requires `context.homeTenantId === OPERATOR_TENANT_ID`; a missing home tenant fails closed. `homeTenantId` is `users.tenant_id`, read on the session path by `getSession` and on the API-key path by the `users` join in `getApiKeyByHash`, never from the request. The site/session tenant (`context.tenantId`) is deliberately not consulted, so operator staff signed in on the branded site's host keep platform rights. Sixteen platform-global admin routes now call the guard (7 in Sprint 2, 9 in Sprint 3); twelve tenant-scoped admin routes keep `requireRole`. `src/__tests__/admin-route-census.test.ts` pins the population at 28 entry files (16 `operator_only`, 12 `tenant_scoped`) and fails when an admin route is unclassified, so a new route cannot ship without a recorded decision.

This is not the final model. mt-p1a replaces the home-tenant test with operator-organisation membership (rule 3 proper). The nine `super_admin`-floor platform routes listed in EBATT-647 §9 (`admin/users/[id]/role`, `admin/migrate-legacy-uploads`, the atlas review/curation/tier/discharge-rates routes, `src/lib/atlas/promote-product-auth.ts`, `isAdmin()` in `src/app/api/v1/design-package/data/route.ts`) still use plain `requireRole`, so a non-operator `super_admin` is not blocked there yet; the census covers `requireRole(…, "admin")` only and operator amendment 7 defers this to mt-p1a.

## Implementation note (rule 3 proper, MT-P1A-S1B, EBATT-656)

EBATT-656 (PRs #1788, #1790, #1792; deployed 2026-11-07, worker `1adebb71-1670-482c-b2e0-a9b2a47e4f43`) replaces the interim home-tenant test with rule 3 proper. `src/lib/orgs/actor-context.ts` resolves one `ActorContext` per authenticated request from memberships: the site's owner organisation when the caller is a member of it, otherwise the caller's personal organisation, never an organisation the caller does not belong to. `AuthContext.actor` carries it on both the session and API-key paths, and `GET /api/v1/orgs/current` exposes it. `src/lib/api/authorization.ts` no longer exports `OPERATOR_TENANT_ID`; `requirePlatformRole` keeps the `requireRole` hierarchy and then requires `context.actor?.isOperatorStaff === true`, where "operator staff" is membership of `org_ebatt` (02 I3). `users.tenant_id` confers nothing on authority, and a missing actor fails closed. The 16 platform-global admin routes keep their call sites, so the 28-entry census (`src/__tests__/admin-route-census.test.ts`) is unchanged. Sign-in now creates the personal organisation and its `owner` membership and joins a verified, active vendor's organisation, so the personal-org and vendor-join invariants (rules 4 and 5) hold for accounts created after migration 0086 as well as for the backfill.

The nine `super_admin`-floor platform API sites and the `/admin-atlas-7` page gate were still on the plain role check at this point; EBATT-657 (note below) moves them to `requirePlatformRole`. The two `isAdmin` paths — `isAdmin()` in `src/lib/api/authorization.ts` and the local bypass in `src/app/api/v1/design-package/data/route.ts` — still read `users.role` alone and are owned by BF11D_2 / EBATT-658, which keeps ebatt-ai/ebatt#1787 open. Until that lands, `scripts/set-user-role.ts`'s note that role alone no longer grants platform rights is accurate for the `requirePlatformRole` routes only.

## Implementation note (operator-only platform surfaces, EBATT-657)

EBATT-657 (PRs #1794, #1795, #1796; three sprints; deployed 2026-11-07, worker `a0c6b9b1-f3a8-4de8-a120-b488e80d32e9`, tag `35a5ccf365b9`) completes rule 3 on the remaining platform surfaces. Ten guard call sites change from `requireRole(…, "super_admin")` to `requirePlatformRole`: the eight `src/app/api/v1/admin/` route files (`atlas/review`, `atlas/review/[manufacturerId]`, its `decision`, `atlas/manufacturers/[manufacturerId]/tier`, `atlas/products/[productId]/curation`, `.../discharge-rates`, `migrate-legacy-uploads`, `users/[id]/role`) and the shared `authorizeSuperAdmin` in `src/lib/atlas/promote-product-auth.ts` (nine API sites in all; that preamble is the only guard on `POST /api/v1/admin/atlas/promote-product`). `src/app/admin-atlas-7/page.tsx` builds a named `platformContext` from the session user and `loadActorContext(db, user.id, tenant.id)` and calls `requirePlatformRole` before rendering, so a `super_admin` outside `org_ebatt` gets `notFound()` (404) rather than the review shell. `src/__tests__/admin-route-census.test.ts` pins the population at 37 entry files (25 `operator_only`, 12 `tenant_scoped`) and adds `SUPER_ADMIN_FLOOR` plus an empty `SUPER_ADMIN_TENANT_SCOPED` allow-list, so a new `src/app` file that keeps a plain `requireRole(…, "super_admin")` check fails the census. The two runtime-acceptance seeds (`seed-ebatt-490-atlas-discharge-e2e.ts`, `seed-admin-role-update-e2e.ts`) insert the `org_ebatt` membership migration 0086's backfill would have given their forged `super_admin` and delete it in cleanup, because the seeds run with foreign keys off and the cascade does not fire. No migration, no schema change, no new route, no new dependency.

## Implementation note (design-package payment bypass, EBATT-658)

EBATT-658 (PR [#1799](https://github.com/ebatt-ai/ebatt/pull/1799), merge `af2d29f12`, one sprint; deployed 2026-11-07, worker `88e106b9-ec1d-48bb-b257-59d4b4eb56bf`, tag `af2d29f12eca`) closes the last `isAdmin` gap named in the EBATT-656 note above. `src/app/api/v1/design-package/data/route.ts` no longer derives its payment bypass from `users.role`: the local `isAdmin(role)` is deleted and the bypass is `requirePlatformRole(auth.context, 'admin').authorized` (three references, `:83`/`:86`/`:135`). The route reads only `.authorized` and has **no 403 branch by design** (D3): a non-operator `admin` or `super_admin` is charged — 402 `payment_required` with `creditCost: 3` — rather than refused, and an `org_ebatt` admin keeps the bypass (200, `packageId: null`). The callerless `isAdmin(context)` export is deleted from `src/lib/api/authorization.ts` (D4), so that module decides platform rights only through `requireRole` + the operator-org fact. `src/__tests__/admin-route-census.test.ts` classifies the route `operator_only` and re-pins the population at 38 entry files (26 `operator_only`, 12 `tenant_scoped`, was 37/25/12). The behaviour is **preview-verified, not live-verified**: §8.A RA-11D2a–e 5/5 PASS on a routes-stripped `workerd` preview with a migrated local D1, and the deployer had no authenticated session for a production check (unauthenticated `GET` on production returns 401; smoke `/` and `/api/auth/check` 200). CI was repo-wide `startup_failure`, so no CI check backed the merge. No migration, no schema change, no new route, no new dependency.

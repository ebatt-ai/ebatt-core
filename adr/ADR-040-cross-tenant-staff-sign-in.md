# ADR-040: Admins and the Branded Site's Staff May Hold a Session There; Every Session Read Is Scoped to the Site's Tenant

| Field | Value |
|---|---|
| **Status** | **Superseded in part** — rules 1–2 and the role/domain admission table are superseded by ADR-044 rule 6 as implemented in EBATT-651 (2026-11-07); rules 3–6 remain accurate as history. Original: **Accepted** (as built, EBATT-618, 2026-10-06) |
| **Date** | 2026-10-06 |
| **Domain** | Architecture / Authentication / Multi-tenancy |
| **Decision-makers** | Owner (option C, 2026-10-06); implemented through the iwo-dbos pipeline in 2 sprints (PRs #1523, #1527). The Sprint 2 operator amendments (2026-10-05 21:45Z) are binding inputs to this record |
| **Companion documents** | `docs/agent-comms/EBATT-618/SPEC.md`, `docs/plans/EBATT-618-implementation-plan.md` |

## Context

Sessions belong to the account's home tenant (`user_sessions.tenant_id`). The `ebatt` cookie domain is `ebatt.ai`, so the browser also sends it to the branded site's host. Data APIs authenticate through `authenticateRequest` → `getCurrentUser(request, env, tenant.id)`, which filters on the site's tenant and returned 401 for every eBatt user on the branded site. `/api/auth/check` called `getCurrentUser` with no tenant and reported those users as signed in. `users.email` is globally UNIQUE, so an eBatt user could not register on the branded site with the same email. Owner decision (option C): any admin or super-admin, and any member of the branded site's staff, may hold a session there; other eBatt users stay out.

## Decision

1. **One pure rule.** `canSignInToTenant(account, siteTenantId)` in `src/lib/auth/tenant-access.ts` is the only place the rule lives. `initiateLogin` and `completeLogin` call it; nothing else decides. **Superseded by ADR-044 rule 6 (EBATT-651, 2026-11-07):** `tenant-access.ts` and its test are deleted; the rule now lives in `canHoldSessionOnSite` / `admitOnSite` (`src/lib/auth/site-admission.ts`), is re-checked on every site-scoped `getSession`, and `initiateLogin` / `completeLogin` call it instead.
2. **Rule table.** Home tenant always passes. Any other site passes only if it has an entry in `TENANT_STAFF_ACCESS` (today only the branded site's tenant), the account is `email_verified` and `account_status = 'active'`, and either the role is in `CROSS_TENANT_ROLES` (`admin`, `super_admin`) or the email domain exactly equals a listed staff domain (the staff email domain; no subdomain or suffix match, ASCII only, exactly one `@`). **Superseded by ADR-044 rule 6 (EBATT-651, 2026-11-07):** home tenant still always passes; any other site now needs a verified, active account that is operator staff (a member of `org_ebatt`) or a member of the site's owner organisation (`tenants.owner_org_id`). `TENANT_STAFF_ACCESS`, `CROSS_TENANT_ROLES` and the email-domain rule are gone; `users.role` confers nothing. Option C is retained: other eBatt users still stay out, and only the admission mechanism changed from role/domain to membership.
3. **An `admin`/`super_admin` from any home tenant, including `ethospower`, is admitted to the branded site**, as the owner specified. Promoting a user to admin therefore grants branded-site access. **Retired by ADR-044 rule 6 (EBATT-651, 2026-11-07), owner decision OD-20:** a non-`ebatt`-home admin is no longer admitted to the branded site, and `scripts/set-user-role.ts` promotion no longer grants branded-site access; only membership of the site's owner organisation or `org_ebatt` does. An ebatt-home admin is admitted through the backfilled `org_ebatt` membership.
4. **Refuse early, re-check at completion.** `initiateLogin` refuses before minting a token or sending email. `completeLogin` re-runs the rule against the host's tenant and falls back to the home tenant otherwise, so a token replayed on another host gains nothing. A new session is minted with `tenant_id = site tenant` when admitted.
5. **Session reads agree with the site.** `getCurrentUser` with a tenant tries up to `MAX_SESSION_COOKIES = 3` distinct cookie values (`extractSessionIds`, header order) through the tenant-filtered `getSession` and returns the first hit, so duplicate `session_id` cookies from `ebatt.ai` and the branded site's host resolve correctly in either order. Without a tenant it keeps the old last-cookie-wins path. `/api/auth/check` now resolves the tenant and passes `tenant.id`.
6. **Logout is site-scoped (R2-1).** Logout destroys only the first presented cookie the site tenant accepts. It falls back to the last-wins cookie only when the site lookup could not run (no tenant resolved, or `getSession` threw), not whenever no cookie matches, because the literal fallback would end the user's ebatt.ai session on a branded-site logout.

We will not add an admin-grant table, a second session store, or change `auth-middleware.ts`, `tenant.ts` or the schema. Listing another tenant in `TENANT_STAFF_ACCESS` requires only a data change in `tenant-access.ts`.

## Consequences

- **Positive:** eBatt admins and the branded site's staff can sign in and create projects on the branded site (stored with `tenant_id` = the branded site's tenant); other eBatt users are refused at sign-in with a message naming their home site and are shown as signed out, never "signed in but 401". `authenticateRequest` gained multi-cookie resolution without being edited. ebatt.ai and ethospower.ai behave as before.
- **Negative (accepted residual risks):**
  - A cross-tenant session on the branded site is not re-checked after a role downgrade or account change. It lives until `SESSION_CONFIG.DURATION_DAYS` expiry (up to 30 days). Manual revocation is `UPDATE user_sessions SET is_active = 0 WHERE ...`.
  - A leaver with a mailbox on the staff email domain keeps access until that mailbox is closed. The email-domain test is only sound because sign-in is magic-link only, so each session proves live control of the mailbox.
  - R2-1: if `resolveTenant` or D1 throws during logout, the fallback destroys the last-wins cookie, which may be the user's own other-tenant session. Availability nuisance, not an exploit.
  - Each request now runs up to 3 tenant-filtered session SELECTs (plus one `last_accessed` UPDATE on a hit) instead of 1.
- **Neutral / open:**
  - RA-618 does not exercise the branded site's `Origin` allow-list branch of `authenticateRequest`: the Workers preview mangles `Origin`, so the probe omits it (precedent: `scripts/lib/ebatt-547-probe.ts`).
  - Authenticated sign-in on production was verified only on a local Workers preview (RA-618a-e, 5/5 PASS), not against production.
  - Pre-existing and out of scope (planner R2-5): `verification_expires > datetime('now')` compares an ISO `T` string against SQLite's space format, so a login token outlives its 1-hour expiry until the end of its UTC day. Recommend a separate EBATT-BUGFIX.
  - **Superseded by ADR-044 rule 6 (EBATT-651, 2026-11-07):** the first negative bullet no longer applies to site-scoped lookups — `getSession` re-checks admission on every request and refuses a session whose admitting membership was removed (it would work again only if the membership returned before expiry). The staff email-domain bullet is gone with the domain rule; staff are admitted by membership of the site's owner organisation instead.

## Alternatives Considered

- **Let any eBatt user into the branded site (shared accounts across tenants).** Rejected by the owner: option C keeps other eBatt users locked out.
- **Per-tenant duplicate accounts.** Rejected: `users.email` is globally UNIQUE and changing that is a migration with wider impact.
- **Literal logout fallback (`extractSessionId` whenever no cookie matches).** Rejected: ends the ebatt.ai session on a branded-site logout, contrary to amendment 3b.

## References

- Spec: `docs/agent-comms/EBATT-618/SPEC.md`
- Plan: `docs/plans/EBATT-618-implementation-plan.md`
- Superseding decision: `adr/ADR-044-organisations-memberships-sites.md` rule 6 and `adr/ADR-045-capabilities-and-tool-gating.md`; as-built `docs/architecture-status/EBATT-651.md`
- Code: `src/lib/auth/site-admission.ts`, `src/lib/orgs/queries.ts`, `src/lib/auth/user.ts`, `src/lib/auth/session.ts`, `src/app/api/auth/check/route.ts`, `src/app/api/auth/logout/route.ts` (pre-EBATT-651 paths `src/lib/auth/tenant-access.ts` and its test are deleted)
- Tests / probe: `src/__tests__/auth/{tenant-access,staff-cross-tenant-login,site-session-resolution}.test.ts`, `scripts/verify-ebatt-618-staff-signin.ts`, `.github/ra-legs/1770-ebatt-618-staff-signin.sh`
- Related ADRs: ADR-006 (error envelope)

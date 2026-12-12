# ADR-060 — Tenant Hostnames: One Primary and Any Number of Aliases

> **TL;DR** Every host a tenant answers on is a row in `tenant_domains`, with `tenants.domain` kept
> as the denormalised primary and exactly one primary per tenant. A URL that answers the requester
> uses the served host, while canonical and outliving URLs use the primary; each host gets its own
> host-only session cookie and no host redirects to another.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-11-10; operator rulings R5–R6) |
| **Date** | 2026-11-10 |
| **Domain** | Architecture / Multi-tenancy / Hostnames |
| **Decision-makers** | Owner (OD-17/OA-1, 2026-11-10); EBATT-682 operator amendment A15 |
| **Companion documents** | [ADR-026](ADR-026-white-label-tenant-branding.md), [`migrations/0095_tenant-domains.sql`](../migrations/0095_tenant-domains.sql), [`src/lib/api/tenant-hosts.ts`](../src/lib/api/tenant-hosts.ts), [EBATT-682 spec](../docs/agent-comms/EBATT-682/SPEC.md) |

## Context

ADR-026 bound a white-label tenant to exactly one hostname, `tenants.domain`, and planned the
first branded site's move from the branded site's host to the customer host as a one-row
`UPDATE` plus a 301 redirect from the old host. The owner then asked for a short demo host,
the short alias host, which answers as the first branded site alongside its primary host, and for the later switch to
keep the old host answering rather than redirecting. A single `domain` column cannot express a
tenant that answers on more than one host, and `resolveTenant` (Host header → tenant, KV-cached)
reads only that column.

Three surfaces depend on the host: tenant resolution, the session cookie's `Domain` attribute, and
the URLs the server writes into responses and emails (the 401/403 messages of `authenticateRequest`,
the verification and magic-link emails, invitation emails, and the canonical / `og:url` links).

## Decision

1. **One primary and any number of aliases per tenant, in `tenant_domains`.** Columns: `host`
   (primary key), `tenant_id` (foreign key to `tenants.id`), `is_primary`, `created_at`. The partial
   unique index `idx_tenant_domains_one_primary` allows at most one primary per tenant; the backfill
   and the switch scripts keep it exactly one.
2. **`tenants.domain` remains the denormalised primary and keeps resolving.** Every existing reader
   of it is unchanged. "The `is_primary` host equals `tenants.domain`" is an invariant the backfill
   and the Sprint 6 scripts preserve (RA-682a asserts it).
3. **The URL rule.** A URL that answers the requester on the host they are using takes the
   **served host** (`tenantSiteHost`): the `auth-middleware` 401/403 messages and `getSiteUrl`'s
   verification and magic-link URLs. A URL that outlives the request, goes to a third party, or
   names the site canonically takes the **primary** (`tenant.domain`): `invitation-email.ts`, and
   the canonical and `og:url` links in `brand.ts`. An unregistered Host is never echoed, because
   `servedHost` is set only on a validated `tenants.domain` / `tenant_domains` match.
4. **Host-only session cookies, per host.** `sessionCookieDomain` returns `null` (no `Domain=`) when
   the session's tenant is the tenant the Host resolved to and is branded. Consequence: a user signs
   in once on each host of a branded tenant; a session on one host is not a session on another.
   This is accepted, not a defect. The home tenant keeps `Domain=<cookie_domain>`.
5. **No redirects between a tenant's hosts.** Every registered host answers as the same tenant.
   ADR-026's 301 design is not built.
6. **The CHECK constraints are format invariants, not a vocabulary list.**
   `host = lower(host) AND host <> ''` and `is_primary IN (0, 1)` express facts that resolution
   depends on (Host lookups are lower-case; a flag is a flag). The house no-CHECK rule (ADR-026,
   as built) targets enumerated values whose vocabulary lives in code, not formats.
7. **Resolution fails safe.** If the `tenant_domains` statement throws, one structured
   `tenant_domains_lookup_failed` log is emitted and the pre-0095 `tenants.domain` lookup answers
   (A15-x). A missing table must never take a site down.
8. **The primary switch is an operator step, not a migration.** Sprint 6 of EBATT-682 supplies
   the three operator SQL scripts under `scripts/ops/` (`alias`, `promote`, `demote`) and
   the primary-switch runbook under `docs/runbooks/`. Promote demotes the old primary before
   promoting the new one, because of the partial unique index, and updates `tenants.domain` with
   it. Every statement is guarded, so running them without the alias row is a no-op.

## Alternatives considered

- **Keep ADR-026's single `domain` plus a 301 redirect** — pros: no new table; cons: cannot serve
  the short alias host and the branded site's host side by side, and a redirect breaks the old host's open
  sessions (cookies are host-only). Rejected.
- **An `alias_domains` JSON column on `tenants`** — pros: one row read; cons: no uniqueness of a host
  across tenants, no index for Host lookup, and the primary invariant could not be enforced in the
  schema. Rejected.
- **A second `tenants` row per host** — splits users, sessions, credits and the catalogue scope
  across two tenant ids. Rejected (as in ADR-026).
- **A shared parent-domain cookie across a tenant's hosts** — impossible across registrable domains
  (`ebatt.ai` vs the customer's domain), and on `ebatt.ai` it would leak the session to every sibling
  tenant. Rejected.

## Consequences

- **This reverses ADR-026's "There is no `alias_domains` column … the switch is a one-row UPDATE
  migration plus a 301 redirect rule".** Aliases are now a table, and no redirect rule ships.
  ADR-026's Decision carries a dated amendment pointing here.
- CORS for session authentication accepts an `Origin` from any host of the Host-resolved tenant
  (`tenantAllowedOrigins`: its `cors_origin`, every host over https, and `www.` of the primary) and
  nothing outside it; the `http://localhost:` development escape is unchanged.
- Users who move between a tenant's hosts sign in again on each host (decision 4).
- New code that writes a URL into a response or email must choose served host or primary by the rule
  in decision 3.
- Adding a host is a data change (one `tenant_domains` row) plus the Worker route, DNS and TLS for
  that host; the pipeline does not touch DNS. The customer host is not in DNS (NXDOMAIN) as of
  2026-11-10.
- The KV tenant cache (`AI_CACHE`) can hold pre-0095 JSON without `hosts`; `tenantHosts` treats that
  as `[domain]`, and the affected keys are purged at deploy.

## As built (EBATT-682)

- `migrations/0095_tenant-domains.sql` creates `tenant_domains` with the two CHECKs, the partial
  unique primary index and a `tenant_id` index; it backfills one primary row per tenant from
  `lower(tenants.domain)` and adds the short alias host as an alias of the branded site's tenant.
- `src/lib/api/tenant-hosts.ts` holds the host-aware SQL with the legacy fallback
  (`tenant_domains_lookup_failed`), `tenantHosts`, `tenantAllowedOrigins` and `tenantSiteHost`;
  `src/lib/api/tenant.ts` resolves a Host against primaries and aliases and sets `servedHost` only on
  a match.
- `sessionCookieDomain` in `src/lib/auth/session.ts` issues host-only cookies for a branded tenant on
  its own hosts; logout clears both the host-only and the `Domain=<host>` forms.
- Sprint 5: `authenticateRequest` admits `tenantAllowedOrigins(tenant)` and names
  `tenantSiteHost(tenant)` in its 401 and 403 messages; `getSiteUrl` in `src/lib/auth/user.ts` builds
  verification and magic-link URLs on the served host.
- Runtime Acceptance: `scripts/verify-mt-p1b-hostname.ts` (leg `2470`), legs RA-682a–h.
- The first branded site still answers on its original primary host; the switch to the customer host has not
  happened.

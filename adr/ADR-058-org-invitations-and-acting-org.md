# ADR-058: Organisation Invitations, the Per-Session Acting Organisation and In-SQL Admin Guards

> **TL;DR** Organisation membership becomes self-service: an owner or admin of a `business` org
> invites by email (`org_invitations`, migration `0089`), the invitation is accepted only by a
> verified sign-in of that address, and the acting organisation is a per-session choice
> (`user_sessions.acting_org_id`) re-validated against memberships on every request. Every admin
> write carries its actor and last-owner guards inside the same D1 statement; `vendor_join`
> memberships stay operator-managed. The UI ships read-only lists plus the invite form and the
> switcher; per-row management is the named follow-on `MT_P1B_S1B`.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-11-09 |
| **Domain** | Architecture / Multi-tenancy / Organisation administration |
| **Decision-makers** | EBATT-669 spec (v2.0-schema-first), plan rev 1 with operator amendments A1–A8; owner merges the PR |
| **Companion documents** | [ADR-044](ADR-044-organisations-memberships-sites.md), [ADR-040](ADR-040-cross-tenant-staff-sign-in.md), [02 I2](../docs/multi-tenancy/02-DOMAIN-MODEL.md), [03 §2](../docs/multi-tenancy/03-TARGET-ARCHITECTURE.md), [OD-19/OD-20](../docs/multi-tenancy/06-OWNER-DECISIONS.md), [EBATT-669 spec](../docs/agent-comms/EBATT-669/SPEC.md), `migrations/0089_org-invitations.sql`, `src/lib/orgs/invitations.ts`, `src/lib/orgs/members.ts`, `src/lib/orgs/actor-context.ts`, `src/lib/auth/site-admission.ts` |

## Context

ADR-044 made a request act as exactly one organisation, resolved by a rule: the site's owner org if
the caller is a member of it, else the caller's personal org (`src/lib/orgs/actor-context.ts`). It
also left every membership change operator-run through `scripts/org-membership.ts`, and it deferred
the storage question for "which org did the user choose". Two consequences followed:

- A vendor-org member on `ebatt.ai` could never act as the vendor organisation, so the matched-vendor
  seller path (EBATT-664) was unreachable even for a legitimate member.
- Onboarding a staff member of the first branded site required printing SQL; there was no in-app invite, no pending
  invitation record, and no place to express "this address may join this org".

Three constraints shaped the implementation:

- **One actor read per request.** `FACTS_SQL` already returns memberships, the site owner org and
  capability grants in one statement. The stored acting org had to ride along in that read, not add
  a second round trip on every authenticated request.
- **Tenant-scoped sessions and admission.** `admitOnSite` refuses an account homed on another site,
  and `completeLogin` checks admission *before* the sign-in hooks. An invitee from `ebatt.ai`
  invited into the site's owner organisation would otherwise be told to sign in on eBatt.ai.
- **Write safety under concurrency.** A pre-read check ("is the actor still an owner?") is not an
  authorisation boundary: a demotion between authentication and the write passes it. The
  last-owner check has the same problem — two concurrent removals could each see two owners.

## Decision

1. **One additive migration.** `migrations/0089_org-invitations.sql` adds `org_invitations`
   (`id`, `org_id` → `organisations(id)` ON DELETE CASCADE, lower-cased `email`, `role`,
   `project_access`, `status` `pending|accepted|revoked`, `invited_by`/`accepted_by` → `users(id)`
   ON DELETE SET NULL, `expires_at`, timestamps), one partial unique index
   `(org_id, email) WHERE status = 'pending'`, one lookup index `(email, status)`, and a nullable
   `user_sessions.acting_org_id` with no foreign key. No `DROP`, no table rebuild, no SQL `CHECK`:
   exactly one pending invitation per org and address, and every vocabulary stays in
   `src/lib/orgs/types.ts` (house rule since `0081`).
2. **The acting org is the session's stored choice, re-validated per request.**
   `resolveActorContext` resolves in order: the stored `acting_org_id` **when it is still one of the
   caller's active memberships**, then the site's owner org, then the personal org. A stale, foreign
   or removed org id selects nothing and the old rule applies unchanged. The column is read as a
   scalar subquery inside `FACTS_SQL`, keyed by session id *and* user id, so the per-request D1 read
   count is unchanged; API-key requests have no session and always get the default rule.
3. **The switcher is two routes, and the write is guarded.** `GET /api/v1/orgs` lists the caller's
   memberships with `acting: true` on exactly one; `PUT /api/v1/orgs/current` stores
   `{ orgId: string | null }` for the session (`null` clears it). The `UPDATE` carries
   `id = ?1 AND user_id = ?2 AND (?3 IS NULL OR EXISTS (…active membership…))`, so a client cannot
   store an org it is not a member of. API keys answer 400 (their choice would be a lie); a
   non-membership answers 403; the response is the re-read ActorContext, never one built from the
   request.
4. **Acceptance happens at sign-in, not by clicking a link.** `acceptInvitationsByEmail` runs as
   the third sign-in hook from `completeLogin` (verified email, `src/lib/auth/user.ts`) and
   `verifyEmail`. One `db.batch` inserts the memberships with `INSERT OR IGNORE` (`source =
   'invitation'`), marks the accepted invitations, then reads whichever pending, unexpired invitation
   of an active org survived — those are the ones amendment A3 refused because the inviter is no
   longer an owner (or an admin granting owner). Refusals stay `pending` and log
   `org_invitation_not_accepted` with invitation ids only, never the address. Acceptance never fails
   sign-in (EBATT-656 rule).
5. **Invitee admission widens one branch only.** `canHoldSessionOnSite` is unchanged. `admitOnSite`
   reads the invitation only on the path that would otherwise refuse: a verified, active account
   with a pending, unexpired invitation to the site's owner org is admitted. Home-site accounts and
   already-admitted members skip the extra indexed read.
6. **Every admin write is guarded in its own statement.** `createInvitation`, `changeMember`,
   `removeMember` and `revokeInvitation` each carry `EXISTS (… actor is owner|admin of the org …)`
   in the `WHERE`; writes to a member row also require an owner actor when the target is an owner,
   and `actorIsOwner` is computed in SQL, not taken from the request-start ActorContext (A2). A
   zero-change result is classified from one re-read as `not_found`, `forbidden`, `vendor_join` or
   `last_owner`. `admin-guard.ts` keeps the same rules as a fast pre-check for the route's message,
   never as the enforcement.
7. **The last owner survives a partial change (A1).** `changeMember` uses
   `(role <> 'owner' OR COALESCE(?4, role) = 'owner' OR other-owner-exists)`; `removeMember` has its
   own predicate. An access-only `PATCH` by the sole owner therefore updates the row instead of
   matching nothing and returning a false 409.
8. **A `vendor_join` membership cannot be removed here.** `joinVendorOrgByEmail` recreates it at the
   next sign-in, so reporting "removed" would be false (Claim ↔ Effect). The `DELETE` carries
   `AND source <> 'vendor_join'` and answers 409 with the reason; role and project access remain
   editable. Removing a member also revokes that address's pending invitations in the same batch, so
   a forgotten invitation cannot re-add them.
9. **The UI is deliberately partial (A6).** `/org` renders read-only members and pending-invitation
   tables plus the invite form, and the account menu gains an "Organisation" link only when
   `GET /api/v1/orgs` lists a `business` org (A8), with `OrgSwitcher` mounted below it. Per-row role
   and access changes, member removal and invitation revocation are the named follow-on
   `MT_P1B_S1B`: the APIs for them shipped here and are covered by RA-669n–r, but their UI was
   deferred rather than golfed into the final sprint.
10. **Stated limits, not silent ones (A7).** A removed member's 401 holds only for tenant-filtered
    session lookups; routes that call `getSession` without a tenant id still honour the session until
    `MT_P1B_S4`. A pending invitation can admit its holder through `getSession` for up to 14 days even
    if acceptance failed; they act only as their personal org.

## Consequences

**Positive**

- Membership administration moves in-app for `business` orgs; `scripts/org-membership.ts` remains
  the only path for `org_ebatt` and for the first owner of the branded site (OD-20 bootstrap).
- The acting org is a stored per-session fact with one re-validation rule, so no route trusts the
  client's choice and the per-request read count does not grow.
- Authorisation and the last-owner invariant are predicates of the write, so concurrent demotions
  and removals cannot both pass; each refusal has a distinguishable outcome.
- Invitee admission is expressed in stored state (pending, unexpired invitation to the site owner
  org) instead of an email domain or a role constant.

**Negative**

- The switcher and invitation UI is split across the spec and `MT_P1B_S1B`; until that lands, an
  owner can invite and switch orgs but cannot change a role, remove a member or revoke an invitation
  from the page.
- `org_invitations` and `user_sessions.acting_org_id` add schema surface that must be carried through
  any future `users` or `user_sessions` rebuild; the migration carries the `0086` warning about
  `ON DELETE SET NULL`.
- `GET /api/v1/orgs` makes a second D1 read on that route (it loads facts again to list
  memberships); every other route's count is unchanged.
- An invitation is only as trustworthy as the inviter's continued entitlement: an invitation from a
  demoted owner silently stops being acceptable, which is correct but not visible in the list.

**Deferred**

- `MT_P1B_S1B`: per-row role/access selects, Remove and Revoke in `/org`.
- `MT_P1B_S2` reads `memberships.project_access` that this spec lets owners edit.
- `MT_P1B_S4` owns the non-tenant session lookup and the `getSession` admission residuals.
- Real invitation email delivery is not proven by the pipeline: the RA preview and CI carry a dummy
  `RESEND_API_KEY` (EBATT-285), so `emailSent === false` and the response says so.

## Alternatives Considered

- **Store the acting org in a cookie.** Rejected: a client-controlled value cannot be trusted for
  data ownership, and it would still need a server-side re-validation on every request, which is
  exactly what the stored row plus membership check does.
- **Add a membership flag (`memberships.is_acting`) instead of a session column.** Rejected: the
  choice is per browser session, not per user or org; two sessions on different hosts must be able
  to act as different orgs, as the probe requires.
- **A foreign key on `user_sessions.acting_org_id` with ON DELETE SET NULL.** Rejected: the column
  is re-validated per request, so a stale id is already harmless, and a FK constraint on a
  `users`-adjacent table adds rebuild risk for no behaviour.
- **Accept the invitation by clicking a tokenised link.** Rejected: the acceptance rule must prove
  control of the email; sign-in already does that, and a link adds a second token lifecycle for no
  extra assurance.
- **Pre-read the actor and last-owner count, then write.** Rejected: it is a TOCTOU gap. Amendment
  A2 put the guards in the write; the pre-check remains only for the response message.
- **Pin RA-669t to a literal `307`.** Rejected: opennext may answer the `/org` redirect as a 3xx or
  as a 200 with a `__next-page-redirect` meta tag; the leg accepts either (expert-reply-page-gate
  precedent), so it tests the redirect destination rather than a framework detail.

## References

- [EBATT-669 spec](../docs/agent-comms/EBATT-669/SPEC.md) §2.2–§2.4, §4, §5 Sprint 6, §8.A, §9 and
  operator amendments A1–A8
- [EBATT-669 plan](../docs/plans/EBATT-669-implementation-plan.md)
- `migrations/0089_org-invitations.sql`; `src/lib/orgs/{invitations,members,admin-guard,actor-context,queries}.ts`;
  `src/lib/auth/site-admission.ts`; `src/app/api/v1/orgs/**`; `src/app/org/page.tsx`
- `scripts/verify-mt-p1b-org-admin.ts`, `.github/ra-legs/2360-mt-p1b-org-admin.sh` (RA-669a–x)
- [ADR-044](ADR-044-organisations-memberships-sites.md) (organisations, memberships, sites; the
  acting-org rule this ADR extends), [ADR-040](ADR-040-cross-tenant-staff-sign-in.md) (site
  admission), [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md) (one shared D1 with `org_id`)
- PRs #1847, #1850, #1851, #1857, #1862, #1867; deploy `ca6cf77c3`, worker version
  `9ecf8bfb-594f-4ab3-9b67-214b5a3babb8` (2026-11-09)

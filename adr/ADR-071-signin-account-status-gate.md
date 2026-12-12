# ADR-071: Refuse a non-active account in the sign-in lookups, not in the tombstone's delete order

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-04 |
| **Domain** | Security / Authentication / D1 |
| **Decision-makers** | EBATT-890 spec v2.0-schema-first (programme `account-deletion-2026-12`, item AD_S4), implementation plan, reviewer and security stages |
| **Companion documents** | [`migrations/0038a_users-role-expert-rebuild.sql`](../migrations/0038a_users-role-expert-rebuild.sql), [`SPEC.md`](../docs/agent-comms/EBATT-890/SPEC.md), [`plan`](../docs/plans/EBATT-890-implementation-plan.md), [ADR-070](ADR-070-vendor-statements-zero-fee-and-notice-flow.md) |

## Context

The account-deletion programme (AD_S1–AD_S6) tombstones a `users` row by nulling its personal
columns and setting `users.account_status = 'deleted'`, then deletes that user's `user_sessions`
and `api_keys` and nulls its `verification_token` (AD_S2). The three sign-in lookups accepted any
session, API key or magic-link token whose row was live and unexpired, so a partial tombstone, a
retry, or a dump restored before the delete could leave a valid credential pointing at a
non-active account. Plan §13 O-1 asked for the refusal to rest on the account status itself rather
than on the order of the tombstone's deletes.

`users.account_status` is already a three-value lifecycle — `TEXT DEFAULT 'active'` with
`CHECK (account_status IN ('active', 'suspended', 'deleted'))` in
`migrations/0038a_users-role-expert-rebuild.sql` — and `initiateLogin` and `getUserById` already
filter it. The remaining three lookups were `getSession` (both SELECT variants),
`completeLogin`'s token lookup and `getApiKeyByHash`'s join. Site admission does not close the hole
on an account's home site: it returns before reading the status for a home-tenant row.

## Decision

1. **Each of the three lookups carries `account_status = 'active'` in its SQL.** Both `getSession`
   SELECTs (`src/lib/auth/session.ts`), `completeLogin`'s token lookup (`src/lib/auth/user.ts`) and
   `getApiKeyByHash`'s join (`src/lib/api-keys/queries.ts`) gain one predicate. The change is four
   production lines; no route, middleware, response shape, type, schema or migration changes.
2. **A refused lookup has no side effect.** `getSession` returns `null` before the `last_accessed`
   UPDATE, and `completeLogin` returns `Invalid or expired login link. Please request a new login
   email.` before the token-clearing UPDATE, `getUserById`, the sign-in org hooks and
   `createSession`. A refused API key maps to the existing 401 `authentication_error`, so the route
   never parses the body or runs the engine.
3. **The status predicate is the guard; the tombstone's deletes are defence in depth.** Neither
   AD_S4 nor AD_S2 depends on the other having run, and the guarantee does not depend on delete
   order.
4. **`suspended` means no credentials on any site, including the home site.** A suspended account
   keeps its data but loses live sessions, API keys and magic links until the operator lifts the
   suspension. This is the intended meaning of "non-active"; the spec's census found no caller that
   relied on the old behaviour, and every production account was `active` at landing.
5. **Out of scope, deliberately.** `verifyEmail` is unchanged because it cannot mint a session for a
   non-active account (it refuses an already-verified row and re-reads through the already-filtered
   `getUserById`). The vendor portal (`manufacturer-auth`) already filters both its session lookup
   and its magic-link queries; `manufacturer_users` and its `pending` status are AD_S6.

## Consequences

**Positive**

- A `deleted` or `suspended` account is refused on all three sign-in paths even if its session, key
  or token row survives the tombstone.
- The refusal is one equality on an existing primary-key join: no extra query, round trip, binding,
  secret, environment variable or migration.
- The three functions keep their names, signatures and result types; all existing callers are
  unchanged.

**Negative**

- A suspended account loses its home-site session immediately, and the existing logout route
  (`src/app/api/auth/logout/route.ts:28`) gates deactivation on `getSession`; a logout during
  suspension therefore leaves the session row active, which revives if the suspension is lifted.
  This is a recorded reviewer LOW finding, non-blocking, and is not fixed by this spec.
- The spec's Runtime Acceptance could not be exercised from the live worker because the guard needs
  seeded users and a session (`featureExercisedLive=false`); the evidence is the seven-leg probe on
  a real Workers preview and the CI run, not a production sign-in attempt.
- `src/lib/auth/session.ts` and `src/lib/auth/user.ts` remain over the 300-line house cap. This
  change adds two and one lines respectively and nothing else.

**Deferred**

- Fixing the suspended-logout revival is a follow-up, as is a probe assertion that RA-890a names the
  seeded user's id rather than only `authenticated`/`accountStatus`.
- Any change to `verifyEmail` or the vendor portal belongs to a later item, not AD_S4.

## Alternatives Considered

- **Rely on AD_S2 deleting sessions, keys and tokens.** Rejected: a partial delete, a retry or a
  restored dump can leave a credential pointing at the tombstone, and plan §13 O-1 requires the
  status itself to refuse.
- **Check the status in middleware or the site-admission helper.** Rejected: the home-site path
  returns before reading the status, and a check after the row is fetched still leaves the
  `last_accessed` write and the magic-link token path reachable. The SQL predicate refuses before
  any side effect.
- **Add the predicate in a new query layer or wrapper.** Rejected: it would add a second read or an
  abstraction for four lines, and the three functions already own their SQL.
- **Treat `suspended` as still able to keep credentials.** Rejected: the spec defines non-active as
  refused, and no current caller depends on a suspended account retaining a session, key or magic
  link.
- **Add a fourth predicate to `verifyEmail`.** Rejected: it cannot mint a session for a non-active
  row today, so the extra predicate would widen the diff without changing an observable sign-in.

## References

- EBATT-890 spec: `docs/agent-comms/EBATT-890/SPEC.md` (§1–§5, §7, §8.A, §9).
- EBATT-890 implementation plan: `docs/plans/EBATT-890-implementation-plan.md`.
- `src/lib/auth/session.ts`, `src/lib/auth/user.ts`, `src/lib/api-keys/queries.ts`,
  `src/__tests__/auth/account-status-signin.test.ts`,
  `scripts/verify-ad-signin-guard.ts`, `.github/ra-legs/4460-ad-signin-guard.sh`.
- Review: `docs/reviews/EBATT-890-review-20261204T220752Z.md`; test report:
  `docs/test-reports/EBATT-890-test-20261204T224741Z.md`.
- PR [#2927](https://github.com/ebatt-ai/ebatt/pull/2927), merge commit `d79b18a6b209`.
- Programme: `account-deletion-2026-12`, plan §13 O-1; AD_S1 (deletion log), AD_S2 (tombstone),
  AD_S3 (R2 pending list), AD_S5 (console panel), AD_S6 (vendor-portal accounts).

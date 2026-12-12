# ADR-072: Preview and log account deletion against read-only counts, refusals and a one-time token

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-05 |
| **Domain** | Product / Account deletion / D1 / Operator API |
| **Decision-makers** | EBATT-889 spec v2.0-schema-first (programme `account-deletion-2026-12`, item AD_S1), plan §1–§16 |
| **Companion documents** | [`migrations/0124_account-deletions.sql`](../migrations/0124_account-deletions.sql), [EBATT-889 spec](../docs/agent-comms/EBATT-889/SPEC.md), [plan](../docs/plans/EBATT-889-implementation-plan.md), [ADR-058](ADR-058-org-invitations-and-acting-org.md) |

## Context

The account-deletion programme needs a durable operator tool, not a manual runbook. Before anything
is deleted the operator must see, per table, how many rows a deletion would remove, scrub or keep;
which refusals block the account; and what has to be checked in systems outside D1. The owner also
required that no email address or personal name leave the tool or sit in its log (D-9), that this
first item perform no external call (D-8), and that it never delete or rewrite a business row. AD_S2
(execute), AD_S3 (R2 sweep), AD_S5 (console) and AD_S6 (vendor portal) all build on the contract this
item defines.

Three constraints shape the decision. First, D1 enforces foreign keys, and a personal organisation is
`org_u_<userId>` with a slug that embeds the user id, so the personal organisation must be kept and
suspended rather than deleted. Second, a refusal that cannot be overridden (staff, already deleted,
last owner of a business organisation, personal organisation already trading) has to exist before
there is an execute path to misuse. Third, a preview that is only a number is not enough: execute
must be able to prove it acts on the same scope the operator saw, without the operator holding the
tenant's data.

## Decision

1. **`migrations/0124_account-deletions.sql` adds two additive `STRICT` tables and no business-table
   change.** `account_deletions` holds one row per preview with opaque ids, status, refusal codes,
   a token hash, a preview digest, counts and timestamps; `account_deletion_r2_pending` is created
   for AD_S3 to write and stays empty here. There is no `CHECK`, `DROP`, `ALTER` or backfill
   (the 0124 house rule), and neither table holds an email or a name.
2. **AD_S1 is read-only apart from one `account_deletions` row.** The preview runs only
   `SELECT COUNT(*)` statements against business tables and one `INSERT` into `account_deletions`.
   The §8.A probe RA-889f compares every user table's row count before and after the preview legs and
   fails on any write.
3. **The refusal set is fixed in code and evaluated before execute exists.** `staff`,
   `already_deleted`, `last_owner` and `personal_org_in_trade` are not overridable;
   `open_paid_order` and `unspent_credits` are overridable and still yield a token and a
   `previewed` row. Staff covers an `admin`/`super_admin` role, membership of `org_ebatt`, or a
   `catalogue_reviews` reviewer, because that table is append-only.
4. **A clean preview issues a one-time token and a recomputable digest.** The token is 32 bytes from
   `crypto.getRandomValues`, base64url, returned once and stored only as its SHA-256; it expires
   30 minutes after creation. `preview_digest` is SHA-256 over `canonicalPreviewPayload` (version 1,
   sorted sealed project ids, and rows sorted by table then outcome). AD_S2 recomputes the digest
   and compares the token hash; neither value is readable back through the log.
5. **Scope is `P = org_u_<userId>`, sealed personal projects `S`, and legacy workflow ids `W`/`L`.**
   `computeScope` returns all four in one batch. `S` is the plan §5.3 sealed-project query: a project
   of the target's personal organisation, or an unowned personal project, with no guest record in any
   of threads, transmittals, RFIs, expert requests, quotes, design-review orders, or a submitted or
   materialised quote request. A project a vendor, expert or transmittal recipient can see is not
   sealed, so it is kept and scrubbed later rather than deleted.
6. **Every table of plan §6 has a count statement in a static registry.** 95 `CountSpec`s over 82
   tables: 37 delete, 53 scrub (including the kept half of each dagger table) and 5 keep. Each
   statement binds only the prefix of `[U,P,S,W,L]` its SQL references, runs in sequential batches of
   `COUNT_CHUNK = 25`, and throws rather than reporting zero when D1 returns no row. Where a count
   needs the account's email it reads `(SELECT lower(email) FROM users WHERE id = ?1)` instead of
   binding it, so the email never becomes an argument or a response field.
7. **Both routes are operator-only and answer the wrong verb with 404.** `POST
   /api/v1/admin/account-deletions/preview` and `GET /api/v1/admin/account-deletions` call
   `authenticateRequest` then `requirePlatformRole(auth.context, "admin")`, which already requires
   `org_ebatt` membership. The preview maps `not_found` to 404, `ambiguous` to 409 and invalid input
   to 400; the log omits `subject_id`, token columns and the digest. The external-systems checklist is
   11 fixed entries, not data.
8. **`r2: null` is a forward contract.** Null means "not enumerated yet", never "nothing to delete".
   AD_S3 fills it with the pending objects; AD_S5 renders it.

## Consequences

Positive: execute can be built against a stored, auditable preview with a scope digest, instead of
trusting a caller to say what it saw; the refusal checks exist before the destructive path does; and
the operator sees the whole surface before any change.

Negative: the preview scans 95 count statements on every call (bounded, chunked, and acceptable for
the ~38-account production scale recorded in the plan, but not a user-facing SLO); the count registry
is a maintenance burden that must grow when plan §6 grows; `account_deletion_r2_pending` is dead
weight until AD_S3 writes it; and the routes remain dark until an operator admin signs in, so a
production worker cannot exercise them without a session.

Deferred: the execute and R2-sweep paths (AD_S2/AD_S3), the operator console and its tabs (AD_S5),
manufacturer-user subjects (AD_S6), any Stripe/Resend/ERPNext/Listmonk/n8n/GitHub/Cal.com call (D-8),
and production verification of the feature beyond the Runtime Acceptance leg.

## Alternatives Considered

- **Compute counts live inside the execute call.** Rejected: execute would have to decide refusals and
  scope at the moment of deletion, leaving no stored preview for the operator to approve and nothing
  for AD_S2 to compare against.
- **Bind the account email into the count SQL.** Rejected: D-9 forbids the email in module arguments,
  responses and logs; the subquery keeps it inside one statement.
- **Store the preview token in clear text.** Rejected: a log reader could replay it; storing only the
  SHA-256 is enough for AD_S2 to verify and gives up nothing.
- **Add `CHECK` constraints for status and refusal codes in migration 0124.** Rejected: the house rule
  for additive migrations (0081) puts these vocabularies in TypeScript, where they can change without
  a table rebuild.
- **Delete a personal organisation that has no trade records.** Rejected: `org_u_<userId>` is
  referenced by foreign keys and its slug embeds the user id, so AD_S2 keeps and suspends it.

## References

- EBATT-889 spec (§1–§9) and plan (§1, §10, §14, §16): `docs/agent-comms/EBATT-889/SPEC.md`,
  `docs/plans/EBATT-889-implementation-plan.md`
- `migrations/0124_account-deletions.sql`; `src/lib/account-deletion/`; the two routes under
  `src/app/api/v1/admin/account-deletions/`
- Runtime Acceptance `scripts/verify-ad-preview.ts` and `.github/ra-legs/4430-ad-preview.sh`
- ADR-058 (organisation membership and the personal organisation), ADR-062 (append-only catalogue
  reviews used by the staff refusal)

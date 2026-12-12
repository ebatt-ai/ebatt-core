# ADR-084: Redact before storing a public issue and derive its visibility, with a bounded operator override

- **Status:** Accepted
- **Date:** 2026-12-08
- **Spec:** EBATT-921 — The public issue store and the redactor (programme `features-page-2026-12`, item F04)

> **Renumbering note.** The spec and the implementation plan name this record
> `adr/ADR-078-public-issue-store-redaction.md`, which was free when they were authored (`ls adr/`
> ended at ADR-077). Before the docs stage another specification merged
> `adr/ADR-078-cycling-duty-raps-sizing.md` (a draft) to `main`, so this record takes the next free
> number, ADR-079. `adr/ADR-079-document-page-text-and-evidence.md` (EBATT-925) then reached `main`
> first, so on landing this record became ADR-084 (080 to 083 were taken). The decision is unchanged.

## Context

OD-54 (2026-12-08) gives ebatt.ai a public issue log that publishes tracked issues and shows every
in-app report the moment it is sent, under three owner guards: an open security fault is held, no
reporter or customer name is ever shown, and a report opened before the source's notice date is
title-only. OD-53 g says customer, tenant, organisation and manufacturer names are operator data,
never literals in code, tests or probes. The programme's F04 item is the storage and library layer
for that log; F05 (GitHub sync), F06 (operator controls), F07 (`/features/issues` read) and F08 (the
feedback route's in-app write) are separate items that call it.

The design choice that needed a record is where the guard-2 promise is enforced. Redacting a stored
title at render time would leave unredacted text in D1, reachable by a later export, query or
debugging path. The log also needs one public state and one hold decision per row, but an operator
must be able to correct a borderline result without the next sync undoing the correction.

## Decision

We will store only redacted text and a derived visibility in three additive `STRICT` D1 tables
(migration `0127`): `public_issue_sources` (one row per GitHub repository, with its ref `prefix`,
`notice_live_at` and `backlog_released` flag), `public_issues` (one row per tracked issue) and
`redaction_terms` (operator-supplied `name` and `abuse` terms). No column records a reporter's
email, user id, page address or issue URL.

We will enforce redaction before storage, not at render: every title and detail passes the pure
redactor first, and the store's write type carries a compile-time `RedactedText` brand so a plain
string is not accepted. The term list is every `redaction_terms` row plus the tenant display names,
organisation names and distinct manufacturer names read from D1 at call time; no name is a literal
in the repository. A hit becomes `[removed]` (the widget prefix is removed instead) and the result
records hit kinds only, never matched text.

We will store one derived `visibility` per issue — `shown`, `held_security`, `held_filter`,
`held_backlog` or `hidden_spam` — and render only `shown`. The classifier derives it from the issue's
labels, open/closed state, state reason and dates. An in-app report opened before its source's
`notice_live_at` keeps `detail_public` NULL permanently.

We will keep an operator override as a separate column and bound it: `show` lifts `held_filter` and
`held_backlog`, but never `held_security` or `hidden_spam`; only a completed close moves a security
issue out of `held_security`, because owner guard 1 takes precedence over the override. The upsert's
`ON CONFLICT ... DO UPDATE` omits `operator_override` and `detail_shown`, so a sync recomputes every
other column and never undoes an operator decision.

We will not add a route, page or component in this item, and we will not let F07 re-derive
visibility: one exported predicate (`isPubliclyVisible`) is the render gate.

## Consequences

Positive: guard 2 is structural (there is no PII column and no write path that skips the redactor);
operator decisions survive sync; names can change without a deploy; the security hold cannot be
lifted by an operator `show`.

Negative and limits: the tables stay empty until the operator seeds sources and terms, and this item
has no user-reachable surface, so a deploy proves the migration and app health, not the feature live.
The `RedactedText` brand is compile-time only — a caller that casts a plain string can still write
one — and the upsert trusts the caller-supplied `ref` and `source`, so a cross-source `ref` collision
would overwrite computed columns while preserving that row's operator decisions. Both are recorded
for F05/F06, which own the production callers. Detail truncation counts UTF-16 code units, so a
surrogate pair can split at character 400; the spec defines the bound in the same units.

Deferred: the nightly/on-demand sync and its first runtime exercise of the redactor (F05, RA 5000),
the operator term and override routes (F06), the `/features/issues` read and render (F07), and the
feedback route's in-app write (F08). Applying migration `0127` to remote D1 is an operator step; it
was applied before the 2026-12-08 deploy, with no pending migrations.

## Alternatives Considered

- **Store raw text, redact at render.** Rejected: guard 2 says unredacted text never reaches D1; a
  later read, export or error path would leak it, and the render gate could drift per surface.
- **Hard-code the current name lists, or read only the three existing D1 name lists.** Rejected:
  OD-53 g makes names operator data, and a customer or manufacturer added later must be redacted
  without a code change. Reading the three lists at call time, plus `redaction_terms`, keeps a new
  name effective on the next sync.
- **Compute visibility at read time in F07.** Rejected: the hold decision is security-relevant, and a
  second implementation is how a `held_security` row gets rendered. One classifier, one stored value,
  one exported predicate.
- **Let an operator `show` override `held_security`.** Rejected: owner guard 1 says a security fault
  is not shown until it is closed as completed. The override exists to correct filter and backlog
  mistakes, not to publish an open vulnerability.
- **One table with a JSON payload.** Rejected: the schema-first parity between `schema/definitions.json`
  and the row interface, the `(source, issue_number)` unique key and the visibility index all need
  real columns. No serious alternative on the storage shape.

## References

- Spec: `docs/agent-comms/EBATT-921/SPEC.md`; plan: `docs/plans/EBATT-921-implementation-plan.md`
- Owner decisions: `docs/multi-tenancy/06-OWNER-DECISIONS.md` OD-54 (guards 1–3, OD-54.6) and OD-53 g
  (names are operator data), taken 2026-12-08
- Migration: `migrations/0127_public-issues.sql`; code: `src/lib/public-issues/{types,redact,terms,classify,store}.ts`
- Related: ADR-078 (cycling-duty RAPS sizing, which took the number this record was planned under)

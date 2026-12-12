# ADR-082: Sync GitHub issues nightly and on operator demand, with no webhook

- **Status:** Accepted
- **Date:** 2026-12-10
- **Spec:** EBATT-934 — Sync from GitHub (program `features-page-2026-12`, item F05), sprint 3 of 3

## Context

`docs/features-page/DESIGN.md` §4 decides how the public issue log stays current: write on
submission, reconcile nightly, sync on demand, and no webhook. F04 (EBATT-921, merged
`6fd551a21`) already owns the storage and the safety rules — the three tables in
`migrations/0127_public-issues.sql`, the term loader, the redactor, the classifier and the
hash-guarded upsert. The issue log page (F07) must read D1 and never call GitHub, so a GitHub
page request cannot be the freshness mechanism.

This spec adds the missing data flow: a typed reader for the GitHub REST issues endpoint, one
reconcile that passes every issue through F04's modules and upserts it, one task in the existing
03:00 UTC sweep, and one operator-only on-demand route that runs the same reconcile. That is a
periodic write path into D1 plus a new operator auth surface, which is architectural rather than
a local implementation choice, so the shipped shape is recorded here. The reader also has to
respect facts the REST contract imposes: the issues endpoint returns pull requests too, `since`
filters by `updated_at` inclusively, pagination is a `Link` header, and a full read of a busy
repository is hundreds of issues.

The token is a fine-grained, read-only "Issues: read" token held as the Worker secret
`GITHUB_ISSUES_READ_TOKEN`. It is deliberately not `GITHUB_PAT`, which can write issues.

## Decision

We will reconcile GitHub issues into D1 on a schedule and on operator demand, and we will not
introduce a webhook or a page-time GitHub call.

1. **One reconcile, two callers.** `reconcilePublicIssues` is the only writer. The existing
   `0 3 * * *` sweep calls it as a fourth independent task in `runNightlySweeps`, and
   `POST /api/v1/admin/public-issues/sync` calls the same function for F06's "Sync now". Each
   `public_issue_sources` row is read and synced on its own; one source's GitHub or D1 failure is
   logged and reported in `result.failures`, leaves that source's watermark untouched, and does
   not stop the other sources or the other nightly tasks.
2. **No new cron.** The task joins the existing 03:00 UTC trigger and the existing
   log-isolate-continue loop. `wrangler.jsonc` is unchanged.
3. **Operator-only route.** The route authenticates with `authenticateRequest` and then
   `requirePlatformRole(context, "admin")` before reading the body or the token; the platform
   role also requires operator staff, so a tenant admin is refused. The body is a strict
   `{ full?: boolean }`; a missing token is a 503 `success: false`, never a 200 with zero counts
   that could read as "nothing changed". The response carries counts and per-source failure
   names only — never a title, a body, an email or the token.
4. **Watermark, and the full-read escape hatch.** A source's `last_synced_at` advances only after
   the whole source succeeded. An incremental sync re-redacts and re-classifies only issues GitHub
   reports as updated since that watermark. After any change to `redaction_terms`, to tenant,
   organisation or manufacturer names, or to a source's `notice_live_at` or `backlog_released`,
   stored rows change only on a full read: send `{"full": true}`, or set that source's
   `last_synced_at` to NULL so the next nightly reads every issue.
5. **Bounded reader.** The reader requests `state=all&per_page=100` with the `since` watermark,
   skips every entry carrying `pull_request`, follows only a `rel="next"` URL whose origin is the
   configured API base, and fails a source at `too_many_pages` after 200 pages. Failures are typed
   (`not_configured`, `unauthorized`, `http_error`, `network`, `foreign_link`, `too_many_pages`,
   `invalid_base`); a 401, a 403 (rate limit) and a 5xx fail only that source.
6. **Secret timing.** No pipeline agent sets or reads `GITHUB_ISSUES_READ_TOKEN`. The operator
   sets it with a file redirect only after the deploy is verified live with
   `npx wrangler deployments status`, never while a sprint is in flight. Until it is set, the
   route answers 503 and the nightly task logs `configured: false` with no writes. Source rows are
   operator data: with no row the sync is a successful `sources: 0` no-op.

## Consequences

**Positive.** The issue log is bounded by two paths, not a page request; an unchanged issue is
not rewritten (the F04 `content_hash` guard); a failure is isolated per source and visible in the
result; the operator sees exactly what the nightly task does; and the token is read-only and
separate from the write token.

**Negative.** Freshness is at most one day unless someone presses "Sync now". A full read of a
repository that shares issue and PR numbering can take many pages (the 200-page cap exists for
that reason), and PR entries consume pages even though they are skipped. The sync is sequential
per source, so a slow or rate-limited source delays the sources after it within that run. The
route has no per-run rate limit beyond the admin session. Nothing here proves the first
production full read: no source row and no token exist until the operator acts, so A4's
"record the first full sync's `processed` and `skipped`" remains an operator follow-up.

**Deferred.** F06 owns the operator tab that calls this route; F07 owns the issue page that reads
D1; F08 owns write-on-submission. Per-source scheduling, a backfill progress report, and a
revisit of `MAX_PAGES` as the tracked repository grows are not part of this decision.

## Alternatives Considered

- **A GitHub webhook.** Rejected: DESIGN §4 rules it out, and it would need a public endpoint, a
  secret, and delivery retries that the nightly sweep already provides.
- **Sync from the page request.** Rejected: it couples page availability and latency to GitHub
  and makes the log's cost unbounded per visitor.
- **Reuse `GITHUB_PAT`.** Rejected: it is the write token; a read-only fine-grained token is the
  least-privilege choice for a flow that only reads issues.
- **A dedicated cron expression.** Rejected: the existing 03:00 UTC sweep already runs
  independent tasks with per-task isolation, and a new trigger would add configuration for no
  behavioural gain.
- **No serious alternative to using F04's redactor and classifier.** Every stored title and
  detail must come from those modules; F05 adds no second classification or redaction path.

## References

- Spec: `docs/agent-comms/EBATT-934/SPEC.md` (§4.3, §4.4, §8.A, §9, A1–A7).
- Plan: `docs/plans/EBATT-934-implementation-plan.md` ("Sprint 3 — continuation check").
- Design: `docs/features-page/DESIGN.md` §3 and §4.
- Upstream: `docs/agent-comms/EBATT-921/SPEC.md` (F04; A7, the stored-detail contract).
- Shipped code: `src/lib/public-issues/github-read.ts`, `reconcile.ts`,
  `src/app/api/v1/admin/public-issues/sync/route.ts`, `src/worker-entry.ts`.
- RA probe: `scripts/verify-public-issues-sync.ts`, `.github/ra-legs/5040-public-issues-sync.sh`.

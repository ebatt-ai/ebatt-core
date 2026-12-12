# ADR-067: Expire interview data 36 months after its cohort closes

> **TL;DR** One nullable `interview_cohorts.closed_at` column, one bounded retention sweep that
> reuses the withdrawal deletion path, and one global `delete_pending` retry run from the existing
> 03:00 UTC cron. No new cron, no new table, no new status.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-02 |
| **Domain** | Interviews / Data retention / D1 migrations / Cron |
| **Decision-makers** | EBATT-846 spec (v2.0-schema-first, programme `consent-v2-2026-12` item C4) |
| **Companion documents** | [ADR-061](ADR-061-interview-capture-answer-store-and-cohort-gate.md), [ADR-064](ADR-064-interview-artefact-upload.md), `migrations/0111_interview-cohort-closed-at.sql`, `docs/plans/EBATT-846-implementation-plan.md` |

## Context

Nothing expired interview answers that were never withdrawn. `interview_cohorts` recorded `status`
and `updated_at` but no close timestamp, and `updated_at` moves on every edit and every re-close, so
it cannot anchor a retention clock. A cohort was closed by a status `UPDATE` in
`src/lib/interviews/cohort-queries.ts`, and the withdrawal path
(`src/lib/interviews/withdrawal.ts`) already deleted a respondent's answers, messages, reviews,
verdicts, artefact rows, responses and consents in one batch and tombstoned the respondent. The only
way to erase an invitation contact was the same per-respondent path, and a file left `delete_pending`
after a withdrawal (R2 refused the delete, or no bucket was bound) was retried only by hand for one
respondent. The programme's G2-2 commitment is retention for 36 months after a cohort closes.

## Decision

1. **Anchor retention on a real close timestamp.** Migration `0111` adds nullable
   `interview_cohorts.closed_at` with no default and no CHECK, and backfills already-closed rows from
   `updated_at` as a best-effort approximation. `updateCohort` sets it in the same `UPDATE` that moves
   `status` to `closed`, using a `CASE` SQLite evaluates against the pre-update row: a re-close does
   not move the anchor and a re-open clears it. `InterviewCohort.closedAt` and the schema definition
   carry the field.
2. **One bounded, idempotent retention sweep on the existing 03:00 cron.** `sweepInterviewRetention`
   selects active respondents in cohorts whose `closed_at <= datetime(now, '-36 months')` (calendar
   months, not 30-day blocks), with a `LEFT JOIN` so a registration respondent with no invitation is
   still selected. At most 50 respondents per run. Each is withdrawn through the existing
   `withdrawRespondent` path, its invitation contact is erased, and the respondent row stays as a
   `withdrawn` tombstone. A per-respondent failure increments `failed` and never aborts the run.
   There is no new `expired` status and no hard delete of the respondent row.
3. **One global bounded `delete_pending` retry.** `retryPendingInterviewArtefacts` scans at most 100
   `delete_pending` artefact rows without joining `interview_respondents`, because a withdrawal sets
   `response_id` NULL and the retention sweep may tombstone the respondent. It marks a row `deleted`
   only when R2 accepted the object delete; a refusal, a missing bucket, or a key outside
   `interview-artefacts/` leaves it pending for the next run. `deleted` joins the artefact vocabulary,
   and the respondent's own list, own-row lookup and five-file upload-cap count exclude it.
4. **Sequence the three nightly sweeps in one task list.** The 03:00 branch keeps the existing
   NO_RESPONSE transmittal sweep first, then runs retention, then the retry, so the retry sees rows
   the retention sweep has just marked pending. Each task is individually caught and logs one JSON
   summary; one failure never stops the next. `ctx.waitUntil` still owns the branch, and
   `wrangler.jsonc` is unchanged.
5. **Reuse the deletion path; do not widen its scope silently.** The sweep reuses
   `withdrawRespondent` and `eraseInvitationContact`; an invitation in an expired cohort that never
   produced a respondent is not selected, and the invitation-withdrawal status is accepted as
   `withdrawn`. The respondent's registration `user_id` is retained so IC_S16 does not re-offer the
   survey.

## Consequences

Positive: the retention commitment has a measurable, auditable anchor; the sweep is bounded,
idempotent and safe to rerun; a stuck artefact converges without operator action; the cron,
`wrangler.jsonc`, table count and API SLO are unchanged. `withdrawRespondent` gained only an optional
bucket parameter, so existing callers are unchanged.

Negative and deferred: the backfill records the last edit, not necessarily the close instant, for
cohorts that were already closed. Retention deletes data in batches of 50, so a large expired cohort
takes several nightly runs. The respondent row remains as a tombstone, and operators see `withdrawn`
rather than a distinct `expired` state; a separate status is a later item. An invitation that never
produced a respondent keeps its contact until an operator erases it. `interview_artefacts.status` and
`interview_respondents.cohort_id` remain unindexed; the work is bounded so this is accepted, and an
index would need a migration outside this spec. Per-task failure isolation is review-verified rather
than fault-injected, and the probe's first `/__scheduled` fetch is not wrapped, so a network throw
fails the probe as a setup error (exit 1, never a false pass). No production cohort is old enough for
the sweep to delete data until 2029, so the executed evidence is the preview probe.

## Alternatives Considered

- **Use `updated_at` as the retention anchor.** Rejected: every edit and re-close moves it, so data
  could be kept indefinitely or expired early after an edit. A dedicated nullable close timestamp was
  chosen even though the one-time backfill is approximate.
- **Add a distinct `expired` respondent status.** Rejected for this item: the plan accepted the
  existing `withdrawn` reading, the withdrawal path already produces that tombstone, and a new status
  would force every reader and status filter to change. Deferred to a later item.
- **Add a new cron trigger for retention.** Rejected: `wrangler.jsonc` is frozen at three crons, and
  the 03:00 branch already exists and runs quickly.
- **Hard-delete expired respondent rows.** Rejected: a tombstone is needed to stop the needs-survey
  path re-offering the survey, and the withdrawal path already encodes that contract.
- **Join `interview_respondents` in the artefact retry.** Rejected: a withdrawal sets `response_id`
  NULL and the retention sweep may have tombstoned the respondent, so the retry must be global and
  driven only by the artefact row's own status.

## References

- EBATT-846 spec: `docs/agent-comms/EBATT-846/SPEC.md` §2, §4.3–§4.7, §6–§9.
- Plan: `docs/plans/EBATT-846-implementation-plan.md`.
- EBATT-720 (withdrawal path), EBATT-727 (interview artefacts and `delete_pending`), EBATT-701
  (cohorts and the launch gate).
- ADR-064 (artefact storage and the `delete_pending` convention), ADR-061 (interview capture).
- As-built record: `docs/architecture-status/EBATT-846.md`.

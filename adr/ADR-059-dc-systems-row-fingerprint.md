# ADR-059: `dc_systems` Row Fingerprint and the In-Batch Review Abort

> **TL;DR** `dc_systems` gains `row_version INTEGER NOT NULL DEFAULT 1`, bumped by an `AFTER UPDATE`
> trigger whenever any other column changes. The operator review batch opens with one no-op `UPDATE`
> per chunk of listed `(id, row_version)` pairs; if any pair is no longer pending in the org, the
> statement writes `NULL` into the NOT NULL column, D1 rolls the whole batch back, and the module
> returns the existing `stale` outcome (409, zero rows changed). Counts are read from `RETURNING id`,
> never from `meta.changes`, because on workerd D1 the trigger's own row writes are included there.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-11-09 |
| **Domain** | Architecture / Data integrity / Operator review |
| **Decision-makers** | EBATT-676 spec (v2.0-schema-first) with operator amendments A1–A6; plan rev 1; owner merges the PR |
| **Companion documents** | [ADR-054](ADR-054-standard-systems-and-verified-claims.md), EBATT-670 (`0090` columns), EBATT-671 (publisher upsert + review queue, "drift 3"), [EBATT-676 spec](../docs/agent-comms/EBATT-676/SPEC.md), `migrations/0092_dc-systems-row-version.sql`, `src/lib/dc-systems/review-queue.ts` |

## Context

`reviewPendingPublication` (`src/lib/dc-systems/review-queue.ts`) re-reads an org's
`pending_review` rows and verifies the operator's `queueHash` and exact id set in JavaScript. It then
runs its guarded status `UPDATE`s in a separate `db.batch`. Those `UPDATE`s match rows by
`publisher_org_id`, `status = 'pending_review'` and `id IN (…)` only. The publisher rewrite path
changes a pending row in place and leaves it pending. A rewrite that commits between the re-read and
the batch is therefore published without the operator ever having seen it. EBATT-671 recorded this as
"drift 3" and deferred it.

The hash check cannot close the window: it runs in JavaScript after the re-read, while the write
happens later in a different D1 round trip. Only a check inside the same transaction closes it, and
that check needs a per-row value to compare — content equality over 36 columns in SQL is unwieldy; a
counter is not.

A second, runtime-specific constraint surfaced during testing. On workerd D1, `meta.changes` for a
statement includes rows written by its `AFTER UPDATE` trigger; on `node:sqlite` it excludes them. A
3-row status `UPDATE` reported 6, and a 1-row publisher rewrite reported 2, so a legitimate publisher
confirm returned 409 "The catalogue changed during the write…" and the review queue reported doubled
`rows`. Every real-SQLite test and mock passed; only the runtime-acceptance legs on a real preview
caught it.

## Decision

1. **One additive migration, one fingerprint column.** `migrations/0092_dc-systems-row-version.sql`
   adds `dc_systems.row_version INTEGER NOT NULL DEFAULT 1` and the `AFTER UPDATE` trigger
   `dc_systems_row_version`. **Every column except `id` and `row_version` counts as content**,
   including `status`, `published_at`, `superseded_by`, `created_at` and `review_status`: the rule is
   "this row changed in any way since you saw it", one rule with no exceptions, and it matches what
   the queue hash already covers. The trigger's `WHEN` also requires
   `NEW.row_version = OLD.row_version`, so its own write cannot re-fire it. No `CHECK`, no `DROP`, no
   table rebuild — the house rule since `0063`.
2. **The check is a statement inside the batch, not pair matching in the `UPDATE`.** For each chunk
   of 49 listed `(id, row_version)` pairs the batch runs
   `UPDATE dc_systems SET row_version = CASE WHEN (SELECT COUNT(*) … (f.id, f.row_version) IN (VALUES …)) = ?2 THEN row_version END WHERE id = (SELECT MIN(id) FROM dc_systems WHERE publisher_org_id = ?1)`.
   A fresh listing writes `row_version = row_version` (no trigger fires, one row "changed" per the
   statement). A stale pair makes the `CASE` yield `NULL`, which raises `NOT NULL constraint failed:
   dc_systems.row_version`; D1 rolls the whole batch back and the module returns `stale`. The outer
   `WHERE id = (SELECT MIN(id) …)` (operator amendment A1) makes the check evaluate even when every
   listed row of a chunk was deleted or re-homed — an `id IN (…)` outer clause would match nothing
   and let the other chunks publish. Pair matching inside a plain `UPDATE` was rejected: it skips a
   rewritten row silently and publishes the rest, the partial publish this decision forbids.
3. **The two aborts are told apart by message.** The fingerprint abort writes `NULL` into
   `dc_systems.row_version`; the existing operator-guard abort (EBATT-671 A1) writes `NULL` into
   `dc_systems.status`. No new outcome type and no route change: the route's existing `stale` branch
   answers 409 "list again; nothing changed". The checks run before the guarded `UPDATE`s, so a caller
   who fails the guard **and** holds a stale listing gets `stale`; both answers change nothing and the
   route refuses non-operators before the module runs.
4. **Counts come from `RETURNING id`, never `meta.changes`.** The review queue sums the returned rows
   of its status `UPDATE`s (excluding the check statements), and `publisher-queries.ts` derives its
   applied counts and `complete` flag the same way. This edits a plan-frozen file, accepted by the
   reviewer as CHANGED: the module's contract (planned counts, `complete`, the "nothing written" 409)
   is unchanged, only the measurement. No trigger body avoids the inflation — a trigger that writes
   another table reported 6, a nested cross-table trigger 9.
5. **The migration lands before the worker.** The new worker reads `row_version`; a worker deployed
   before `0092` returns 500 ("no such column") on every review POST. The sprint parks for the owner,
   and the deployer confirms `wrangler d1 migrations list DB --remote` shows `0092` applied and
   nothing pending before `wrangler deploy`.
6. **Future columns must re-create the trigger.** Any later `ALTER TABLE dc_systems ADD COLUMN`
   requires `DROP TRIGGER dc_systems_row_version` and a new `CREATE TRIGGER` listing the added column.
   Test M3b scans `migrations/*.sql` and fails CI when a column is missing from the last trigger
   definition, and M3 is the 36-column census for today's schema.

## Consequences

**Positive**

- A publisher rewrite that commits between the re-read and the batch now produces a 409 with zero
  rows published or withdrawn, proven by R7–R11 on real SQLite with the production SQL and by
  RA-676a–d on a real workerd preview.
- The request shape is unchanged (`ids` + `queueHash`), the route is unedited, and the GET listing
  carries `row_version` automatically through `SELECT d.*`.
- The fingerprint is maintained by the database, so no writer can commit a content change without the
  bump; publishers cannot set or reset `row_version` (no write path touches it).

**Negative**

- Every pre-deploy queue hash differs after the migration (the hash now covers `row_version`), so an
  operator holding an open listing gets one 409 and must re-list.
- The trigger adds one single-row indexed write per content-changing row. The custodian import
  (`replaceCustodianDcSystems`, amendment A2) now ends each inserted row at `row_version = 2` because
  its brand/price `UPDATE` fires the trigger; that adds ~2,183 row writes inside a 548-statement batch
  that `queries.ts` already marks UNVERIFIED-remote. Correctness is unaffected; remote cost is not
  measured.
- On workerd D1 the trigger inflates `meta.changes`, so any future caller that counts writes on
  `dc_systems` must use `RETURNING` or a follow-up `SELECT`. `node:sqlite` cannot reveal this
  divergence, so only a runtime-acceptance leg can.

**Neutral / deferred**

- `row_version` is a counter, not a content hash: two different rewrites that both bump it are
  indistinguishable, which is sufficient — the operator only needs "changed".
- A future `dc_systems` column added without re-creating the trigger silently reopens the race; M3b
  is the CI guard, not a database constraint.
- The authenticated approve/reject flow was not exercised against production in this sprint (see
  `docs/architecture-status/EBATT-676.md`).

## Alternatives Considered

- **Hash the row content in SQL inside the batch.** Rejected: 36 columns of `IS NOT` (or a composed
  hash) per row is unwieldy and slow, and SQLite has no built-in row hash.
- **`UPDATE … WHERE (id, row_version) IN (…)` plus a post-hoc count.** Rejected: it publishes the
  rows that still match and only notices the mismatch afterwards; a committed batch cannot be rolled
  back, so this is the partial publish the spec forbids.
- **Skip the trigger; bump `row_version` in every writer.** Rejected: it depends on every present and
  future write path remembering to bump, exactly the class of drift this closes; the trigger makes the
  bump atomic with the content change.
- **Count `meta.changes` and subtract trigger rows.** Rejected: there is no way to distinguish them;
  the measured inflation varied by trigger body (6 and 9), and `RETURNING id` gives the matched rows
  directly.
- **Prove the in-batch window with the preview probe alone.** Rejected as impossible: a probe cannot
  interpose a write between the server's re-read and its `db.batch`. The preview refuses a stale
  approve through the queue hash; the in-batch window is proven by R7–R11.

## References

- Spec: `docs/agent-comms/EBATT-676/SPEC.md` (v2.0, operator amendments A1–A6).
- Plan: `docs/plans/EBATT-676-implementation-plan.md` (§11 lists this ADR's required content).
- Migration: `migrations/0092_dc-systems-row-version.sql`.
- Module: `src/lib/dc-systems/review-queue.ts` (`fingerprintStatements`, `isStaleAbort`).
- Predecessors: ADR-054 (`dc_systems` publisher-owned products), EBATT-670 (`0090` columns),
  EBATT-671 (publisher upsert, review queue, "drift 3").
- Runtime evidence: RA leg 2410 (RA-676a–d), RA leg 2380 (RA-671a–j), RA leg 2370 (RA-670a–i).
- Lesson: `.claude/skills/ebatt-anti-patterns/references/pipeline-lessons.md` — `meta.changes` with a
  firing trigger.

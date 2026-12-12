# ADR-074: Queue R2 keys inside the account-deletion batch and sweep them through a bounded, shape-guarded queue

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-05 |
| **Domain** | Account deletion / R2 / D1 / Operator API |
| **Decision-makers** | EBATT-900 spec v2.0-schema-first (programme `account-deletion-2026-12`, item AD_S3), operator amendment 2.0a items A1–A10, plan §15 |
| **Companion documents** | [ADR-067](ADR-067-interview-retention-sweep.md), [`migrations/0124_account-deletions.sql`](../migrations/0124_account-deletions.sql), [EBATT-900 spec](../docs/agent-comms/EBATT-900/SPEC.md), [plan](../docs/plans/EBATT-900-implementation-plan.md) |

## Context

`POST /api/v1/admin/account-deletions/{id}/execute` (EBATT-898) deleted the D1 rows that held the only
application references to an account's R2 objects: `doc_versions.r2_key`,
`project_document_uploads.r2_key`, `interview_artefacts.r2_key`, `user_batteries.datasheet_r2_key`,
`hybrid_simulations.r2_key`, `user_datasheet_extractions.r2_key` and `package_jobs.r2_key`. After the
batch committed, those bytes were unreachable and nothing could name them again. Migration `0124`
(EBATT-889) had already created `account_deletion_r2_pending`; nothing in `src/` wrote it.

Two constraints forced the design. First, R2 deletion cannot be undone and a content-addressed
`objects/<sha256>` object can back several accounts' `doc_versions` rows, so a delete must never run
while any remaining row references it. Second, `doc_versions.r2_key` is **caller-supplied**:
`createVersionSchema` accepts `r2Key: z.string().min(1)` and the versions route stores it unchanged.
A draft that queued any key not starting `objects/` as a plain `key` would let a user file a version
naming another organisation's object and have the operator's sweep delete it. The operator amendment
2.0a made a writer-derived shape allowlist mandatory (A1, A4); this ADR records both the queue and
that allowlist as the deletion policy.

## Decision

1. **Queue before the deletes, in the same `db.batch`.** `collectStatements` prepends 13
   `INSERT … SELECT` statements to `buildDeletionBatch`; the `account_deletions` claim stays last.
   Each statement reads the same rows the matching delete statement reaches and binds the same six
   values (`[U, P, S, W, L, D]`), sliced by the statement's highest `?N`. `INSERT OR IGNORE` plus the
   `(deletion_id, bucket, r2_key)` unique index dedupes a shared key.
2. **Only writer-shaped keys are queued.** A `doc_versions` key is queued as `content` only when it
   is `objects/` + 64 lowercase hex characters, and as `key` only when it starts
   `project-docs/<subjectId>/` (A1). Extraction and upload rows whose key a kept row still references
   are not queued (A2). A `sealed_closeout` lane queues `closeout/<sealed project id>/` from
   `project_contexts`, because the closeout route keys `package_jobs.project_id` by that id (A3).
3. **The sweep is row-isolated, bounded and shape-guarded.** `sweepDeletion` reads at most
   `MAX_ROWS_PER_SWEEP = 50` pending rows per call; `assertLaneShape` refuses any bucket/kind/key not
   in the writer-derived allowlist with `key_shape_refused` before a binding is touched; an unknown
   `kind` throws `unknown_kind`. A failing row keeps `attempts` and `last_error` and never stops the
   others. A prefix page is deleted with one `bucket.delete(keys[])` call, and a missing key counts as
   deleted (R2 idempotence).
4. **Content objects obey D-6.** `sweepContent` deletes `objects/<sha256>` only when no remaining
   `doc_versions` row has that hash or key, checking immediately before and after the delete. A race
   the after-check observes logs `account_deletion_object_raced`; it is not undone.

   **Amendment 2026-12-06 (EBATT-909, AR_S2, OD-51 c).** The unshared content object is copied to
   `held-content/<deletion id>/<sha256>`, a `held` pending row is inserted before the live key is
   deleted, and held rows are not selected until `HOLD_MINUTES = 15` after `created_at`. The
   due-time re-check restores the live object when a `doc_versions` reference reappeared (logging
   `account_deletion_object_restored`) and otherwise discards the held copy; the old after-delete
   re-check and `account_deletion_object_raced` are removed. Bound: an upload request is shorter
   than the hold, and a reader can see the key missing for at most the hold plus the time to the
   next operator sweep.
5. **Status is derived from the queue.** The deletion moves `d1_done` → `complete` with
   `completed_at` only when no pending row remains. `r2Pending` is the queue count after the sweep;
   a non-zero value after execute is a normal result, and the operator repeats the sweep route until
   it reports 0 (A5). A re-run of a `d1_done` deletion runs the bounded sweep, not only a count (A7).
6. **One operator-only retry route.** `POST /api/v1/admin/account-deletions/{id}/sweep` uses the same
   `authenticateRequest` + `requirePlatformRole(…, "admin")` guard as execute, answers 404
   `not_found`, 409 `not_executed`, 401/403/503 as execute does, and maps an unexpected throw to 500
   `internal_error` "Sweep failed" with one JSON log line carrying `errorName` only (A8). `GET`
   answers 404. The preview contract is unchanged: `DeletionPreview.r2` stays `null`; R2 is
   enumerated only inside execute.
7. **The first deployment carries the recorded limits, not a production exercise.** The final-sprint
   Runtime Acceptance probe (`scripts/verify-ad-r2-sweep.ts` + `.github/ra-legs/4450-ad-r2-sweep.sh`,
   RA-900a–i) proves the path on a real Workers preview with local D1 and local R2. Production was
   checked only by the fixed smoke URLs; execute and sweep need a signed-in `org_ebatt` admin.

## Consequences

**Positive**

- Every R2 key and prefix the batch orphans is named before the D1 rows disappear, so a later sweep
  can still reach it; a crash or a missing binding leaves a durable pending row.
- The writer-derived allowlist plus the 64-hex `content` rule keeps two independent guards between a
  caller-supplied key and an R2 delete: the collect SQL and `assertLaneShape`.
- The D-6 reference check makes a shared content object survive another account's deletion, and a
  bounded sweep makes a large account resumable between calls instead of one unbounded request.
- The queue's size is the observable progress: `r2Pending` and `status` answer "what is left?".

**Negative**

- R2 deletion is not atomic with the D1 batch. A partial sweep leaves rows pending and the deletion
  `d1_done`; only a later call (or the operator) finishes it.
- A missing or misnamed binding, or a key shape outside the allowlist, leaves a row pending rather
  than deleting it; the operator must fix the cause and repeat the route. That is deliberate.
- Paid package ZIPs under `packages/<sealed project id>/` are deleted while `package_purchases`
  rows are kept (A10 condition 4), and the execute path still never deletes `package_jobs` rows keyed
  to a sealed project id. Both are recorded gaps, not fixed here.
- The content race's residual hole is narrowed, not closed: the hold covers an upload request
  shorter than `HOLD_MINUTES = 15` (Amendment 2026-12-06 above). An upload whose INSERT lands after
  the hold still points at a missing object, the same exposure as an upload after a completed
  deletion, and the live key is absent until a due sweep restores or discards the held copy.

**Deferred / conditions on use**

No deletion may be executed on a production account until the owner has ruled on four points: (1)
preview still reports `r2: null`, against PRD D-1, which promises R2 counts in the preview; (2)
batteries saved with NULL `org_id` are kept, with their datasheet PDFs, which PRD row 68 did not
intend for a personal account; (3) the residual race in A9; (4) paid package ZIPs under
`packages/<sealed project id>/` are deleted while the `package_purchases` rows are kept. A separate
known defect is outside this spec: `GET /api/v1/doc-register/[docId]/download` serves whatever
`doc_versions.r2_key` names.

## Alternatives Considered

- **Delete R2 objects directly from the execute batch.** Rejected: `db.batch` is D1-only, and an R2
  delete inside the same logical step cannot be rolled back with a failed D1 statement.
- **List R2 prefixes and delete everything under them.** Rejected A1/A4: a prefix can include an
  object another account still references, and the caller can name an arbitrary `doc_versions` key.
- **Keep only a D1 log and sweep from the deleted rows.** Rejected: the delete statements remove the
  only rows that name the keys, so the keys would be gone before a later sweep could read them.
- **Expose R2 counts in the preview.** Rejected here: it changes the shipped EBATT-889 `r2: null`
  contract and RA-889f, and the plan did not scope `preview.ts`; recorded for the owner instead.
- **Sweep the whole queue in one unbounded call.** Rejected A5: a large project's prefix can list
  many pages and one request has no useful ceiling; 50 rows per call is resumable and observable.

## References

- EBATT-900 spec: `docs/agent-comms/EBATT-900/SPEC.md` (§0 A1–A10, §2.3, §4.2–§4.7, §8.A, §9).
- EBATT-900 plan: `docs/plans/EBATT-900-implementation-plan.md` (§15).
- `src/lib/account-deletion/r2-collect.ts`, `r2-lanes.ts`, `r2-sweep.ts`, `execute.ts`,
  `src/app/api/v1/admin/account-deletions/[id]/sweep/route.ts`.
- `scripts/verify-ad-r2-sweep.ts`, `.github/ra-legs/4450-ad-r2-sweep.sh`.
- [ADR-067](ADR-067-interview-retention-sweep.md) (bounded retry of a deletion path).

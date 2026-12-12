# ADR-065: Rebuild the five comms child tables in place to restore their declared foreign keys

> **TL;DR** One guarded migration (`0110`) drops and recreates `rfi_links`, `rfi_responses`,
> `transmittal_items`, `transmittal_recipients` and `transmittal_acks` with the eight `FOREIGN KEY`
> clauses `0020`/`0021` declare, in parent-first order, inside wrangler's single transaction, with
> `PRAGMA defer_foreign_keys` and **never** `PRAGMA foreign_keys = OFF`. It runs only on a
> zero-row census the migration itself enforces, carries `0033`'s extra column and recreates the six
> child indexes by name. A from-scratch database already has the keys, so the rebuild is proven by
> the real-SQLite test on a `REFERENCES`-stripped fixture, not by the runtime probe.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-11-24 |
| **Domain** | Architecture / Data integrity / D1 migrations |
| **Decision-makers** | EBATT-795 spec (v2.0-schema-first, operator amendments 1–3) with programme `owner-rulings-2026-11` item F1 (owner ruling OD-4); plan revision 1 |
| **Companion documents** | [ADR-0010](ADR-0010-transmittal-project-namespace.md), [ADR-029](ADR-029-project-id-namespace-divergence.md), `migrations/0106_rfis-transmittals-project-contexts-fk.sql`, `migrations/0110_five-comms-child-tables-foreign-keys.sql`, `docs/plans/EBATT-795-implementation-plan.md` |

## Context

`migrations/0020_communications.sql` and `migrations/0021_rfis.sql` create the five communications
child tables **with** eight `FOREIGN KEY` clauses. Production's stored schema carries none of them:
the tables were created before D1 enforced the declared keys and the drift was never repaired.
`rfis` and `transmittals`, the parents of four of the five, were repaired earlier by
`migrations/0106_rfis-transmittals-project-contexts-fk.sql`, which the operator applied to
production before the EBATT-781 Sprint 4 gate (`docs/architecture-status/EBATT-781.md:10`). The
children were left behind, so the database refused no orphan child row even though the migration
history said it should.

SQLite has no `ALTER TABLE … ADD CONSTRAINT`: a missing foreign key can only be restored by
rebuilding the table. Two runtime facts constrain that rebuild:

1. D1's remote API **ignores `PRAGMA foreign_keys = OFF`** (recorded in
   `migrations/0043_battery-tenant-scoping.sql:5-19`), so a rebuild that depends on switching
   enforcement off hard-fails remotely. `PRAGMA defer_foreign_keys`, by contrast, is meaningful
   inside the single transaction `wrangler d1 migrations apply` sends.
2. Renaming the old table away first makes D1 rewrite the children's keys onto the backup name
   (the rule `0106:22-24` states). The create-`_new`/drop/rename order avoids it.

The window is only safe while the five tables are empty. The operator's read on
2026-11-24T00:10Z found 0 rows in each, as did their parents `rfis` and `transmittals`; the
pipeline cannot read production (spec Amendment 3), so the migration's own guard and the operator's
recount are the runtime backstops.

## Decision

1. **One migration, one guarded rebuild pass.** `0110_five-comms-child-tables-foreign-keys.sql`
   opens with a guard table `_ebatt795_zero_rows (n INTEGER NOT NULL CHECK (n = 0))` whose single
   `INSERT … SELECT` sums `COUNT(*)` over all five tables, then drops it. Any row in any one of
   them raises `CHECK constraint failed` before a `_new` table exists, and under wrangler's single
   transaction the whole file rolls back. The guard covers the sum, not a sample: a populated
   apply is a stop, not a merge.
2. **Per table: create `<t>_new`, `INSERT … SELECT`, `DROP <t>`, `RENAME <t>_new TO <t>`, recreate
   the index.** This is `0106`'s proven shape, applied to the children. The file runs
   `PRAGMA defer_foreign_keys = TRUE` after the guard and **never** `PRAGMA foreign_keys = OFF`,
   because D1 remote ignores the latter (0043) and the rebuild must not depend on it.
3. **Rebuild parents before children: `rfi_links`, `rfi_responses`, `transmittal_items`,
   `transmittal_recipients`, then `transmittal_acks`.** `transmittal_acks.recipient_id` is the only
   key from any of the five to another of the five; `transmittal_recipients` must therefore own its
   name before `transmittal_acks` is rebuilt. With zero rows the drop/rename window has nothing to
   check, and no step relies on SQLite resolving a parent name at DML time.
4. **Carry the column shapes verbatim and the six indexes by name.** Columns, `CHECK`s, defaults and
   `STRICT` are copied from `0020`/`0021`; `transmittal_recipients.email_provider_message_id TEXT`
   (`0033:74-75`) is appended last so production's column order survives. The six child indexes
   (`idx_rfi_links_rfi`, `idx_rfi_responses_rfi`, `idx_rfi_responses_message`,
   `idx_transmittal_items_transmittal`, `idx_transmittal_recipients_transmittal`,
   `idx_transmittal_acks_recipient`) are recreated with their production names, so a future parent
   rebuild must carry them as `0106` carried the parents' own indexes.
5. **Prove the rebuild where it can be falsified, and say where it cannot.**
   `src/__tests__/migrations/0110-…test.ts` runs T1–T10 on real `node:sqlite` against a
   production-shaped database (the five tables' `REFERENCES` clauses **stripped**, as production
   has them) and a migration-built one, including enforcement, leftovers, `PRAGMA
   foreign_key_check`, and the guard in each of the five tables under split and one-transaction
   application. The §8.A probe (`scripts/verify-comms-child-fk.ts`, RA-795a–f) runs on the migrated
   local D1: `795a` makes "the file applied" falsifiable via `d1_migrations`, `795b`–`795d` pin the
   keys/indexes/`foreign_key_check`, and `795e`/`795f` prove the engine refuses an orphan
   `rfi_links` and `transmittal_acks` row. `795b`–`795d` would pass on a database built from
   scratch even without this migration, and the probe's header says so; the rebuild itself is
   proven by T2–T9 and, last, by the operator's `PRAGMA foreign_key_list` read after the apply.
6. **The operator applies it; the pipeline never touches remote D1.** The migration number is
   `0110`, not the spec's `0107` (Amendment 1: `0107`/`0108` are reserved by the triage PRD and
   EBATT-792 landed `0109`). The deploy gate parks `migrations/`; the deployer's only D1 action is
   to confirm "No migrations to apply", and `wrangler d1 execute --file` is forbidden because it
   bypasses the transaction and could leave `_new` tables behind.

## Consequences

**Positive**

- The eight declared keys now exist in the database: an orphan child row written by any bug in the
  comms routes is refused by the engine instead of persisted.
- The rebuild is reproducible and auditable: the file is 30 statements in a fixed order with a
  full PRECONDITION/HOW-APPLIED/STATEMENT-ORDER/ROLLBACK/REVERSE header, and T1 pins that order.
- Nothing observable changes for a user: no application code, query, route, seed or
  `schema/definitions.json` change, and the two write paths were already parent-first
  (`src/lib/comms/rfi-queries.ts`, `src/lib/comms/transmittal-queries.ts`).
- The pattern is now reusable for the remaining drift in #2456, and the six child indexes are
  visibly owned by the children rather than by whoever last rebuilt a parent.

**Negative**

- The rebuild is only safe while the five tables hold zero rows. Once they hold data, restoring a
  key requires the operator's bookmark/rollback or a data-migration decision, not this file. The
  guard turns that into a loud failure rather than a corrupt apply.
- A `DROP`/`RENAME` rebuild discards anything attached to the old table. No trigger, view or
  extra index exists on the five at this tree (checked in the plan and by the reviewer), but a
  future attach would be lost silently.
- The production apply is operator-only and is not evidenced by any pipeline artefact; the
  "No migrations to apply" the deployer observed is a report, not a `PRAGMA` read by the
  pipeline. The final state is verified by the operator's step 4.
- The six `CREATE INDEX` statements run against empty tables, so the runtime cost is negligible;
  the file is not benchmarked against a populated table and must not be reused as if it were.

**Neutral / deferred**

- The spec's draft number `0107` is superseded by `0110` (operator Amendment 1); the probe's
  `d1_migrations` match is a `LIKE '%comms-child-tables%'`, so a future renumber needs no probe
  edit.
- The reviewer's one LOW comment-accuracy note (the `STATEMENT ORDER` comment omits the
  `INSERT … SELECT` step) stands unfixed in the merged migration; rewriting a committed migration
  for a comment is deferred.
- The rest of #2456 (production-vs-migrations drift on the tables that hold rows, e.g.
  `threads`, `messages`, `message_attachments`, `doc_versions`) remains open and is out of scope.

## Alternatives Considered

- **`ALTER TABLE` to add the keys.** No serious alternative: SQLite has no `ADD CONSTRAINT`, and
  D1 exposes only the SQLite surface.
- **`PRAGMA foreign_keys = OFF` around the rebuild.** Rejected: D1's remote API ignores it
  (`0043:5-19`), so the rebuild would hard-fail in production even though local SQLite accepted it.
- **Rename each old table to `<t>_old`, build the new one, then drop the backup.** Rejected:
  D1 rewrites child foreign keys on rename, so the children would point at the backup name
  (`0106:22-24`).
- **Drop the six child indexes and rely on the parents' indexes.** Rejected: the indexes are on
  the children's own columns; losing them would regress every child lookup and contradict the
  declared schema.
- **A drift check or a copy into a new table instead of an in-place rebuild.** Rejected for this
  item: #2456 keeps the drift check, and an in-place rebuild at zero rows is the cheaper, already
  proven shape (`0106`).
- **Prove the rebuild with the runtime probe alone.** Rejected as impossible: on a database built
  from scratch `0020`/`0021` already created the keys, so the probe would pass without the
  migration. The production-shaped fixture is the falsifier.

## References

- Spec: `docs/agent-comms/EBATT-795/SPEC.md` (v2.0-schema-first; operator amendments 1–3).
- Plan: `docs/plans/EBATT-795-implementation-plan.md` (§13 requires this record; §1–§6 the shape).
- Migration: `migrations/0110_five-comms-child-tables-foreign-keys.sql`.
- Test: `src/__tests__/migrations/0110-five-comms-child-tables-foreign-keys.test.ts` (T1–T10).
- Probe: `scripts/verify-comms-child-fk.ts` + `.github/ra-legs/3920-comms-child-fk.sh`
  (RA-795a–f).
- Predecessors: `migrations/0020_communications.sql`, `migrations/0021_rfis.sql`,
  `migrations/0033_recipient-role-and-email-audit.sql:74-75`,
  `migrations/0106_rfis-transmittals-project-contexts-fk.sql`,
  `migrations/0043_battery-tenant-scoping.sql:5-19`.
- Evidence: `docs/architecture-status/EBATT-795.md`, `docs/test-reports/EBATT-795-test-20261124T045130Z.md`,
  `docs/reviews/EBATT-795-review-20261124T042631Z.md`.
- Related ADRs: ADR-0010 (transmittal project namespace), ADR-029 (project-id namespaces).

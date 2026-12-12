# ADR-062 — Catalogue Review Records and the Reviewer Action

> **TL;DR** A catalogue row's `review_status` rises only through a named operator action that
> records its evidence in the append-only `catalogue_reviews` table. The database refuses any other
> rise and lapses a review when an attested engineering value changes. The action is session-only
> and operator-org-only; the database repeats the operator check. The rule covers the
> `power_components` and `cabinets` rows now; batteries and dc_systems join in MT_DV_S6 and
> MT_DV_S9.

| Field                   | Value |
| ----------------------- | ----- |
| **Status**              | Accepted |
| **Date**                | 2026-11-15 |
| **Domain**              | Architecture / Catalogue trust |
| **Decision-makers**     | OD-36, DV-2, DV-6, DV-10, DV-16 |
| **Companion documents** | [EBATT-711 spec](../docs/agent-comms/EBATT-711/SPEC.md), [02 I8](../docs/multi-tenancy/02-DOMAIN-MODEL.md), [06 OD-36](../docs/multi-tenancy/06-OWNER-DECISIONS.md) |

## Context

OD-36 chose a data-verification programme: the components and batteries the calculators can select
are checked against current manufacturer datasheets, and the operator records the document and its
date. The interim left by EBATT-704 kept a stored `review_status` on import and changed nothing on a
value change, so a status could describe values that no longer existed and no record said who had
attested them or when. A status is not evidence. EBATT-711 replaces the interim with one recorded
action and a database guard, and this record states the rule the database now enforces. DV-10 named
this record ADR-061; that number was already taken by the interview-capture answer store
(`adr/ADR-061-interview-capture-answer-store-and-cohort-gate.md`), so it was written as ADR-062.

## Decisions

1. **One append-only record per review or lapse.** `catalogue_reviews` stores the table, the row id,
   the action (`review` or `lapse`), the status before and after, the attested values and their
   SHA-256, the evidence title, document date, source URL, hash and document id, the reviewer's id
   and email, a note and the creation time. Triggers refuse every UPDATE and DELETE, so the record
   is history, not state.
2. **The lapse rule.** DV-2: a change to any attested column of a row whose status is not
   `unreviewed` inserts a lapse record and returns the row, and its product, to `unreviewed`. The
   attested columns are exactly the descriptor columns in
   `src/lib/catalogue-review/descriptors/`, which a drift test pins to the migration's trigger text.
3. **The reviewer action is session-only and operator-only.** DV-6: an operator admin signs in and
   posts the row, the status, the values they were shown and the evidence. An API key is refused.
   The database repeats the operator check in the record's insert trigger: the reviewer must hold an
   `admin` role and active membership of the operator organisation.
4. **The database guard is the only rise.** Triggers (b) to (f) of migration `0102` refuse an
   unknown action or status, a lapse that does not lower to `unreviewed`, a review by a non-operator,
   a `verified` review without a title, a date and a source, and a `verified`/`flagged` status set
   without a fresh record naming it. The write path additionally checks the attested values the
   caller read before it inserts, so a stale read writes nothing.
5. **A product holds its source row's status.** Products of `power_components` and `cabinets` may
   not diverge from their source row; the two product triggers refuse an insert or update whose
   status differs.
6. **One static writer census.** A test asserts that no source outside the review module inserts a
   review record, that no script inserts one, and that a non-review producer never writes a reviewed
   status literal. The migration allowlist names `0102` and may grow only by a reviewed change.
7. **Scope today.** Batteries have no `review_status` column and dc_systems rows carry no guard until
   MT_DV_S6 and MT_DV_S9; dc_systems **products** are already held equal to their rows from this
   record on. The reviewer action has no screen until MT_DV_S5.

## Alternatives rejected

- **A UI-only check.** Any other caller could raise a status, and the failure would be invisible
  after the fact.
- **A CHECK constraint instead of triggers.** It cannot consult the review records or the
  memberships and users tables, so it could not tell a recorded operator review from any other write.
- **A nullable reviewer on a review record.** An unattributed review is exactly the state OD-36
  exists to end; a lapse needs no reviewer and is kept as a distinct action.
- **Deleting a lapsed row's records.** The table is append-only, and the sequence of review and
  lapse is the evidence that the rule ran.

## Consequences

**Positive:** a reviewer's claim is reproducible from the record; a changed engineering value
cannot keep an old verification; the operator rule is enforced twice, in the route and in the
database; existing writers keep working, because an import never raises a status and simply lapses a
reviewed row when a value changes.

**Negative:** a review that needs re-verification after an import costs a second operator action;
the records table grows without deletion; a re-created row id shares the old row's history.

**Neutral:** the reviewer action is an API with no screen until MT_DV_S5; batteries and dc_systems
rows stay outside the guard until their programmes.

## Limits and residual risks

- A holder of the production D1 credential can insert a review record naming an operator admin and
  then raise a status, and can still apply a row's newest review record after the row's attested
  values changed while it was `unreviewed`, because no trigger compares the record's attested values
  with the row. The application path is closed by the check statement; the controls here are who
  holds that credential and the static test.
- On a connection where `PRAGMA recursive_triggers` is off (SQLite's and D1's default), a raw
  `INSERT OR REPLACE` into `catalogue_reviews` can replace an audit row, because REPLACE deletes the
  conflicting row without firing the append-only DELETE trigger. A raw `REPLACE` or `DELETE` of a
  reviewed catalogue row also leaves its product's status until the next sync.
- `evidence_source_url` has no scheme check at the database layer; the action's schema requires
  `https`, while a raw insert need not.
- The lapse record says that an attested value changed, not which column. The previous review's
  attested JSON and the current row show the difference.

## References

- [EBATT-711 spec](../docs/agent-comms/EBATT-711/SPEC.md) §4.1, §4.4, §4.6
- [02 I8](../docs/multi-tenancy/02-DOMAIN-MODEL.md)
- [06 OD-36](../docs/multi-tenancy/06-OWNER-DECISIONS.md)
- Migration `0102_catalogue-reviews.sql`; `src/lib/catalogue-review/`

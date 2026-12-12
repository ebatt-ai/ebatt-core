# ADR-029: Project ids live in three namespaces; the authorization programme asserts per table and does not unify them

**Status:** Accepted: Decisions 1–3 record rulings already implemented. **Closed:** H2, by EBATT-781 (2026-11-23). **Open, handed on:** H1, H3, H4 and H6–H11 (H5 was resolved by EBATT-551).

- **Date:** 2026-09-28
- **Deciders:** operator rulings for programme `ebatt-ai-tool-authz-2026-09`: Decision point 2
  (quoted in EBATT-504 SPEC §2.3), P07 (ADR-0010), P11 (EBATT-508 SPEC §2.1). Recorded by EBATT-525 (P14).
- **Evidence read at:** `origin/main` @ `ebcf4557`. Every `path:line` below resolves there. Row counts
  are authoring-time only (see Context).
- **Related:** `docs/adrs/ADR-0010-transmittal-project-namespace.md` (Decision 3 received here);
  `docs/audits/project-context-namespace-map.md` (site census, pinned `c793d89f`; not repeated here);
  `docs/audits/project-context-package-tool-dispatch.md`.

## Context

### Three id spaces, no bridge

The programme plan and PRD describe a two-table split. The code has three id spaces, and P11 made
the third one load-bearing for authorization.

| Id space | DDL | Owner column | Tenant column | Id format (production writer) | Census at `0055:20-22` |
|---|---|---|---|---|---|
| `project_contexts` | `migrations/0027_project-contexts.sql:4` | `user_id` (`:6`) | `tenant_id`, added `0030_project-code-and-doctype-enum.sql:22` | `crypto.randomUUID()` (`src/lib/project-context/queries.ts:52`) | 91 |
| `project_workflows` | `migrations/0014_project-workflows.sql:2-17` | `user_id` (`:4`) | **none** | `crypto.randomUUID()` (`src/lib/project-workflow/queries.ts:22`) | 1 (vestigial) |
| `projects` + `workflows` | `migrations/0006_workflow-projects.sql:6`, `:20` | `user_id` (`:9`, `:24`) | `tenant_id` (`:8`, `:23`) | `generateId("proj")` = `proj_` + 12 of `[a-z0-9]` (`src/lib/workflow/queries.ts:19-26`, used `:41`; `wf_` at `:136`) | not recorded |

- **No bridge column exists.** `project_contexts` carries no workflow reference, and no
  `ALTER TABLE project_contexts` in `migrations/` adds one. No row in one space names its
  counterpart in another.
- **Disjointness is probabilistic for two of the three.** `project_contexts` and `project_workflows`
  both use random v4 UUIDs, so a collision is unrealistic, but no constraint prevents one.
  `projects` ids are structurally distinct (`proj_` prefix). Decision 1 rule 2 depends on this.
- **The counts are authoring-time.** `0055_threads-drop-project-workflows-fk.sql:20-22` records what
  its author saw in production. The repository cannot supply live counts, and this ADR does not claim any.

### Why this is a record

PRD anti-goal 1 says the divergence is recorded, not migrated, and unification belongs to the
workflow programme. This ADR writes down which namespace each touched subsystem asserts, the
consequence shapes the split produces, and what is handed on. It changes no code.

## Decision 1: each subsystem asserts the namespace its own data forces

1. **The table's own FK decides** (ADR-0010 Decision 1). Asserting a namespace the FK forbids
   guarantees `FOREIGN KEY constraint failed` on the INSERT being protected.
2. **Polymorphic or dual-ruled tables resolve one owner across both tables:** `LEFT JOIN
   project_contexts … LEFT JOIN project_workflows …`, then `COALESCE(pc.user_id, pwu.id) = ?`
   (operator Decision-point-2 ruling; precedent `getPackageOwnerUserId`,
   `src/lib/design-package/package-queries.ts:155-171`). There is one owner candidate; no denial is retried.
3. **If a function can only produce output from one table, the gate asserts that table** (EBATT-512 SPEC §2.3).
4. **The legacy AI workflow tools assert `projects` (0006)** through `workflows` (EBATT-508 SPEC §2.1):
   the plan's "`project_workflows`" was unimplementable there.

**Never** add a fallback that retries a denial in another table, and never infer the namespace from
a parameter label. The model-facing label `'Project workflow ID'` sits on parameters asserted against
`project_contexts` (`doc-register-tools.ts:47` → `:69`; `project-context-tools.ts:49` → `:65`) AND
against `project_workflows` (`comms-tools.ts:105`, `manageRFI` → `:168`). The 0006 ids are labelled
`'Workflow ID'` (`workflow-tools.ts:218`). (EBATT-781 Sprint 4 moved the comms tools to
`project_contexts` and relabelled their `projectId` `'Project context ID'`.)

As-built (paths under `src/lib/` unless rooted; migrations by number):

| Subsystem | Table's own constraint | Asserts | Call site / fragment | Item | Landed at `ebcf4557` |
|---|---|---|---|---|---|
| `project_knowledge` reads | no FK (`0023:35-48`) | dual, rule 2 | `PROJECT_KNOWLEDGE_OWNER_JOIN`/`_PREDICATE`, `design-package/package-queries.ts:415-423` | EBATT-503 | yes |
| `doc_register` list + transition | FK → `project_contexts` (`0068:51`) | dual, rule 2; workflow arm unreachable (RA-504d) | `DOC_REGISTER_OWNER_JOIN`/`_PREDICATE`, `doc-register/queries.ts:390-398` | EBATT-504, EBATT-513 | yes |
| `revision_events` (`verify_chain`) | FK → `project_contexts` (`0030:158`) | dual, rule 2 (RA-513g) | `REVISION_EVENTS_OWNER_JOIN`/`_PREDICATE`, `doc-register/event-ledger.ts:113-121` | EBATT-513 | yes |
| AI doc-tool gates | n/a | `project_contexts` | `ai/tools/project-context-tools.ts:65`, `ai/tools/doc-register-tools.ts:69` | EBATT-504, EBATT-513 | yes |
| `saveGeneratedDocument` | FK → `project_contexts` (`0068:51`) | `project_contexts` | `doc-register/save.ts:129` | EBATT-505 | yes |
| `readExpertAdvice` | via `doc_register` | `project_contexts` | `ai/tools/expert-advice-tools.ts:78` | EBATT-507 | yes |
| `createTransmittal` | FK → `project_contexts` (`0106`, EBATT-781; was `project_workflows`, `0020:52`) | `project_contexts`, rule 1, via `comms/project-gate.ts` | `comms/transmittal-queries.ts:141` | EBATT-506 | yes |
| `createRfiForUser` / `listRfisForUser` | FK → `project_contexts` (`0106`, EBATT-781; was `project_workflows`, `0021:15`) | `project_contexts`, rule 1, via `comms/project-gate.ts` | `comms/rfi-queries.ts:186`; `RFI_OWNER_JOIN` / `RFI_OWNER_PREDICATE` defined `comms/project-gate.ts:33`/`:39`, used `rfi-queries.ts:250`, `:348`; tool `ai/tools/comms-tools.ts:148`, `:177` | EBATT-514 | yes |
| `assembleProjectContext` → `getProjectSummary` | n/a (reads a `project_workflows` row) | `project_workflows`, rule 3 | `ai/project-context.ts:59` | EBATT-512 | yes |
| legacy AI workflow tools (8) | `workflows` → `projects` (0006) | `projects`, rule 4 | `ai/tools/workflow-tools.ts:50` → `doc-register/ownership.ts:98` | EBATT-508 | yes |
| `transitionRfiStatus` | `rfis` FK → `project_contexts` (`0106`, EBATT-781; was `project_workflows`) | spec said `project_workflows`; `project_contexts` since EBATT-781 | `transitionRfiStatusForUser` (`comms/rfi-queries.ts:240`), called by `ai/tools/comms-tools.ts:207` and `api/v1/rfis/[id]/transition/route.ts:108`; unscoped `transitionRfiStatus` removed (EBATT-523 Sprint 3) | EBATT-523 | yes |
| chat route lanes | n/a | `projectId` → `project_contexts`, `workflowId` → `project_workflows` | `gateChatLanes` (`ai/chat-lane-gate.ts:44`); `src/app/api/v1/ai/chat/route.ts` does not call it | EBATT-518 | partial: Sprint 1 of 2 |

**Invariant.** Rule 2 is correct only while no id exists in two tables. Nothing enforces that.
RA-504d and RA-513g measure the dead `project_workflows` arm on the CI local D1, not in production.

**Tenancy (namespace map §8, R7).** A statement that "`project_workflows` assertions are never
tenant-scoped" became wrong at `0e04f506`. At `ebcf4557` the shared helper scopes through `JOIN users`
(`doc-register/ownership.ts:62-67`), and so does the RFI fragment (`comms/rfi-queries.ts:51-56`).
The 11 private `verifyProjectOwnership` copies are still user-only (namespace map §6). Both are true.
(EBATT-781: the RFI fragment now lives in `comms/project-gate.ts` and reads `project_contexts`, which
carries its own `tenant_id`; the five comms routes dropped their copies, so 6 private copies remain.)

## Decision 2: consequences are classified by shape, and the shape decides the remedy

The vocabulary is the namespace map's (§3), plus one shape it does not name: `UNSATISFIABLE`,
where every input fails because the check and a later write in the same request assert different namespaces.

| Shape | What the user sees | Exhibit | Remedy class | Status |
|---|---|---|---|---|
| `403` | a legitimate owner refused | `src/app/api/v1/design-package/[packageId]/complete/route.ts:33-44` (SQL `:40`, 403 `:73-76`) and `file/route.ts:34-45` | fix the check | unowned (H3); RA-525a |
| `SILENT-EMPTY` | empty list or "not found" | `assembleProjectContext` → `getProjectSummary` (`ai/project-context.ts:59`, `:128-130`); `getPackagesByProject` at `src/app/projects/[id]/page.tsx:89` | fix the key | RA-512h and H4 (summary); card unowned, not in H1–H11 |
| `WRONG-ANSWER` | a plausible answer about the caller's *other* project | `compileDesignPackage` → `getActiveWorkflow` (`ai/tools/package-tools.ts:145-160`; `project-workflow/queries.ts:65-76`) | fix the read | not an authz defect; unowned (H5); RA-525e |
| `UNSATISFIABLE` | every input fails | `src/app/api/v1/design-package/[packageId]/file/route.ts` (check `:105` vs write `design-package/auto-file.ts:57-64` → FK `0068:51`); ADR-0010 Decision 3 | needs a namespace decision | handed on (H1, H3); RA-525a/c/d |
| `RESILIENT` | correct either way | `getPackageOwnerUserId` (`design-package/package-queries.ts:155-171`), the `/design-packages/[packageId]` page gate | none | RA-525b |

**`/file` in detail.** A `project_contexts`-keyed package fails the private check (`:105`) and gets 403
(`:107-110`). A `project_workflows`-keyed package passes it, the route moves the package to
`GENERATING` (`:150-152`), `registerGeneratedDocument` (`:157-168`) uploads to R2 (`auto-file.ts:49-54`)
and calls `createDocInRegister` with the same `pkg.projectId` (`auto-file.ts:57-64`), whose INSERT
(`doc-register/queries.ts:165`) hits the `project_contexts` FK. D1 enforces FKs (`0055:16`). The
failure surfaces as a 500 (`file/route.ts:182-188`). `getNextDocNumber` does not rescue it (`doc-register/queries.ts:117`).

**`WRONG-ANSWER` is the dangerous shape: it is the only one that returns data.** `getActiveWorkflow(db,
userId)` binds only the user and returns the most recent non-complete `project_workflows` row. That row
belongs to the caller, so the read is ownership-clean (P13 will list it so), but it is about the
caller's other project in the other namespace. Ownership-clean is not namespace-correct.

**Chronology.** The design-package routes are the original filing path, not a later fix:

| Commit | Date | Event |
|---|---|---|
| `d62edc9a` | 2026-04-07 | EBATT-061 Sprint 2 creates `/file` and `/complete`. `doc_register.project_id` then targets `project_workflows` (`0019_doc-register.sql:17`), so check and write agree |
| `54be0ce4` | 2026-04-21 | EBATT-214 Sprint 2 adds `0030`, re-pointing `doc_register` to `project_contexts` (`0030:78`). From here `/file` is `UNSATISFIABLE` |
| `0b94c2a7` | 2026-07-20 | EBATT-332 Sprint 3 makes `getPackageOwnerUserId` resolve both namespaces and leaves both routes on their private copy, though they import from the same module (`file/route.ts:13`, `complete/route.ts:11-16`) |

A migration moved an FK without revisiting its writers, and the divergence survived a remediation
in the same module three months later. Recording alone did not stop that, which is why Consequences
ties each recorded site to a runtime leg.

**One writer.** `INSERT INTO design_packages` appears once in `src/` (`package-queries.ts:57`, in
`createDesignPackage`). Its only caller files `projectId: workflow.id`
(`src/app/api/v1/design-package/data/route.ts:159-166`). The canonical package model is
`src/lib/packages/*` over `doc_register` (`package-tools.ts:128-133`). So `PackagesIndexCard`
(mounted `src/components/projects/workspace/PackageBuilderPanel.tsx:125`, fed at
`src/app/projects/[id]/ProjectPageClient.tsx:116`) cannot list any package that code at `ebcf4557`
produces. Whether production holds `project_contexts`-keyed rows from earlier code is UNVERIFIED.

The operator relay called these routes "the newer ones written to fix the legacy path"; the chronology
above shows they are the original path, and its point (a remediation missed them) stands.

## Decision 3: what this programme does not do, and what it hands on

Not done: unify the namespaces, migrate ids, add a bridge column, add a cross-table fallback, fix any
site above, or relabel any tool parameter.

| # | Handed on | Site | From |
|---|---|---|---|
| H1 | versionId↔transmittal and RFI-link version consistency: unsatisfiable across disjoint spaces | `comms/transmittal-authz.ts`; `rfi_links` (`0021:20`) | ADR-0010 D3; EBATT-514 SPEC §2.4 |
| H2 | `transmittals` / `rfis` FK target: both lanes refuse nearly every real user. **Resolved 2026-11-23 by EBATT-781:** both FKs repointed to `project_contexts` (`migrations/0106_rfis-transmittals-project-contexts-fk.sql`) and the comms gate asserts `project_contexts` (`comms/project-gate.ts`) | `0020:52`, `0021:15` | ADR-0010 open item; EBATT-514 SPEC §9.3 |
| H3 | design-package `/file` (UNSATISFIABLE) and `/complete` (403); not touched by EBATT-781 (out of scope, PRD Q7), still handed on | `src/app/api/v1/design-package/[packageId]/*/route.ts` | this ADR |
| H4 | `getProjectSummary` for `project_contexts` ids is a product change; replace the gate, do not relax `!workflowRow` | `ai/project-context.ts:45-50` | EBATT-512 SPEC §2.3 option (c) |
| H5 | `compileDesignPackage` WRONG-ANSWER; **resolved 2026-10-01 by EBATT-551 (ADR-032): the tool, its deep links and its chat card are removed** (originally "full removal deferred to P19") | `ai/tools/package-tools.ts:132` | this ADR |
| H6 | polymorphic `threads.project_id`; manual settle path assumes `project_contexts` | `0055`; `comms/thread-queries.ts:244-246` | EBATT-505 SPEC §2 |
| H7 | 6 private `verifyProjectOwnership` copies, all user-only: 2 on `project_workflows` (design-package `/complete`, `/file`) and 4 on `project_contexts` (doc-register routes); EBATT-781 removed the five comms copies (was 11) | namespace map §6 | EBATT-499 SPEC §2.3 |
| H8 | `respondToRfi` id-only auto-transition; respond route 404-vs-403 split | `comms/rfi-queries.ts:359` (auto-transition `:395`); `src/app/api/v1/rfis/[id]/respond/route.ts` | EBATT-523 SPEC §9.3 (Sprint 1 of 3 landed; this is not in it) |
| H9 | when EBATT-518 Sprint 2 wires the route: chat `workflowId` is a `project_workflows` id, not a 0006 `workflows` id | `src/app/api/v1/ai/chat/route.ts`; `ai/chat-lane-gate.ts:44` | EBATT-518 SPEC §9 (gate landed, route not wired) |
| H10 | design-package routes disclose existence (404) and terminal status (409) before ownership | `file/route.ts:93-102`, `complete/route.ts:125-134` | this ADR |
| H11 | the tool label 'Project workflow ID' is on parameters that must be `project_contexts` ids, so the model cannot tell which id to pass | `doc-register-tools.ts:47`; `project-context-tools.ts:49`, `:96` | this ADR; EBATT-512 SPEC §2.3 |

## Consequences

- No code change, no migration. Reverting this ADR is the whole rollback.
- Evidence register. Each leg makes one claim here falsifiable. The EBATT-525 legs run from
  `scripts/verify-ebatt-525-namespace-divergence-runtime.ts` via
  `.github/ra-legs/1050-ebatt-525-namespace-divergence-shapes-runtime.sh`:

| Leg | Claim it makes falsifiable |
|---|---|
| RA-504d | no `doc_register` row lies outside `project_contexts` (the dead workflow arm, Decision 1) |
| RA-513g | every `revision_events.project_id` resolves in `project_contexts` |
| RA-512h | a `project_contexts` id yields no project summary (`SILENT-EMPTY`) |
| RA-525a | `/complete` refuses the owner of a `project_contexts`-keyed package with 403 `authorization_error` (`403`) |
| RA-525b | `/design-packages/[packageId]` admits that owner and gives a same-tenant non-owner `notFound()` (`RESILIENT`) |
| RA-525c | `/complete` admits the owner of a `project_workflows`-keyed package (200) and refuses a non-owner (check half of `UNSATISFIABLE`) |
| RA-525d | local D1 `doc_register` rejects a `project_workflows` id with an FK failure and accepts the same row keyed to `project_contexts` (write half of `UNSATISFIABLE`) |
| RA-525e | `getActiveWorkflow` binds only `userId` and returns a `project_workflows` row for a caller who owns a `project_contexts` project (query half of `WRONG-ANSWER`) |

- **Trip-wire protocol.** A fix to a recorded site turns its leg red. The fixing change updates the
  row here and inverts the leg in the same PR. Inverting a leg to match an updated record is not
  weakening a test; deleting it without editing this ADR is.
- Contradictions between upstream records, recorded and not reconciled:
  - **X1.** EBATT-514 SPEC §2.3 says `RaiseRfiModal` gets the register's `project_contexts` id; the
    namespace map §6 says `DocRegisterTable`'s only mount passes a `project_workflows` id. HEAD agrees
    with the map: `src/components/quotes/QuoteDetailClient.tsx:249` passes `workflowId` from `?workflow=` (`:84`).
  - **X2.** Plan Decision point 2(b) has P11 assert `project_workflows`; `workflow-tools.ts:50` asserts
    `projects` (0006) via `verifyWorkflowProjectOwnership` (EBATT-508 SPEC §2.1).
  - **X3.** Plan P04 expects `getProjectSummary` to "start returning data once scoping is correct"; it is
    still not-found for every `project_contexts` id (EBATT-512 SPEC §2.3; RA-512h pins it).
  - **X4.** Any record saying `project_workflows` assertions are never tenant-scoped; namespace map §8 R7:
    the shared helper and the RFI fragment are tenant-scoped, the 6 remaining private copies (11 before EBATT-781) are not.

## Alternatives considered

- **Unify the namespaces now.** Rejected: PRD anti-goal 1; unification belongs to the workflow programme.
- **Record only the 403 sites.** Rejected: it misses `WRONG-ANSWER`, the one shape that returns data.
- **Append to the namespace map.** Rejected: it is pinned at `c793d89f` by its own D-511-2 and
  belongs to another programme.
- **Fold into ADR-0010.** Rejected: ADR-0010 is transmittal-scoped; this record spans twelve subsystems.

## References

- Migrations `0006`, `0014`, `0019`, `0020`, `0021`, `0023`, `0027`, `0030`, `0055`, `0068`.
- SPECs EBATT-499, EBATT-503, EBATT-504, EBATT-505, EBATT-506, EBATT-507, EBATT-508, EBATT-512,
  EBATT-513, EBATT-514; EBATT-518 and EBATT-523 (partially landed at `ebcf4557`); EBATT-525.
- `docs/adrs/ADR-0010-transmittal-project-namespace.md`; `docs/audits/project-context-namespace-map.md`.

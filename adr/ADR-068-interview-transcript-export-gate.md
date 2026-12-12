# ADR-068: One response route, two role floors — `admin` for the detail, `super_admin` for transcript exports

> **TL;DR** The response detail keeps its `admin` floor. `?format=csv` and `?format=json`
> additionally require `super_admin` before the loader runs; the console always prints the role
> note. The transcript export lives on the response detail, not on the cohort export.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-03 |
| **Domain** | Interviews / Operator authorisation / Evidence export |
| **Decision-makers** | EBATT-868 spec (v2.0-schema-first, programme `ai-interviewer-redesign-s2` item `AIR_S8`; operator amendment A1) |
| **Companion documents** | [ADR-061](ADR-061-interview-capture-answer-store-and-cohort-gate.md), [ADR-064](ADR-064-interview-artefact-upload.md), [ADR-067](ADR-067-interview-retention-sweep.md), `docs/agent-comms/EBATT-868/SPEC.md`, `docs/plans/EBATT-868-implementation-plan.md` |

## Context

Before EBATT-868 an operator `admin` could read a response and its transcript one response at a
time through `GET /api/v1/admin/interviews/responses/{id}`; the route had one `admin` floor and
returned the narrow 0101 message columns. EBATT-868 widens that read with migration 0113's
`question_id` and `kind` and adds the first transcript export for one response, as `?format=csv`
and `?format=json`.

Every existing interview export already requires `super_admin`:
`GET /api/v1/admin/interviews/export` gates the cohort export with
`requirePlatformRole(session.context, "super_admin")` (EBATT-726 A1, A3). Operator amendment A1 to
EBATT-868 made the new transcript export follow that model while leaving the default detail usable
by an `admin`.

The transcript is free-text evidence about a respondent. A per-response read and a downloaded file
are different surfaces even when they carry the same text: the export leaves the console and is the
kind of bulk evidence artefact the cohort export was gated for. The export belongs on the response
detail because the cohort export is deliberately one row per answer and excludes the transcript
(EBATT-726 A12); a message needs its own row to carry its `questionId` and `kind`. The detail route
already has the session resolution, the `admin` floor, the `response_not_found` 404 and the whole
transcript in memory (EBATT-868 A7).

## Decision

1. **Keep one route and two floors.** `src/app/api/v1/admin/interviews/responses/[id]/route.ts`
   keeps `requirePlatformRole(session.context, "admin")` for the default detail. After the strict
   `format` query parses, `csv` and `json` additionally call
   `requirePlatformRole(session.context, "super_admin")` and refuse with the shipped
   `authorization_error` envelope (403). `?format=detail` and no `format` never take that branch.
2. **Gate before the loader.** The `super_admin` check runs before `getResponseDetail`, so a
   refused admin never causes the seven-query read. An unknown `format` is the existing 400
   `invalid_query`; a missing id is still the 404 `response_not_found` after the loader.
3. **Reuse the shipped serialisers.** The CSV body comes from `transcript-export.ts` through
   `csvDocument` and `csvAttachment` (RFC 4180 quoting, formula neutralisation, private no-store
   attachment). The JSON body is `apiSuccess({ columns, rows, rowCount })` with the no-store
   envelope. Both emit exactly one audit line carrying only the event, request id, operator user id,
   response id, format and row count.
4. **The server is the gate; the UI states it.** `TranscriptView` always renders the two download
   links and the note `Downloads need the super_admin role.` No role prop is added, so the
   component cannot drift from the server's decision.
5. **Nothing else changes.** The default detail's byte-shape, the cohort export, the cohort
   authorisation model and `package.json` are untouched.

The gate governs the bulk export, not read access. An `admin` can still read the same transcript
through the default detail; that is the spec's explicit design, not a defect.

## Consequences

**Positive.** The export follows the established interview-export authorisation model, so operators
have one rule to remember. Admins keep their existing per-response workflow without a new route or
a second loader. The CSV has one writer and the same quoting and formula neutralisation as the
cohort export. Both formats produce one auditable line of ids and a count.

**Negative.** The gate does not reduce who can read a transcript's content, because the default
detail already returns it to an `admin`. The UI shows links an `admin` cannot use (mitigated by the
always-visible note and the 403). `super_admin` accounts become the only route to an exported file,
which can bottleneck a team that does not issue that role. The export is audited; ordinary detail
reads are not.

**Deferred.** A capability-based check (the C1–C8 capability model) instead of a platform-role
floor; per-tenant export policy; streaming or very large exports; audit of detail reads; and a
download path for a response's artefact files.

## Alternatives Considered

- **A separate transcript-export route.** Duplicates session resolution, the `format` schema, the
  404 handling and the loader call, and adds another admin surface to audit. Rejected.
- **Require `super_admin` for the whole response route.** Breaks the existing per-response workflow
  for admins and contradicts A1's instruction to keep the `admin` floor. Rejected.
- **Let `admin` export too.** Inconsistent with the existing cohort export's `super_admin` floor and
  widens bulk evidence download without an operator decision. Rejected.
- **Export in the browser from the detail payload.** No server audit line, depends on the browser's
  file APIs and response size, and moves the decision out of the server. Rejected.
- **Gate on an interview-export capability.** No such capability exists in the C1–C8 model today;
  adding one is a larger authorisation change and is deferred.

## References

- Spec: `docs/agent-comms/EBATT-868/SPEC.md` (A1, A2, A3, A7)
- Plan: `docs/plans/EBATT-868-implementation-plan.md`
- EBATT-726 spec, A1/A3 (cohort export authorisation) and A12 (one row per answer)
- `src/app/api/v1/admin/interviews/responses/[id]/route.ts`
- `src/app/api/v1/admin/interviews/export/route.ts`
- `src/lib/interviews/transcript-export.ts`, `src/lib/interviews/export-csv.ts`
- `src/components/admin-interviews/TranscriptView.tsx`
- `.github/ra-legs/4270-ebatt-868-transcript-console.sh` and
  `scripts/verify-interview-transcript-console.ts` (RA-868a–d)

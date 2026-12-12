/**
 * EBATT-224 Sprint 4 — Audit-export regression for quote/clarification rows
 * (FR-quote-6).
 *
 * Acceptance matrix per SPEC §5 Sprint 4 row 4 (5 cases):
 *   1. Audit CSV includes QUOTE_RFQ rows.
 *   2. Audit CSV includes QUOTE_RESPONSE rows.
 *   3. Audit CSV includes VENDOR_CLARIFICATION rows.
 *   4. Integrity hashes (event_hash) present on each row.
 *   5. Rows ordered by created_at.
 *
 * STATUS: SKIPPED — accepted deviation per SPEC §11 fallback ("Known
 * Unknowns").
 *
 * Why skipped: SPEC §1.4 + §2.7 reference an existing
 * `/api/v1/projects/[id]/audit-export` route attributed to "EBATT-217
 * §FR-close-2", but that route is not present in the codebase. The only
 * extant references are aspirational:
 *
 *   - `src/__tests__/auth/recipient-guard.test.ts` lists
 *     `GET  /api/v1/projects/[id]/audit-export` in PROTECTED_ROUTES as a
 *     route that "receives the helper as a one-line insertion in
 *     Sprints 2/4/6/7" (i.e., not yet built).
 *   - The closest doc_register-touching CSV exporters
 *     (`src/lib/comms/register-export.ts`) export `transmittals`, `rfis`,
 *     and a chronological `messages` log — none scan `doc_register`.
 *
 * Authoring the route here is explicitly out of EBATT-224 Sprint 4 scope
 * (Sprint 4's two work items per SPEC §5 are filter-pills + this regression
 * test). Per the planner handoff and SPEC §11 fallback, the test file is
 * checked in skipped with this TODO so reviewer/tester see the gap and the
 * follow-up can land alongside the audit-export route itself.
 *
 * TODO(post-EBATT-224): When `GET /api/v1/projects/[id]/audit-export` is
 * implemented (likely in EBATT-217 follow-up or a successor spec):
 *   - Replace `describe.skip` with `describe`.
 *   - Seed a project + 1× QUOTE_RFQ, 1× QUOTE_RESPONSE, 1× VENDOR_CLARIFICATION
 *     doc_register rows (each with a corresponding revision_events row
 *     carrying event_hash).
 *   - GET the route, parse CSV, assert presence of all 3 doc_types, presence
 *     of integrity hashes, and ordering by created_at.
 */
import { describe, it, expect } from "vitest";

describe.skip("Audit-export CSV includes quote/clarification rows (EBATT-224 Sprint 4 FR-quote-6)", () => {
  it("[1] CSV includes QUOTE_RFQ rows", () => {
    expect(true).toBe(true);
  });

  it("[2] CSV includes QUOTE_RESPONSE rows", () => {
    expect(true).toBe(true);
  });

  it("[3] CSV includes VENDOR_CLARIFICATION rows", () => {
    expect(true).toBe(true);
  });

  it("[4] integrity hashes (event_hash) present on each row", () => {
    expect(true).toBe(true);
  });

  it("[5] rows ordered by created_at ASC", () => {
    expect(true).toBe(true);
  });
});

/**
 * Pre-issue QA checklist for Design Studio drawing issuance (EBATT-255 Sprint 4).
 *
 * Pure, dependency-free gate run before a drawing set is issued: it asserts the
 * title block is complete, there are zero unwaived clearance/safety violations,
 * the battery topology is not stale relative to the layout, and a ventilation
 * result is present. Every failed check contributes one `{ check, fixHref }`
 * entry so the chat UI can deep-link the user straight to the fix surface.
 *
 * Implemented verbatim from the spec §5 Sprint-4 key function — no I/O, no
 * imports, so it is trivially unit-testable and safe to call from the
 * `generateDrawingSet` AI tool.
 */
export interface PreIssueQaInput {
  titleBlockComplete: boolean;
  unwaivedViolationCount: number;
  topologyStale: boolean;
  ventilationResultPresent: boolean;
}

export interface PreIssueQaResult {
  pass: boolean;
  failures: Array<{ check: string; fixHref: string }>;
}

export function runPreIssueQa(i: PreIssueQaInput): PreIssueQaResult {
  const failures: PreIssueQaResult["failures"] = [];
  if (!i.titleBlockComplete)
    failures.push({ check: "Title block incomplete", fixHref: "/design-studio?panel=output" });
  if (i.unwaivedViolationCount > 0)
    failures.push({
      check: `${i.unwaivedViolationCount} unwaived violation(s)`,
      fixHref: "/design-studio",
    });
  if (i.topologyStale)
    failures.push({ check: "Battery topology stale", fixHref: "/design-studio?resync=topology" });
  if (!i.ventilationResultPresent)
    failures.push({ check: "Ventilation result missing", fixHref: "/design-studio?panel=safety" });
  return { pass: failures.length === 0, failures };
}

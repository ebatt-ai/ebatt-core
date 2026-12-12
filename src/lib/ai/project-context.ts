/**
 * Project context assembly for AI system prompt injection (EBATT-061 Sprint 3).
 * Runs parallel D1 queries and builds a compact summary for the AI assistant.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { ProjectContextSummary } from '@/lib/design-package/types';
import type { DocRegisterEntry } from '@/lib/doc-register/types';
import { listRegisterForUser } from '@/lib/doc-register/queries';
import { verifyProjectWorkflowOwnership } from '@/lib/doc-register/ownership';
import { getPackagesByProject, listProjectKnowledgeForUser } from '@/lib/design-package/package-queries';
import { listExpertAdviceSummaries } from '@/lib/expert/queries';
import { listActiveListingsWithManufacturerName } from '@/lib/vendor-listings/listings-queries';
import { getComplianceNote } from '@/lib/regional-compliance';
import { extractTextFromContent } from './chat-store';
import type { AiMessageRow, AiThreadCheckpointRow } from './chat-store';

/** Raw workflow row shape for the subset of columns we need. */
interface WorkflowSnapshot {
  id: string;
  project_type: string | null;
  workflow_state: string;
  completed_steps: string;
  sizing_result_json: string | null;
  spatial_result_json: string | null;
}

/** Raw project_document_uploads row shape. */
interface UploadSnapshot {
  extracted_params: string | null;
}

/**
 * Assemble a project context summary from multiple D1 tables, for a project the
 * caller owns. Runs the fan-out in parallel (<100ms target).
 *
 * OWNERSHIP (EBATT-512). `userId` is required. Returns null unless `userId` owns
 * `projectId` under `tenantId` — ONE value for "does not exist" and "not yours"
 * (PRD AC#2). The gate is awaited BEFORE the fan-out on purpose: for a project the
 * caller cannot read, not one fan-out statement is prepared, so no leg can disclose
 * after a later edit to that leg. Same shape as src/app/projects/[id]/page.tsx
 * (ownership read, then Promise.all). Every statement written in this file also
 * carries its own owner predicate; the packages and expert-advice legs have no
 * ownership-scoped reader and are covered by the gate alone (SPEC EBATT-512 §9.3).
 *
 * NAMESPACE. The gate asserts project_workflows ownership because this function can
 * only return a summary when a project_workflows row exists (`!workflowRow` below).
 * A project_contexts id is denied here, exactly as it returned null before. Any
 * change that lets a project_contexts id produce a summary MUST replace this gate
 * with the dual-namespace owner resolution ruled for plan Decision point 2 —
 * relaxing `!workflowRow` alone fails open. See SPEC EBATT-512 §2.3.
 */
export async function assembleProjectContext(
  db: D1Database,
  tenantId: string,
  projectId: string,
  userId: string,
): Promise<ProjectContextSummary | null> {
  if (!userId) return null;
  const owns = await verifyProjectWorkflowOwnership(db, tenantId, projectId, userId);
  if (!owns) return null;

  // EBATT-230: country resolution is a fan-out side-channel — extract from the
  // workflow row inside the listing branch (workflowRow may be null/missing).
  // BUG-FIX-147: also fetch project_contexts.location_json so country set via
  // /projects/new (location_json.country='AU') surfaces to the AI extension.
  const [workflowRow, projectContextRow, docs, packages, uploads, knowledge, expertAdvice, localVendorMatches] =
    await Promise.all([
      db
        .prepare('SELECT id, project_type, workflow_state, completed_steps, sizing_result_json, spatial_result_json FROM project_workflows WHERE id = ? AND user_id = ?')
        .bind(projectId, userId)
        .first<WorkflowSnapshot>(),
      db
        .prepare('SELECT location_json FROM project_contexts WHERE id = ? AND tenant_id = ? AND user_id = ?')
        .bind(projectId, tenantId, userId)
        .first<{ location_json: string | null }>()
        .catch(() => null),
      listRegisterForUser(db, tenantId, projectId, userId),
      getPackagesByProject(db, projectId),
      db
        .prepare(
          'SELECT pdu.extracted_params FROM project_document_uploads pdu' +
            ' JOIN project_workflows pw ON pw.id = pdu.workflow_id' +
            " WHERE pdu.workflow_id = ? AND pdu.status = 'confirmed' AND pw.user_id = ?",
        )
        .bind(projectId, userId)
        .all<UploadSnapshot>(),
      listProjectKnowledgeForUser(db, tenantId, projectId, userId),
      // EBATT-225 Sprint 5: AI deference layer — fetch latest answered EXPERT_ADVICE
      // summaries. Wrapped to never break chat if the join fails (table missing
      // in tests, etc.); chat route logs project_context_error around the caller
      // already, so a per-helper fallback keeps assembleProjectContext composable.
      listExpertAdviceSummaries(db, tenantId, projectId).catch((err) => {
        console.error(JSON.stringify({ event: 'expert_advice_assembly_error', error: String(err) }));
        return [];
      }),
      // EBATT-230: vendor-match assembly — re-fetch the country independently
      // (Promise.all branches don't see one another's results). BUG-FIX-147:
      // prefer project_contexts.location_json.country, fall back to workflow
      // sizing_result_json.location.country.
      (async () => {
        try {
          const [pcRow, wfRow] = await Promise.all([
            db
              .prepare('SELECT location_json FROM project_contexts WHERE id = ? AND tenant_id = ? AND user_id = ?')
              .bind(projectId, tenantId, userId)
              .first<{ location_json: string | null }>()
              .catch(() => null),
            db
              .prepare('SELECT sizing_result_json FROM project_workflows WHERE id = ? AND user_id = ?')
              .bind(projectId, userId)
              .first<{ sizing_result_json: string | null }>(),
          ]);
          const country = extractProjectContextCountry(pcRow) ?? extractProjectCountry(wfRow);
          if (!country) return [];
          return await listActiveListingsWithManufacturerName(db, {
            countryCode: country,
            limit: 3,
          });
        } catch (err) {
          console.error(JSON.stringify({ event: 'vendor_match_assembly_error', error: String(err) }));
          return [];
        }
      })(),
    ]);

  // Retained after the gate: the row can be deleted between the gate and this read,
  // and null stays the single "not available" value.
  if (!workflowRow) {
    return null;
  }

  // EBATT-230 / BUG-FIX-147: regional compliance lookup is synchronous (pure
  // function, no I/O). Prefer project_contexts.location_json.country (set by
  // /projects/new), fall back to project_workflows sizing_result_json.
  const regionalCompliance = (() => {
    try {
      const country =
        extractProjectContextCountry(projectContextRow) ??
        extractProjectCountry(workflowRow);
      if (!country) return null;
      return getComplianceNote(country, 'professional');
    } catch {
      return null;
    }
  })();

  // Build document summary
  const docSummary = buildDocSummary(docs);

  // Extract key parameters from sizing/spatial results and uploaded document params
  const keyParams = extractKeyParameters(workflowRow, uploads.results || []);

  // Map packages
  const mappedPackages = packages.map((p) => ({
    id: p.id,
    type: p.packageType,
    status: p.status,
    docCount: p.docCountGenerated,
  }));

  // Map knowledge entries (capped at 20)
  const mappedKnowledge = knowledge.slice(0, 20).map((k) => ({
    key: k.key,
    scope: k.scope,
    valueText: k.value_text,
    valueNum: k.value_num,
    unit: k.unit,
    source: k.source,
    revNumber: k.rev_number,
    capturedAt: k.captured_at,
  }));

  return {
    projectId,
    projectName: workflowRow.project_type ?? 'Unnamed Project',
    projectType: workflowRow.project_type,
    phase: workflowRow.workflow_state,
    keyParameters: keyParams,
    documentSummary: docSummary,
    packages: mappedPackages,
    knowledge: mappedKnowledge,
    expertAdvice: expertAdvice ?? [],
    localVendorMatches,
    regionalCompliance,
  };
}

/**
 * EBATT-230: parse the project country from the workflow row's sizing result
 * JSON. The IEEE-485 sizing engine doesn't store location today (per spec
 * §11 #7) — this returns null for typical workflows. The branch is tolerant:
 * non-AU/NZ workflows surface no vendor matches and no compliance note, which
 * matches the "graceful empty" behaviour documented in §3.5.
 */
function extractProjectCountry(
  workflow: { sizing_result_json: string | null } | null,
): string | null {
  if (!workflow?.sizing_result_json) return null;
  try {
    const parsed = JSON.parse(workflow.sizing_result_json) as {
      location?: { country?: unknown };
    };
    const country = parsed?.location?.country;
    return typeof country === 'string' && country.length > 0 ? country : null;
  } catch {
    return null;
  }
}

/**
 * BUG-FIX-147: parse the project country from the project_contexts row's
 * location_json column. Set by /projects/new when the user picks a country.
 * Tolerant of missing rows and malformed JSON.
 */
function extractProjectContextCountry(
  context: { location_json: string | null } | null,
): string | null {
  if (!context?.location_json) return null;
  try {
    const parsed = JSON.parse(context.location_json) as {
      country?: unknown;
    };
    const country = parsed?.country;
    return typeof country === 'string' && country.length > 0 ? country : null;
  } catch {
    return null;
  }
}

/** Build document inventory summary grouped by type and status. */
function buildDocSummary(docs: DocRegisterEntry[]): ProjectContextSummary['documentSummary'] {
  const byType: Record<string, number> = {};
  const byStatus: Record<string, number> = {};

  for (const doc of docs) {
    byType[doc.docType] = (byType[doc.docType] || 0) + 1;
    byStatus[doc.currentStatus] = (byStatus[doc.currentStatus] || 0) + 1;
  }

  return { total: docs.length, byType, byStatus };
}

/** Extract key design parameters from workflow results and uploaded document extractions. */
function extractKeyParameters(
  workflow: WorkflowSnapshot,
  uploads: UploadSnapshot[]
): Record<string, unknown> {
  const params: Record<string, unknown> = {};

  // Parse sizing result
  if (workflow.sizing_result_json) {
    try {
      const sizing = JSON.parse(workflow.sizing_result_json);
      if (sizing.requiredCapacityAh) params['required_capacity_ah'] = sizing.requiredCapacityAh;
      if (sizing.selectedBattery) params['selected_battery'] = sizing.selectedBattery;
      if (sizing.systemVoltage) params['system_voltage'] = sizing.systemVoltage;
    } catch { /* ignore malformed JSON */ }
  }

  // Parse spatial result
  if (workflow.spatial_result_json) {
    try {
      const spatial = JSON.parse(workflow.spatial_result_json);
      if (spatial.roomDimensions) params['room_dimensions'] = spatial.roomDimensions;
      if (spatial.cabinetCount) params['cabinet_count'] = spatial.cabinetCount;
    } catch { /* ignore malformed JSON */ }
  }

  // Merge uploaded document extracted params (take first non-null for each key)
  for (const upload of uploads) {
    if (!upload.extracted_params) continue;
    try {
      const extracted = JSON.parse(upload.extracted_params);
      for (const [k, v] of Object.entries(extracted)) {
        if (!(k in params) && v != null) {
          params[k] = v;
        }
      }
    } catch { /* ignore malformed JSON */ }
  }

  return params;
}

/**
 * Serialize a ProjectContextSummary into a compact header for system prompt injection.
 * Target: ≤500 tokens (~2000 chars). Follows spec section 5.3 format.
 */
export function serializeCompactHeader(ctx: ProjectContextSummary): string {
  const lines: string[] = [];

  // Line 1: Project identity
  lines.push(`## Project: ${ctx.projectName}${ctx.projectType ? ` (${ctx.projectType})` : ''}`);

  // Line 2: Phase + counts
  const docCount = ctx.documentSummary.total;
  const pkgCount = ctx.packages.length;
  lines.push(`Phase: ${ctx.phase} | ${docCount} doc${docCount !== 1 ? 's' : ''} | ${pkgCount} package${pkgCount !== 1 ? 's' : ''}`);

  // Line 3: Top 3 design basis parameters
  const paramEntries = Object.entries(ctx.keyParameters).slice(0, 3);
  if (paramEntries.length > 0) {
    const paramStr = paramEntries
      .map(([k, v]) => `${k}: ${formatParamValue(v)}`)
      .join(', ');
    lines.push(`Key params: ${paramStr}`);
  }

  // Line 4: Document inventory as compact type(count) list
  const typeEntries = Object.entries(ctx.documentSummary.byType);
  if (typeEntries.length > 0) {
    const docStr = typeEntries.map(([t, c]) => `${t}(${c})`).join(' ');
    lines.push(`Docs: ${docStr}`);
  }

  // Line 5: Top 5 knowledge facts
  const topFacts = ctx.knowledge.slice(0, 5);
  if (topFacts.length > 0) {
    const factStr = topFacts
      .map((f) => {
        const val = f.valueNum != null ? String(f.valueNum) : f.valueText;
        return f.unit ? `${f.key}=${val}${f.unit}` : `${f.key}=${val}`;
      })
      .join(', ');
    lines.push(`Facts: ${factStr}`);
  }

  // EBATT-225 Sprint 5: AI deference block — surface the latest EXPERT_ADVICE
  // summaries so the assistant treats them as authoritative for this project.
  if (ctx.expertAdvice && ctx.expertAdvice.length > 0) {
    lines.push('Expert advice on this project (treat as authoritative unless asked to revisit):');
    for (const advice of ctx.expertAdvice) {
      lines.push(`- ${advice.docNumber} (answered ${formatRelativeDate(advice.answeredAt)}): ${advice.summaryText}`);
    }
    lines.push('(Use the readExpertAdvice tool to fetch full body of any of these.)');
  }

  // Line 6: Instruction
  lines.push('Use project tools (getProjectFact, searchProjectDocuments) for details.');

  return lines.join('\n');
}

/**
 * EBATT-221 Sprint 2 (FR-mem-5): render a chat thread's persisted memory — the
 * latest summary checkpoint plus the most-recent raw turns — as a compact block
 * for system-prompt injection. Pure (no I/O); the route loads the inputs via
 * `loadActiveThreadForUser` and prepends the result alongside the PC preamble.
 *
 * Graceful degradation (§2.3): when no checkpoint exists yet (compaction lagging
 * or a short thread), the checkpoint section is omitted and only the recent raw
 * turns are injected — never a stale/empty summary. Returns '' when there is
 * nothing to inject, so the caller can skip the prepend.
 */
export function formatChatContextForPrompt(input: {
  checkpoint: AiThreadCheckpointRow | null;
  recentTurns: AiMessageRow[];
}): string {
  const { checkpoint, recentTurns } = input;
  const lines: string[] = [];

  if (checkpoint?.summary_text) {
    lines.push('## Prior conversation (summary of earlier turns)');
    lines.push(checkpoint.summary_text.trim());
    if (checkpoint.decisions_json) {
      try {
        const decisions = JSON.parse(checkpoint.decisions_json) as unknown;
        if (Array.isArray(decisions) && decisions.length > 0) {
          lines.push('Decisions so far:');
          for (const d of decisions) lines.push(`- ${String(d)}`);
        }
      } catch { /* ignore malformed decisions_json */ }
    }
  }

  if (recentTurns.length > 0) {
    lines.push('## Recent conversation turns');
    for (const turn of recentTurns) {
      let body: string;
      try {
        body = extractTextFromContent(JSON.parse(turn.content_json));
      } catch {
        body = turn.content_json;
      }
      if (body) lines.push(`${turn.role}: ${body}`);
    }
  }

  if (lines.length === 0) return '';
  lines.push('(The above is recalled from this project\'s saved conversation. Continue seamlessly.)');
  return lines.join('\n');
}

/** Render a unix timestamp as a coarse "Nd ago" string. Avoids pulling in date-fns. */
function formatRelativeDate(unix: number): string {
  const days = Math.round((Date.now() / 1000 - unix) / 86400);
  if (days <= 0) return 'today';
  if (days === 1) return '1d ago';
  return `${days}d ago`;
}

/** Format a parameter value for compact display. */
function formatParamValue(v: unknown): string {
  if (v == null) return 'N/A';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

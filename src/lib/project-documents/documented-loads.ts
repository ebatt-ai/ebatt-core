/**
 * EBATT-962 Sprint 5 (§4.8): the loads a project's filed documents state, read from the
 * uploads' extraction params, and the comparison against the saved profile.
 *
 * Pure apart from the one user-scoped D1 read. No `server-only` and no Node builtin, so the
 * §8.A probe and the project-held-inputs module keep a tsx-safe import graph.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { LoadProfile } from "@/lib/project-context/types";
import type { GuardVerdict } from "@/lib/ai/tools/held-input-model-facing";
import { exclusionsNote } from "@/lib/ai/tools/held-input-model-facing";
import { parseLoadSchedule } from "./load-bridge";

export interface DocumentedPeriod {
  label: string;
  startMinute: number;
  endMinute: number;
  amps: number;
  loadKw: number;
}

export interface DocumentedMomentaryLoad {
  label: string;
  loadKw: number;
  /** Absent when the document did not state it; never invented. */
  startMinute?: number;
  durationMinutes: number;
}

export interface DocumentedDutyCycle {
  voltageV: number | null;
  continuousLoadKw: number | null;
  periods: DocumentedPeriod[];
  momentary: DocumentedMomentaryLoad[];
}

export interface DocumentedLoadGap {
  label: string;
  startMinute: number;
  endMinute: number;
  expectedAmps: number;
  savedAmps: number;
}

/** A saved sequential profile step as the review reads it. */
type SavedStep = { durationMinutes: number; loadKw: number; label: string };

/** A documented load left out of a sizing because it starts beyond the discharge being sized (OD-2). */
export interface DocumentedLoadExclusion {
  label: string;
  startMinute: number;
  endMinute: number;
  reason: string;
}

/** The two halves of the review: loads the profile must carry, and loads outside it. */
export interface DocumentedLoadReview {
  gaps: DocumentedLoadGap[];
  excluded: DocumentedLoadExclusion[];
}

/** A finite positive number, else null. */
function positive(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

/** `value ÷ voltage × 1000` kW expressed as amps at `voltage`. */
const toAmps = (loadKw: number, voltageV: number): number => (loadKw * 1000) / voltageV;

// ADR-049: the upload must belong to the project's org as well as the user.
const DOCUMENTED_LOADS_SQL = `SELECT extracted_params FROM project_document_uploads
  WHERE project_id = ? AND user_id = ? AND status IN ('review','confirmed')
    AND project_document_uploads.org_id = (
      SELECT pc.org_id FROM project_contexts pc
       WHERE pc.id = project_document_uploads.project_id
    )`;

interface CycleAccumulator {
  voltageV: number | null;
  continuousLoadKw: number | null;
  periods: Map<string, DocumentedPeriod>;
  momentary: Map<string, DocumentedMomentaryLoad>;
}

/** Merges one row's extraction params into `acc`; a row without a stated voltage is skipped. */
function mergeRowParams(params: Record<string, unknown>, acc: CycleAccumulator): void {
  const rowVoltage = positive(params.systemVoltage);
  if (rowVoltage == null) return; // amps cannot become kW without the stated voltage
  if (acc.voltageV == null) acc.voltageV = rowVoltage;

  const stated = positive(params.totalContinuousLoad) ?? positive(params.totalLoadAmps);
  if (acc.continuousLoadKw == null && stated != null) acc.continuousLoadKw = (stated * rowVoltage) / 1000;

  if (typeof params.loadScheduleSummary === "string") {
    const parsed = parseLoadSchedule(params.loadScheduleSummary, rowVoltage);
    for (const step of parsed.status === "empty" ? [] : parsed.steps) {
      if (step.startMinute == null) continue;
      const period: DocumentedPeriod = {
        label: step.label,
        startMinute: step.startMinute,
        endMinute: step.startMinute + step.durationMinutes,
        amps: toAmps(step.loadKw, rowVoltage),
        loadKw: step.loadKw,
      };
      acc.periods.set(`${period.startMinute}|${period.endMinute}`, period);
    }
  }

  if (typeof params.loadSummary === "string") {
    const parsed = parseLoadSchedule(params.loadSummary, rowVoltage);
    for (const step of parsed.status === "empty" ? [] : parsed.steps) {
      if (step.kind === "continuous") continue; // a stated continuous entry is not a second event
      const entry: DocumentedMomentaryLoad = {
        label: step.label,
        loadKw: step.loadKw,
        durationMinutes: step.durationMinutes,
        ...(step.startMinute !== undefined ? { startMinute: step.startMinute } : {}),
      };
      acc.momentary.set(`${entry.label}|${entry.startMinute ?? ""}|${entry.durationMinutes}`, entry);
    }
  }
}

/** The longest documented period's continuous load, or null when there is no period. */
function longestPeriodLoadKw(periods: readonly DocumentedPeriod[], voltageV: number): number | null {
  if (periods.length === 0) return null;
  const longest = periods.reduce((a, b) =>
    b.endMinute - b.startMinute > a.endMinute - a.startMinute ? b : a,
  );
  return (longest.amps * voltageV) / 1000;
}

/**
 * Filed uploads' extraction params → the loads the document states. Null when none, when no
 * row states a voltage, or when the read fails (it catches its own error and logs).
 */
export async function loadDocumentedDutyCycle(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<DocumentedDutyCycle | null> {
  try {
    const result = await db
      .prepare(DOCUMENTED_LOADS_SQL)
      .bind(projectId, userId)
      .all<{ extracted_params: string | null }>();
    const rows = result.results ?? [];
    if (rows.length === 0) return null;

    const acc: CycleAccumulator = {
      voltageV: null, continuousLoadKw: null, periods: new Map(), momentary: new Map(),
    };
    for (const row of rows) {
      if (!row.extracted_params) continue;
      let params: Record<string, unknown>;
      try {
        params = JSON.parse(row.extracted_params) as Record<string, unknown>;
      } catch {
        continue; // an unparseable row is skipped
      }
      mergeRowParams(params, acc);
    }

    const { voltageV, periods, momentary } = acc;
    if (voltageV == null) return null;
    const periodList = [...periods.values()];
    const continuousLoadKw = acc.continuousLoadKw ?? longestPeriodLoadKw(periodList, voltageV);
    const momentaryList = [...momentary.values()];
    if (periodList.length === 0 && momentaryList.length === 0 && continuousLoadKw == null) return null;
    return { voltageV, continuousLoadKw, periods: periodList, momentary: momentaryList };
  } catch (error) {
    console.error(JSON.stringify({
      event: "documented_loads_read_error",
      projectId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return null;
  }
}

/**
 * The document-stated loads against the saved profile. Saved steps are laid end to end; a load
 * that starts at or beyond the discharge being sized is excluded (a shorter what-if is legitimate,
 * OD-2). A load that starts inside it and is not carried is a gap. No voltage, no saved step or no
 * documented cycle → neither. With no backup time, nothing is excluded (the EBATT-962 contract).
 */
export function documentedLoadReview(
  steps: readonly SavedStep[] | undefined,
  documented: DocumentedDutyCycle | null | undefined,
  backupMinutes?: number,
): DocumentedLoadReview {
  if (!steps?.length || !documented) return { gaps: [], excluded: [] };
  const voltage = documented.voltageV;
  if (voltage == null || voltage <= 0) return { gaps: [], excluded: [] };

  const windows: Array<{ from: number; to: number; step: SavedStep }> = [];
  let cursor = 0;
  for (const step of steps) {
    windows.push({ from: cursor, to: cursor + step.durationMinutes, step });
    cursor += step.durationMinutes;
  }
  const profileEnd = cursor;
  const horizon = backupMinutes != null && Number.isFinite(backupMinutes) && backupMinutes > 0
    ? Math.max(profileEnd, backupMinutes) : Infinity;
  const covering = (minute: number) => windows.find((w) => w.from <= minute && minute < w.to) ?? null;
  const gaps: DocumentedLoadGap[] = [];
  const excluded: DocumentedLoadExclusion[] = [];
  const exclude = (label: string, startMinute: number, endMinute: number): void => {
    const reason = `starts at ${startMinute} min, at or beyond the ${horizon}-minute discharge being sized; excluded from this sizing`;
    excluded.push({ label, startMinute, endMinute, reason });
  };

  for (const period of documented.periods) {
    if (period.startMinute >= horizon) { exclude(period.label, period.startMinute, period.endMinute); continue; }
    const window = covering(period.startMinute);
    const savedAmps = window == null ? 0 : toAmps(window.step.loadKw, voltage);
    if (savedAmps + 0.05 < period.amps) {
      gaps.push({ label: period.label, startMinute: period.startMinute, endMinute: period.endMinute, expectedAmps: period.amps, savedAmps });
    }
  }

  for (const event of documented.momentary) {
    if (event.startMinute === undefined) continue; // never invent a minute
    if (event.startMinute >= horizon) {
      exclude(event.label, event.startMinute, event.startMinute + event.durationMinutes); continue;
    }
    const window = covering(event.startMinute);
    if (window?.step.label.toLowerCase().includes(event.label.toLowerCase())) continue;
    const savedAmps = window == null ? 0 : toAmps(window.step.loadKw, voltage);
    const expectedAmps = toAmps((documented.continuousLoadKw ?? 0) + event.loadKw, voltage);
    if (savedAmps + 0.05 < expectedAmps * 0.99) {
      gaps.push({ label: event.label, startMinute: event.startMinute, endMinute: event.startMinute + event.durationMinutes, expectedAmps, savedAmps });
    }
  }
  return { gaps, excluded };
}

/** The gaps alone (the pre-EBATT-980 contract): no backup time, so nothing is excluded and every uncarried load is a gap. */
export function documentedLoadGaps(
  steps: readonly SavedStep[] | undefined,
  documented: DocumentedDutyCycle | null | undefined,
): DocumentedLoadGap[] {
  return documentedLoadReview(steps, documented).gaps;
}

/** EBATT-980: the refusal; `detail` is its user-facing text (the card shows it, the model gets `error`). */
export interface DocumentedLoadRefusal {
  needsInput: true;
  missing: ["documentedLoad"];
  error: string;
  detail: string;
}

/** The tool refusal for a profile that misses a document-stated load; null when nothing is missing. */
export function missingLoadsRefusal(gaps: readonly DocumentedLoadGap[]): DocumentedLoadRefusal | null {
  if (gaps.length === 0) return null;
  const list = gaps
    .map((g) =>
      `"${g.label}" — ${g.expectedAmps.toFixed(1)} A expected at ${g.startMinute}–${g.endMinute} min, ` +
      `${g.savedAmps.toFixed(1)} A saved (${(g.expectedAmps - g.savedAmps).toFixed(1)} A missing)`,
    )
    .join("; ");
  const detail = `The saved load profile is missing a load the document states: ${list}.`;
  return {
    needsInput: true,
    missing: ["documentedLoad"],
    error: `${detail} Ask the user to add it before sizing; do not size on an incomplete cycle.`,
    detail,
  };
}

/** The saved sequential load profile's steps, or null when the project holds none. */
export function profileSteps(profile: unknown): LoadProfile["steps"] | null {
  const saved = profile as LoadProfile | undefined;
  return saved?.steps?.length ? saved.steps : null;
}

/**
 * The `calculateIEEE485` held-input guard (EBATT-962 S5 / EBATT-980): a refusal for a saved profile
 * that misses an in-span document load, else notes naming the out-of-span loads, else null.
 */
export function calculateIeee485Guard(
  input: Record<string, unknown>,
  documented: DocumentedDutyCycle | null | undefined,
): GuardVerdict | null {
  const steps = input.loadProfileSteps as readonly SavedStep[] | undefined;
  const backup = typeof input.autonomyMinutes === "number" ? input.autonomyMinutes : undefined;
  const review = documentedLoadReview(steps, documented, backup);
  const refusal = missingLoadsRefusal(review.gaps);
  if (refusal != null) return { refusal };
  if (review.excluded.length === 0) return null;
  const profileEnd = steps?.reduce((n, s) => n + s.durationMinutes, 0) ?? 0;
  const discharge = Math.max(profileEnd, backup ?? 0);
  return {
    notes: {
      documentedLoadExclusions: review.excluded,
      projectBasisNote: exclusionsNote(review.excluded, discharge),
    },
  };
}

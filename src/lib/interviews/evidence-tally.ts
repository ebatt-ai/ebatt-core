/**
 * The evidence board (EBATT-721 Sprint 5, PRD §7.9, owner decision S-1, OD-40 (c), (d)): per
 * hypothesis, the responses and organisations per verdict, and the OD-35 counter. Both are derived
 * on every read from two statements; nothing is stored, so a withdrawal (IC_S7) recomputes them.
 * The counter changes no document; OD35_NOTE says the same wherever it is served, and nothing here
 * describes a hold as lifted, a hypothesis as confirmed, or S-1 or R-4 as settled.
 * A2 (binding, provisional): the writer refuses a verdict on an incomplete response, so the read
 * requires `r.status = 'complete'` too — the tally cannot count a row the writer would not write.
 * A3 (binding, wording provisional): counted = inProduct + operatorEntry.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { isBankGuideId } from "./content/question-bank";
import { guideGoalHypotheses } from "./content/question-tags";
import type { InterviewVerdictValue } from "./vocab";

export const OD35_GUIDES = ["A3", "A4"] as const;
export const OD35_TARGET = 2;
/** A3's exact sentence; test case 8 pins it verbatim. */
export const OD35_NOTE = "A tally of complete A3 or A4 responses that have a recorded confirming call, "
  + "or were entered by the operator, and a verdict for every goal hypothesis. It changes no document "
  + "and lifts no hold. Whether an in-product response counts toward OD-35, and lifting the hold, are "
  + "the owner's recorded decisions.";
export const UNNAMED_ORGANISATION = "(organisation not recorded)";

export interface VerdictTallyCell { responses: number; organisations: string[] }
export interface HypothesisTally {
  hypothesisId: string;
  supports: VerdictTallyCell;
  contradicts: VerdictTallyCell;
  noEvidence: VerdictTallyCell;
}
export interface Od35Counter {
  /** A3: `inProduct + operatorEntry`; the owner's tally under S-1. */
  counted: number;
  /** Counted through a recorded confirming call (a review row with `call_held_at` set). */
  inProduct: number;
  /** Counted only because the respondent's source is `operator_entry` (no call recorded). */
  operatorEntry: number;
  target: number;
  guides: readonly string[];
  responseIds: string[];
  distinctRespondents: number;
  note: string;
}
export interface EvidenceBoard { hypotheses: HypothesisTally[]; od35: Od35Counter }

export interface EvidenceVerdictRow {
  hypothesisId: string; verdict: InterviewVerdictValue; responseId: string; organisation: string | null;
}
export interface Od35CandidateRow {
  responseId: string; guideId: string; respondentId: string; source: string; callRecorded: number;
}

type CellField = "supports" | "contradicts" | "noEvidence";

const CELL: Readonly<Record<InterviewVerdictValue, CellField>> = {
  supports: "supports", contradicts: "contradicts", no_evidence: "noEvidence",
};

/** A2: only a complete response's verdicts reach the board (`r.status = 'complete'`). */
const VERDICT_ROWS_SQL = `SELECT v.hypothesis_id AS hypothesisId, v.verdict, v.response_id AS responseId,
       COALESCE(p.organisation_name, i.organisation_name) AS organisation
  FROM interview_verdicts v
  JOIN interview_responses r ON r.id = v.response_id
  JOIN interview_respondents p ON p.id = r.respondent_id
  LEFT JOIN interview_invitations i ON i.id = p.invitation_id
 WHERE r.kind = 'interview' AND r.status = 'complete' AND p.status = 'active'`;

const CANDIDATES_SQL = `SELECT r.id AS responseId, r.guide_id AS guideId, r.respondent_id AS respondentId,
       p.source,
       EXISTS (SELECT 1 FROM interview_reviews w
                WHERE w.response_id = r.id AND w.call_held_at IS NOT NULL) AS callRecorded
  FROM interview_responses r
  JOIN interview_respondents p ON p.id = r.respondent_id
  WHERE r.kind = 'interview' AND r.status = 'complete' AND p.status = 'active'
    AND r.guide_id IN (?1, ?2)`;

const emptyCell = (): VerdictTallyCell => ({ responses: 0, organisations: [] });

/** Per hypothesis and verdict: responses, and distinct organisations by trimmed lower-case name. */
export function tallyByHypothesis(rows: readonly EvidenceVerdictRow[]): HypothesisTally[] {
  const byId = new Map<string, HypothesisTally>();
  const seen = new Set<string>();
  for (const row of rows) {
    // The annotation is what makes the guard compile under `strict`: a Record lookup on the union
    // type is not `undefined`-typed, so `CELL[row.verdict] === undefined` is a TS2367 comparison.
    const field: CellField | undefined = CELL[row.verdict];
    if (field === undefined) continue;   // a value outside the vocabulary is not counted
    const tally = byId.get(row.hypothesisId) ?? {
      hypothesisId: row.hypothesisId, supports: emptyCell(), contradicts: emptyCell(), noEvidence: emptyCell(),
    };
    byId.set(row.hypothesisId, tally);
    tally[field].responses += 1;
    const label = row.organisation?.trim() || UNNAMED_ORGANISATION;
    const key = `${row.hypothesisId}|${row.verdict}|${label.toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      tally[field].organisations.push(label);
    }
  }
  return [...byId.values()].sort((a, b) =>
    a.hypothesisId.localeCompare(b.hypothesisId, "en", { numeric: true }));
}

/** S-1: complete A3/A4, a recorded call or an operator entry, and a verdict for every goal H-id. */
export function od35Counter(
  candidates: readonly Od35CandidateRow[], verdicts: readonly EvidenceVerdictRow[],
): Od35Counter {
  const recorded = new Map<string, Set<string>>();
  for (const verdict of verdicts) {
    const ids = recorded.get(verdict.responseId) ?? new Set<string>();
    ids.add(verdict.hypothesisId);
    recorded.set(verdict.responseId, ids);
  }
  const counted = candidates.filter((c) =>
    (Number(c.callRecorded) === 1 || c.source === "operator_entry")
    && isBankGuideId(c.guideId)
    && guideGoalHypotheses(c.guideId).every((h) => recorded.get(c.responseId)?.has(h) === true));
  // A3: the buckets are disjoint — a recorded call wins over the entry source — so the sum is
  // `counted` and a respondent the owner both called and typed up is counted once.
  const inProduct = counted.filter((c) => Number(c.callRecorded) === 1).length;
  return {
    counted: counted.length,
    inProduct,
    operatorEntry: counted.length - inProduct,
    target: OD35_TARGET, guides: OD35_GUIDES,
    responseIds: counted.map((c) => c.responseId),
    distinctRespondents: new Set(counted.map((c) => c.respondentId)).size,
    note: OD35_NOTE,
  };
}

/** Two statements, then pure functions. */
export async function loadEvidenceBoard(db: D1Database): Promise<EvidenceBoard> {
  const [verdicts, candidates] = await Promise.all([
    db.prepare(VERDICT_ROWS_SQL).all<EvidenceVerdictRow>(),
    db.prepare(CANDIDATES_SQL).bind(...OD35_GUIDES).all<Od35CandidateRow>(),
  ]);
  const verdictRows = verdicts.results ?? [];
  return {
    hypotheses: tallyByHypothesis(verdictRows),
    od35: od35Counter(candidates.results ?? [], verdictRows),
  };
}

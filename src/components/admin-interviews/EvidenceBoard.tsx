"use client";
/**
 * The evidence board (EBATT-730 Sprint 8, spec §3 step 5, amendments A3, A5, A13). Reads GET .../evidence
 * with a request counter: the OD-35 tally as "n of 2", its split, the server's note verbatim, and per
 * hypothesis the responses and organisations per verdict. Only a 2xx result is shown; a refusal shows
 * the server's message. The board is global across cohorts, so ConsoleClient mounts it once, unkeyed.
 * Nothing here says a hypothesis is confirmed or a hold is lifted: the tally changes no document.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { HypothesisTally, Od35Counter, VerdictTallyCell } from "../../../generated/types";
import {
  OD35_TARGET_REACHED_SENTENCE, evidenceRequest, od35Progress, sendOperatorRequest, type EvidenceResult,
} from "@/lib/interviews/operator-api";
import { buttonClassName, toneTextClassName } from "@/components/ui/control-classes";

/** A3's empty message: shown only for a 2xx board with no verdict. */
export const NO_VERDICTS_TEXT = "No verdicts recorded yet.";

interface EvidenceRead {
  data: EvidenceResult | null;
  error: string | null;
  loading: boolean;
  load: () => Promise<void>;
}

/** The board read (A3): a later read supersedes an earlier one's answer and hides the shown board. */
function useEvidence(): EvidenceRead {
  const [data, setData] = useState<EvidenceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestSeq = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const request = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setData(null);
    const call = await sendOperatorRequest<EvidenceResult>(evidenceRequest());
    if (request !== requestSeq.current) return;
    setLoading(false);
    if (call.ok) {
      setData(call.result);
    } else {
      setError(call.message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, load };
}

/** A3's split: two disjoint buckets that sum to the tally, and the respondents behind it. */
function splitText(od35: Od35Counter): string {
  return `${od35.inProduct} counted through a recorded confirming call, `
    + `${od35.operatorEntry} through an operator entry; ${od35.distinctRespondents} distinct respondents.`;
}

/** The tally, its split and the server's note (A5: "OD-35 tally", the target sentence when reached). */
function TallyBlock({ od35 }: { od35: Od35Counter }): React.ReactElement {
  return (
    <div className="space-y-1">
      <p>
        {"OD-35 tally: "}
        <strong data-testid="od35-progress">{od35Progress(od35)}</strong>
        {` (guides ${od35.guides.join(" or ")})`}
      </p>
      <p className="text-sm">{splitText(od35)}</p>
      {od35.counted >= od35.target ? <p className="text-sm">{OD35_TARGET_REACHED_SENTENCE}</p> : null}
      <p className={`text-sm ${toneTextClassName("muted")}`}>{od35.note}</p>
    </div>
  );
}

/** One cell: the response count, then the organisations in parentheses when there are any. */
function cellText(cell: VerdictTallyCell): string {
  return cell.organisations.length === 0
    ? String(cell.responses)
    : `${cell.responses} (${cell.organisations.join(", ")})`;
}

function TallyTable({ hypotheses }: { hypotheses: readonly HypothesisTally[] }): React.ReactElement {
  return (
    <table className="w-full text-left text-sm">
      <thead className="text-ink-2">
        <tr>
          <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Hypothesis</th>
          <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Supports</th>
          <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Contradicts</th>
          <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">No evidence</th>
        </tr>
      </thead>
      <tbody>
        {hypotheses.map((row) => (
          <tr key={row.hypothesisId} className="border-b border-rim-hair">
            <th scope="row" className="border-b border-rim-hair px-2 py-2 text-left font-medium">{row.hypothesisId}</th>
            <td>{cellText(row.supports)}</td>
            <td>{cellText(row.contradicts)}</td>
            <td>{cellText(row.noEvidence)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function EvidenceBoard(): React.ReactElement {
  const { data, error, loading, load } = useEvidence();

  return (
    <section aria-labelledby="interview-console-evidence" className="space-y-3 rounded-sm border border-rim-hair bg-surface-raised p-4">
      <div className="flex items-center justify-between">
        <h2 id="interview-console-evidence" className="text-lg font-semibold">Evidence</h2>
        <button type="button" className={buttonClassName({ variant: "secondary", size: "sm" })} onClick={() => void load()}>Reload evidence</button>
      </div>
      {loading && error === null ? <p className={`text-sm ${toneTextClassName("muted")}`}>Reading the evidence…</p> : null}
      {error === null ? null : <p role="alert" className={`text-sm ${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>{error}</p>}
      {data === null ? null : <TallyBlock od35={data.od35} />}
      {data === null || data.hypotheses.length > 0 ? null : (
        <p className={`text-sm ${toneTextClassName("muted")}`}>{NO_VERDICTS_TEXT}</p>
      )}
      {data === null || data.hypotheses.length === 0 ? null : <TallyTable hypotheses={data.hypotheses} />}
    </section>
  );
}

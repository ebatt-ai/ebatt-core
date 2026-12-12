"use client";
/**
 * The interview console's response list (EBATT-730 Sprints 1-2, spec §3 steps 1-2, amendments A3, A4).
 * Reads GET .../responses for the cohort opened above (null: every cohort), narrowed by the guide and
 * status filters. A request counter drops a stale answer; a new read hides the old rows until its own
 * answer arrives (A3). Only a 2xx result is shown; a refusal shows the server's message. Open mounts
 * the response read below the table, keyed by id; the selection survives Reload and filter changes.
 * From Sprint 6 a save in the response read re-reads this list and keeps the selection (A4), and Open
 * on another row while a form there has unsaved edits first asks to discard them (A12).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { ResponseListFilter, ReviewResponseSummary } from "../../../generated/types";
import {
  ANSWER_SOURCE_LABELS, OPERATOR_RECORD_ROLE_NOTE, RESPONSE_STATUS_LABELS, listResponsesRequest,
  sendOperatorRequest, type ResponseListResult,
} from "@/lib/interviews/operator-api";
import {
  INTERVIEW_GUIDE_IDS, INTERVIEW_RESPONSE_STATUSES, type InterviewGuideId, type InterviewResponseStatus,
} from "@/lib/interviews/vocab";
import { localDateTimeText } from "@/lib/interviews/local-time";
import { buttonClassName, fieldClassName, toneTextClassName } from "@/components/ui/control-classes";
import ResponseDetail from "./ResponseDetail";

export interface ResponseListProps {
  /** The cohort opened in the cohort section, or null for every cohort. */
  cohortId: string | null;
  /** The page's literal super_admin check (page.tsx:59), passed through ConsoleClient as canWriteGate. */
  canRecord: boolean;
  /** The signed-in operator's user id, for the forms' attribution (A7). */
  viewerUserId: string;
}

/** A12 (PROVISIONAL wording, A13): asked before Open discards a form's unsaved edits. */
export const DISCARD_PROMPT = "Discard unsaved changes?";

interface ResponseListRead {
  data: ResponseListResult | null;
  error: string | null;
  loading: boolean;
  load: () => Promise<void>;
}

/** The filter the request carries: an empty choice sends no parameter. */
function listFilter(
  cohortId: string | null,
  guideId: InterviewGuideId | "",
  status: InterviewResponseStatus | "",
): ResponseListFilter {
  return {
    ...(cohortId === null ? {} : { cohortId }),
    ...(guideId === "" ? {} : { guideId }),
    ...(status === "" ? {} : { status }),
  };
}

/** The list read (A3): a later read supersedes an earlier one's answer and hides its rows. */
function useResponseList(
  cohortId: string | null,
  guideId: InterviewGuideId | "",
  status: InterviewResponseStatus | "",
): ResponseListRead {
  const [data, setData] = useState<ResponseListResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestSeq = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const request = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setData(null);
    const call = await sendOperatorRequest<ResponseListResult>(listResponsesRequest(listFilter(cohortId, guideId, status)));
    if (request !== requestSeq.current) return;
    setLoading(false);
    if (call.ok) {
      setData(call.result);
    } else {
      setError(call.message);
    }
  }, [cohortId, guideId, status]);

  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, load };
}

interface ResponseTableProps {
  page: ResponseListResult;
  selectedId: string | null;
  onOpen: (responseId: string) => void;
}

function ResponseRow({ row, selected, onOpen }: {
  row: ReviewResponseSummary;
  selected: boolean;
  onOpen: (responseId: string) => void;
}): React.ReactElement {
  return (
    <tr aria-current={selected ? "true" : undefined} className={selected ? "bg-surface-raised" : "border-b border-rim-hair"}>
      <td className="px-2 py-2">
        <time dateTime={row.startedAt}>{localDateTimeText(row.startedAt)}</time>
      </td>
      <td className="px-2 py-2">{row.bankVersion}</td>
      <td className="px-2 py-2">{RESPONSE_STATUS_LABELS[row.status]}</td>
      <td className="px-2 py-2">{ANSWER_SOURCE_LABELS[row.mode]}</td>
      <td className="px-2 py-2">{row.organisationName ?? "Not given"}</td>
      <td className="px-2 py-2">{row.answerCount}</td>
      <td className="px-2 py-2">{row.callRecorded ? "Yes" : "No"}</td>
      <td className="px-2 py-2">{row.verdictCount}</td>
      <td className="px-2 py-2">
        <button
          type="button"
          className={buttonClassName({ variant: "secondary", size: "sm" })}
          aria-label={`Open response ${row.id}`}
          onClick={() => onOpen(row.id)}
        >
          Open
        </button>
      </td>
    </tr>
  );
}

/** A3: the empty sentence renders only for a 2xx page with no row. */
function ResponseTable({ page, selectedId, onOpen }: ResponseTableProps): React.ReactElement {
  if (page.responses.length === 0) {
    return <p className={`mt-2 text-sm ${toneTextClassName("muted")}`}>No responses match.</p>;
  }
  return (
    <>
      {page.truncated ? (
        <p className="mt-2 text-sm">{`Showing the newest ${page.limit}; narrow the filters to see older responses.`}</p>
      ) : null}
      <table className="mt-2 w-full text-left text-sm">
        <thead className="text-ink-2">
          <tr>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Started</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Guide and set</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Status</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Mode</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Organisation</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Answers</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Call recorded</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium">Verdicts</th>
            <th scope="col" className="border-b border-rim-hair px-2 py-2 text-left font-medium"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          {page.responses.map((row) => (
            <ResponseRow key={row.id} row={row} selected={row.id === selectedId} onOpen={onOpen} />
          ))}
        </tbody>
      </table>
    </>
  );
}

interface FiltersProps {
  guideId: InterviewGuideId | "";
  status: InterviewResponseStatus | "";
  onGuide: (guideId: InterviewGuideId | "") => void;
  onStatus: (status: InterviewResponseStatus | "") => void;
}

/** The guide and status filters; "" is every guide or every status. */
function ResponseFilters({ guideId, status, onGuide, onStatus }: FiltersProps): React.ReactElement {
  return (
    <div className="mt-2 flex gap-4 text-sm">
      <label className="flex flex-col gap-1 text-ink-2">
        {"Guide "}
        <select className={fieldClassName()} value={guideId} onChange={(event) => onGuide(event.target.value as InterviewGuideId | "")}>
          <option value="">Every guide</option>
          {INTERVIEW_GUIDE_IDS.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-ink-2">
        {"Status "}
        <select className={fieldClassName()} value={status} onChange={(event) => onStatus(event.target.value as InterviewResponseStatus | "")}>
          <option value="">Every status</option>
          {INTERVIEW_RESPONSE_STATUSES.map((value) => (
            <option key={value} value={value}>{RESPONSE_STATUS_LABELS[value]}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

interface GuardedSelection {
  selectedId: string | null;
  open: (responseId: string) => void;
  markDirty: (form: string, dirty: boolean) => void;
}

/** A12: the open response's forms with unsaved edits, and an Open that asks before discarding them. */
function useGuardedSelection(): GuardedSelection {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dirtyForms = useRef(new Set<string>());
  const markDirty = useCallback((form: string, dirty: boolean): void => {
    if (dirty) dirtyForms.current.add(form);
    else dirtyForms.current.delete(form);
  }, []);
  function open(responseId: string): void {
    if (responseId === selectedId) return;
    if (dirtyForms.current.size > 0 && !window.confirm(DISCARD_PROMPT)) return;
    dirtyForms.current.clear();
    setSelectedId(responseId);
  }
  return { selectedId, open, markDirty };
}

export default function ResponseList({ cohortId, canRecord, viewerUserId }: ResponseListProps): React.ReactElement {
  const [guideId, setGuideId] = useState<InterviewGuideId | "">("");
  const [status, setStatus] = useState<InterviewResponseStatus | "">("");
  const { selectedId, open, markDirty } = useGuardedSelection();
  const { data, error, loading, load } = useResponseList(cohortId, guideId, status);

  return (
    <section aria-labelledby="interview-console-responses">
      <div className="flex items-center justify-between">
        <h2 id="interview-console-responses" className="text-lg font-semibold">Responses</h2>
        <button type="button" className={buttonClassName({ variant: "secondary", size: "sm" })} onClick={() => void load()}>Reload</button>
      </div>
      {canRecord ? null : <p className={`mt-2 text-sm ${toneTextClassName("warn")}`}>{OPERATOR_RECORD_ROLE_NOTE}</p>}
      <ResponseFilters guideId={guideId} status={status} onGuide={setGuideId} onStatus={setStatus} />
      {loading && error === null ? <p className={`mt-2 text-sm ${toneTextClassName("muted")}`}>Reading responses…</p> : null}
      {error === null ? null : <p role="alert" className={`mt-2 text-sm ${toneTextClassName("error")}`}>{error}</p>}
      {data === null ? null : <ResponseTable page={data} selectedId={selectedId} onOpen={open} />}
      {selectedId === null ? null : (
        <ResponseDetail
          key={selectedId}
          responseId={selectedId}
          canRecord={canRecord}
          viewerUserId={viewerUserId}
          onSaved={() => void load()}
          onDirtyChange={markDirty}
        />
      )}
    </section>
  );
}

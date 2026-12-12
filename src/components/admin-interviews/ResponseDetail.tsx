"use client";
/**
 * One response as the operator reads it (EBATT-730 Sprints 2-3, spec §3 step 2, amendments A3, A4, A6, A9).
 * Reads GET .../responses/[id] with a request counter; ResponseList mounts it with key={responseId},
 * so each response starts with fresh state. Shows the summary and the respondent's contact, each
 * identity field only when stored, then the answers and the files. Later sprints mount above the IC_S15 anchor.
 * From Sprint 6 it mounts the review form, keyed by the response id: a stale refusal there re-reads this
 * response (A4), a save asks the list to re-read, and unsaved edits are reported up to the list (A12).
 * From Sprint 8 it mounts the verdict form below the review form, with the same callbacks and the whole read.
 * From EBATT-732 Sprint 2 it mounts the AI conversation (TranscriptView) below the IC_S15 anchor.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import {
  COMPLETION_BASIS_LABELS, RESPONDENT_SOURCE_LABELS, RESPONSE_STATUS_LABELS, liveEntryVocabLabel,
  orderedAnswerRows, responseRequest, sendOperatorRequest, type ResponseDetailResult,
} from "@/lib/interviews/operator-api";
import { buttonClassName, toneTextClassName } from "@/components/ui/control-classes";
import ArtefactList from "./ArtefactList";
import ResponseAnswers from "./ResponseAnswers";
import ReviewForm from "./ReviewForm";
import VerdictForm from "./VerdictForm";
import TranscriptView from "./TranscriptView";
import { localDateTimeText } from "@/lib/interviews/local-time";

// imports: IC_S15

export interface ResponseDetailProps {
  responseId: string;
  /** The page's literal super_admin check, passed down from ConsoleClient through ResponseList. */
  canRecord: boolean;
  /** The signed-in operator's user id (A7 attribution). */
  viewerUserId: string;
  /** A 2xx save below: the list re-reads its page (A4). */
  onSaved: () => void;
  /** A form below gained or lost unsaved edits (A12). */
  onDirtyChange: (form: string, dirty: boolean) => void;
}

interface ResponseDetailRead {
  data: ResponseDetailResult | null;
  error: string | null;
  loading: boolean;
  load: () => Promise<void>;
}

/** The read (A3): a later read supersedes an earlier one's answer and hides the shown response. */
function useResponseDetail(responseId: string): ResponseDetailRead {
  const [data, setData] = useState<ResponseDetailResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestSeq = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const request = ++requestSeq.current;
    setLoading(true);
    setError(null);
    setData(null);
    const call = await sendOperatorRequest<ResponseDetailResult>(responseRequest(responseId));
    if (request !== requestSeq.current) return;
    setLoading(false);
    if (call.ok) {
      setData(call.result);
    } else {
      setError(call.message);
    }
  }, [responseId]);

  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, load };
}

/** One term and its value; a null value renders nothing. */
function Field({ term, value }: { term: string; value: React.ReactNode }): React.ReactElement | null {
  if (value === null) return null;
  return (
    <>
      <dt className="font-medium">{term}</dt>
      <dd>{value}</dd>
    </>
  );
}

function ResponseFields({ detail }: { detail: ResponseDetailResult }): React.ReactElement {
  const { response, respondent } = detail;
  const basis = response.completionBasis;
  return (
    <dl className="grid grid-cols-2 gap-1 text-sm">
      <Field term="Guide and set" value={response.bankVersion} />
      <Field term="Status" value={RESPONSE_STATUS_LABELS[response.status]} />
      <Field term="Completion basis" value={basis === null ? null : COMPLETION_BASIS_LABELS[basis]} />
      <Field
        term="Started"
        value={<time dateTime={response.startedAt}>{localDateTimeText(response.startedAt)}</time>}
      />
      <Field
        term="Completed"
        value={response.completedAt === null ? null
          : <time dateTime={response.completedAt}>{localDateTimeText(response.completedAt)}</time>}
      />
      <Field term="Respondent source" value={RESPONDENT_SOURCE_LABELS[respondent.source]} />
      <Field term="Person" value={respondent.personName} />
      <Field term="Organisation" value={respondent.organisationName} />
      <Field term="Email" value={respondent.email} />
      <Field term="Role title" value={respondent.roleTitle} />
      <Field term="Channel role" value={respondent.channelRole} />
      <Field term="Country" value={respondent.country} />
      <Field term="Sectors" value={respondent.sectors === null ? null : respondent.sectors.join(", ")} />
      <Field term="Other sector" value={respondent.sectorOther} />
      <Field term="Consent notice"
        value={detail.consent === null ? null : detail.consent.consentTextVersion} />
      <Field term="Notice given"
        value={detail.consent?.noticeGivenMethod == null
          ? null
          : liveEntryVocabLabel(detail.consent.noticeGivenMethod)} />
      <Field term="Notice given on" value={detail.consent?.noticeGivenAt ?? null} />
    </dl>
  );
}

export default function ResponseDetail(props: ResponseDetailProps): React.ReactElement {
  const { responseId, canRecord, viewerUserId, onSaved, onDirtyChange } = props;
  const { data, error, loading, load } = useResponseDetail(responseId);

  return (
    <section aria-labelledby="interview-console-response" className="mt-4 space-y-3 rounded-sm border border-rim-hair bg-surface-raised p-4">
      <div className="flex items-center justify-between">
        <h3 id="interview-console-response" className="font-semibold">Response</h3>
        <button type="button" className={buttonClassName({ variant: "secondary", size: "sm" })} onClick={() => void load()}>Reload response</button>
      </div>
      {loading && error === null ? <p className={`text-sm ${toneTextClassName("muted")}`}>Reading the response…</p> : null}
      {error === null ? null : <p role="alert" className={`text-sm ${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>{error}</p>}
      {data === null ? null : <ResponseFields detail={data} />}
      {data === null ? null : <ResponseAnswers rows={orderedAnswerRows(data)} guideId={data.response.guideId} />}
      {data === null ? null : <ArtefactList artefacts={data.artefacts} />}
      {data === null ? null : (
        <ReviewForm
          key={data.response.id}
          responseId={data.response.id}
          review={data.review}
          canRecord={canRecord}
          viewerUserId={viewerUserId}
          onStale={() => void load()}
          onSaved={onSaved}
          onDirtyChange={onDirtyChange}
        />
      )}
      {data === null ? null : (
        <VerdictForm
          key={`verdict-${data.response.id}`}
          detail={data}
          canRecord={canRecord}
          viewerUserId={viewerUserId}
          onStale={() => void load()}
          onSaved={onSaved}
          onDirtyChange={onDirtyChange}
        />
      )}
      {/* --- IC_S15 sections --- */}

      {data === null ? null : <TranscriptView transcript={data.transcript} />}
    </section>
  );
}

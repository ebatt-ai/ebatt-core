"use client";

/**
 * EBATT-727 Sprint 5 (SPEC §3 step 6, §4.7; amendments A3, A6, A11(f)): the upload panel on the
 * question and review screens. It lists the questions that ask for a file, states the redaction
 * rule and the accepted types, takes one file with an explicit share confirmation, and lists the
 * respondent's own files (the list itself lives in `ArtefactFiles.tsx`, A3).
 *
 * The GET is a state read: 403 `upload_not_consented` and 409 `consent_required` mean the
 * respondent did not consent to upload (or has no current consent), so nothing renders — no error,
 * no heading. Every other refusal is one `role="alert"` with the server's own sentence.
 * Nothing here says a file was uploaded before the 201; "Uploaded" renders with the server's
 * sanitised file name and then the list is reloaded. `QuestionStep` keys this panel per screen, so
 * a chosen file never carries to the next question.
 *
 * Every respondent-facing string is PROVISIONAL copy under G-2 (A11(f)), pinned by its test.
 * Runtime imports from `src/lib/interviews/` are `interview-api.ts` only (A3 of EBATT-716).
 */
import { useCallback, useEffect, useState } from "react";
import {
  buttonClassName, choiceClassName, choiceControlClassName, fieldClassName, fileInputClassName, toneTextClassName,
} from "@/components/ui/control-classes";
import {
  artefactUploadRequest, artefactsRequest, sendInterviewRequest,
  INTERVIEW_UPLOAD_ACCEPT, INTERVIEW_UPLOAD_MAX_BYTES,
} from "@/lib/interviews/interview-api"; // runtime: allowed (A3)
import type { InterviewCall } from "@/lib/interviews/interview-api";
import type {
  ArtefactListResult, RespondentArtefactView,
} from "@/lib/interviews/artefact-bodies"; // import type ONLY
import ArtefactFiles from "./ArtefactFiles";
import { ALERT_CLASS, CHOICE_ROW_CLASS, INSET_CLASS, MUTED_CLASS } from "./card-class";

export const PANEL_HEADING = "Files (optional)";
export const REDACT_NOTE = "Before you upload, remove prices, names or anything else you may not share.";
export const CONFIRM_LABEL = "I have removed what I may not share, and I may share this file with eBatt Limited.";
export const TYPES_NOTE = "PDF, image, CSV, XLSX or DOCX, up to 20 MB.";
export const TOO_LARGE = "This file is larger than 20 MB.";
export const UPLOADED_PREFIX = "Uploaded: ";
/** Mirrors ARTEFACT_DESCRIPTION_MAX_CHARS (artefact-bodies.ts, a zod module); a test pins equality. */
const DESCRIPTION_MAX_CHARS = 500;
/** The two codes that mean "this respondent has no upload panel": render nothing, not an error. */
const HIDDEN_CODES = new Set(["upload_not_consented", "consent_required"]);
const FILE_INPUT_ID = "artefact-file";
const DESCRIPTION_ID = "artefact-description";

export interface ArtefactUploadProps {
  /** The question the file attaches to; null on the review screen. */
  questionId: string | null;
}

interface FormNote {
  text: string;
  error: boolean;
}

/** The chosen file, the description and the confirmation, in one form with one pending state. */
function UploadForm(props: { questionId: string | null; onUploaded: () => Promise<void> }): React.ReactElement {
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<FormNote | null>(null);
  const [inputKey, setInputKey] = useState(0);

  const choose = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const picked = event.target.files?.[0] ?? null;
    setNote(null);
    if (picked !== null && picked.size > INTERVIEW_UPLOAD_MAX_BYTES) {
      setNote({ text: TOO_LARGE, error: true });
      setFile(null);
      return;
    }
    setFile(picked);
  };

  const submit = async (): Promise<void> => {
    if (file === null || !confirmed || pending) return;
    setPending(true);
    setNote(null);
    const call = await sendInterviewRequest<RespondentArtefactView>(artefactUploadRequest({
      file, fileName: file.name, questionId: props.questionId, description,
    }));
    if (call.ok) {
      setNote({ text: `${UPLOADED_PREFIX}${call.result.fileName}`, error: false });
      setFile(null);
      setDescription("");
      setConfirmed(false);
      setInputKey((key) => key + 1);
      await props.onUploaded();
    } else {
      setNote({ text: call.message, error: true });
    }
    setPending(false);
  };

  return (
    <div className="mt-6">
      <label htmlFor={FILE_INPUT_ID} className="mt-4 block text-ink">File</label>
      <input key={inputKey} id={FILE_INPUT_ID} type="file" accept={INTERVIEW_UPLOAD_ACCEPT}
        className={fileInputClassName()} onChange={choose} />
      <label htmlFor={DESCRIPTION_ID} className="mt-4 block text-ink">Description (optional)</label>
      <input id={DESCRIPTION_ID} className={`${fieldClassName()} mt-2 text-base`}
        maxLength={DESCRIPTION_MAX_CHARS} value={description}
        onChange={(event) => setDescription(event.target.value)} />
      <label className={`${choiceClassName()} ${CHOICE_ROW_CLASS} mt-4`}>
        <input type="checkbox" className={choiceControlClassName()} checked={confirmed}
          onChange={(event) => setConfirmed(event.target.checked)} />
        <span className="text-ink">{CONFIRM_LABEL}</span>
      </label>
      <button type="button" className={`${buttonClassName({ variant: "primary" })} mt-4`}
        disabled={file === null || !confirmed || pending} onClick={() => void submit()}>
        Upload
      </button>
      {note === null ? null : note.error ? (
        <p role="alert" className={ALERT_CLASS}>{note.text}</p>
      ) : (
        <p role="status" className={`mt-3 ${toneTextClassName("ok")}`}>{note.text}</p>
      )}
    </div>
  );
}

export default function ArtefactUpload(props: ArtefactUploadProps): React.ReactElement | null {
  const [list, setList] = useState<ArtefactListResult | null>(null);
  const [hidden, setHidden] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const apply = useCallback((call: InterviewCall<ArtefactListResult>): void => {
    if (call.ok) {
      setList(call.result);
      setNote(null);
    } else if (call.code !== null && HIDDEN_CODES.has(call.code)) {
      setHidden(true);
    } else {
      setNote(call.message);
    }
  }, []);
  const reload = useCallback(async (): Promise<void> => {
    apply(await sendInterviewRequest<ArtefactListResult>(artefactsRequest()));
  }, [apply]);
  useEffect(() => {
    let live = true;
    void sendInterviewRequest<ArtefactListResult>(artefactsRequest()).then((call) => {
      if (live) apply(call);
    });
    return () => {
      live = false;
    };
  }, [apply]);
  if (hidden || (list === null && note === null)) return null;
  return (
    <section aria-labelledby="artefact-upload-heading" className={`${INSET_CLASS} mt-8`}>
      <h2 id="artefact-upload-heading" className="text-lg text-ink-bright">{PANEL_HEADING}</h2>
      {list !== null && list.asked.length > 0 ? (
        <>
          <p className="mt-4 text-ink">We ask for:</p>
          <ul className="mt-2 list-disc pl-5 text-ink">{list.asked.map((entry) => <li key={entry.guideId}>{entry.artefacts}</li>)}</ul>
        </>
      ) : null}
      {list === null ? null : <>
        <p className="mt-4 text-ink">{REDACT_NOTE}</p>
        <p className={`mt-2 ${MUTED_CLASS}`}>{TYPES_NOTE}</p>
        <UploadForm questionId={props.questionId} onUploaded={reload} />
        <ArtefactFiles files={list.artefacts} onChanged={reload} />
      </>}
      {note === null ? null : <p role="alert" className={ALERT_CLASS}>{note}</p>}
    </section>
  );
}

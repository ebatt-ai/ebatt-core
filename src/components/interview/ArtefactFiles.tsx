"use client";

/**
 * EBATT-727 Sprint 5-6 (SPEC §3 step 6, §4.7, A3 split, A11(f)): the panel's file list, split out of
 * `ArtefactUpload.tsx` so one file stays inside the line budget.
 *
 * Every string here is PROVISIONAL respondent-facing copy under gate G-2 (A11(f)); its test pins
 * the literal and nothing says the wording was approved. A row shows its file name, its size and,
 * when R2 refused an earlier delete, "Deletion pending" — never its id, question id or content
 * type (A8 of EBATT-716: the question screen renders no internal id).
 *
 * Remove sends the DELETE, says "Removed" only for `deleted: true`, PENDING_NOTE only for
 * `pendingDeletion: true`, and the server's own sentence on a refusal, then reloads in every case
 * so the list shows what D1 holds. The note renders outside the list, so it stays visible when the
 * reload empties the list.
 */
import { useState } from "react";
import { buttonClassName, toneTextClassName } from "@/components/ui/control-classes";
import {
  artefactDeleteRequest, sendInterviewRequest,
} from "@/lib/interviews/interview-api"; // runtime: allowed (A3)
import type {
  ArtefactDeleteResult, RespondentArtefactView,
} from "@/lib/interviews/artefact-bodies"; // import type ONLY
import { ALERT_CLASS, MUTED_CLASS } from "./card-class";

export const DELETION_PENDING = "Deletion pending";
export const REMOVE_LABEL = "Remove";
export const REMOVED_NOTE = "Removed";
export const PENDING_NOTE = "Not yet deleted. Write to hello@ebatt.ai.";
const BYTES_PER_KB = 1024;

export interface ArtefactFilesProps {
  files: readonly RespondentArtefactView[];
  /** Called after every DELETE answer, success or refusal, so the list shows what D1 holds. */
  onChanged: () => Promise<void>;
}

interface Note {
  text: string;
  error: boolean;
}

export default function ArtefactFiles(props: ArtefactFilesProps): React.ReactElement | null {
  const [removing, setRemoving] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const remove = async (id: string): Promise<void> => {
    if (removing !== null) return;
    setRemoving(id);
    setNote(null);
    const call = await sendInterviewRequest<ArtefactDeleteResult>(artefactDeleteRequest(id));
    if (!call.ok) setNote({ text: call.message, error: true });
    else if (call.result.deleted) setNote({ text: REMOVED_NOTE, error: false });
    else if (call.result.pendingDeletion) setNote({ text: PENDING_NOTE, error: false });
    await props.onChanged();
    setRemoving(null);
  };
  if (props.files.length === 0 && note === null) return null;
  return (
    <>
      {props.files.length === 0 ? null : (
        <ul className="mt-4">
          {props.files.map((file) => (
            <li key={file.id} className="mt-2 border-b border-rim-hair py-2">
              <span className="text-ink">{file.fileName}</span>{" "}
              <span className={MUTED_CLASS}>{`${Math.max(1, Math.ceil(file.sizeBytes / BYTES_PER_KB))} KB`}</span>
              {file.status === "delete_pending" ? <span className={`ml-2 ${toneTextClassName("warn")}`}>{DELETION_PENDING}</span> : null}
              <button type="button" className={`${buttonClassName({ variant: "secondary", size: "sm" })} ml-2`}
                aria-label={`${REMOVE_LABEL} ${file.fileName}`}
                disabled={removing !== null} onClick={() => void remove(file.id)}>
                {REMOVE_LABEL}
              </button>
            </li>
          ))}
        </ul>
      )}
      {note === null ? null : note.error ? (
        <p role="alert" className={ALERT_CLASS}>{note.text}</p>
      ) : (
        <p role="status" className={`mt-3 ${toneTextClassName("ok")}`}>{note.text}</p>
      )}
    </>
  );
}

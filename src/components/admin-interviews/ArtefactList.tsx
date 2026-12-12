"use client";
/**
 * The files stored for the response's respondent (EBATT-730 Sprint 3, spec §3 step 6, amendment A2).
 * Each Download link points at the operator-only route (GET .../artefacts/[id]/download: admin role,
 * session cookie, `private, no-store`); the browser fetches it, so no file passes through script.
 * The file name, type and description are respondent-supplied and render as text only.
 */
import {
  ARTEFACT_UNTRUSTED_NOTE, artefactDownloadRequest, artefactSizeLabel,
} from "@/lib/interviews/operator-api";
import { buttonClassName, toneTextClassName } from "@/components/ui/control-classes";
import type { ReviewArtefactSummary } from "../../../generated/types";

export interface ArtefactListProps {
  artefacts: readonly ReviewArtefactSummary[];
}

/** Spec §5 copy (PROVISIONAL, A13). */
const OPERATOR_ONLY_NOTE = "Files are served to operator staff only, never through a public link.";

function ArtefactItem({ artefact }: { artefact: ReviewArtefactSummary }): React.ReactElement {
  return (
    <li className="space-y-1 border-b border-rim-hair pb-2">
      <p>
        <span className="font-medium">{artefact.fileName}</span>
        {` · ${artefact.contentType} · ${artefactSizeLabel(artefact.sizeBytes)}`}
        {artefact.questionId === null ? null : ` · question ${artefact.questionId}`}
      </p>
      {artefact.description === null ? null : <p className={toneTextClassName("muted")}>{artefact.description}</p>}
      <a
        href={artefactDownloadRequest(artefact.id).path}
        download
        aria-label={`Download ${artefact.fileName}`}
        className={buttonClassName({ variant: "secondary", size: "sm" })}
      >
        Download
      </a>
    </li>
  );
}

export default function ArtefactList({ artefacts }: ArtefactListProps): React.ReactElement {
  return (
    <section aria-labelledby="interview-console-files" className="space-y-1 text-sm text-ink">
      <h4 id="interview-console-files" className="font-semibold text-ink-bright">Files</h4>
      <p className={toneTextClassName("muted")}>{OPERATOR_ONLY_NOTE}</p>
      {artefacts.length === 0 ? (
        <p className={toneTextClassName("muted")}>No files uploaded.</p>
      ) : (
        <>
          <p role="note" className={toneTextClassName("warn")}>{ARTEFACT_UNTRUSTED_NOTE}</p>
          <ul className="space-y-2">
            {artefacts.map((artefact) => <ArtefactItem key={artefact.id} artefact={artefact} />)}
          </ul>
        </>
      )}
    </section>
  );
}

"use client";
/**
 * The cohort export control (EBATT-730 Sprint 9, spec §3 step 6, amendments A8, A13). Two links to
 * GET .../export for the opened cohort, CSV and JSON, with identity off unless ticked. They are links,
 * not scripted fetches: the browser sends the session cookie, and no file passes through this component.
 * A8: each link opens a new tab and carries no `download` attribute, so a refusal shows there instead of
 * saving as a file, and the identity box unticks after each click. Every refusal (role, cohort, size)
 * stays the server's; this control only states the limits.
 */
import { useState } from "react";
import {
  OPERATOR_EXPORT_CHAR_LIMIT, OPERATOR_EXPORT_ROW_LIMIT, OPERATOR_RECORD_ROLE_NOTE, exportRequest,
} from "@/lib/interviews/operator-api";
import {
  buttonClassName, choiceClassName, choiceControlClassName, toneTextClassName,
} from "@/components/ui/control-classes";

/** The two size budgets the server refuses on (export.ts:21-23); A8: the refusal shows in the new tab. */
export const EXPORT_LIMIT_NOTE =
  `A cohort with more than ${OPERATOR_EXPORT_ROW_LIMIT.toLocaleString("en-GB")} answers or `
  + `${OPERATOR_EXPORT_CHAR_LIMIT.toLocaleString("en-GB")} characters is refused; the new tab then shows `
  + "the refusal, not answers.";

/** The model-summary column is a model's words (export.ts:25-27). */
export const EXPORT_SUMMARY_NOTE =
  "The modelSummaryNotRespondentWords column is a model's summary of an answer, never the respondent's words.";

/** A8 (PROVISIONAL wording, A13). */
export const EXPORT_IDENTITY_NOTE =
  "Without identity, answer text can still name people or firms. The export includes answers from in-progress responses.";

/** Shown to a super_admin before a cohort is opened. */
export const EXPORT_OPEN_COHORT_TEXT = "Open a cohort above to export its answers.";

/** A8: the untick waits one task, so the browser follows the link with the box as it was when clicked. */
const UNTICK_DELAY_MS = 0;

export interface EvidenceExportProps {
  cohortId: string | null;
  canExport: boolean;
}

interface ExportLinksProps {
  cohortId: string;
  includeIdentity: boolean;
  onFollowed: () => void;
}

/** A8: new tab, no opener, no referrer, no `download`. */
function ExportLinks({ cohortId, includeIdentity, onFollowed }: ExportLinksProps): React.ReactElement {
  return (
    <p>
      <a
        href={exportRequest(cohortId, "csv", includeIdentity).path}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonClassName({ variant: "primary" })}
        onClick={onFollowed}
      >
        Download CSV
      </a>
      {" · "}
      <a
        href={exportRequest(cohortId, "json", includeIdentity).path}
        target="_blank"
        rel="noopener noreferrer"
        className={buttonClassName({ variant: "primary" })}
        onClick={onFollowed}
      >
        Download JSON
      </a>
    </p>
  );
}

export default function EvidenceExport({ cohortId, canExport }: EvidenceExportProps): React.ReactElement {
  const [includeIdentity, setIncludeIdentity] = useState(false);

  /** A reset inside the click would commit the unticked href before the browser follows the link. */
  function handleFollowed(): void {
    window.setTimeout(() => setIncludeIdentity(false), UNTICK_DELAY_MS);
  }

  return (
    <section aria-labelledby="interview-console-export" className="space-y-3 rounded-sm border border-rim-hair bg-surface-raised p-4 text-sm">
      <h2 id="interview-console-export" className="text-lg font-semibold">Export</h2>
      {canExport ? null : <p className={toneTextClassName("warn")}>{OPERATOR_RECORD_ROLE_NOTE}</p>}
      {canExport && cohortId === null ? <p className={toneTextClassName("muted")}>{EXPORT_OPEN_COHORT_TEXT}</p> : null}
      {!canExport || cohortId === null ? null : (
        <>
          <label className={choiceClassName()}>
            <input
              type="checkbox"
              className={choiceControlClassName()}
              checked={includeIdentity}
              onChange={(event) => setIncludeIdentity(event.target.checked)}
            />
            {" Include identity (email, name, organisation, role title, country)"}
          </label>
          <ExportLinks cohortId={cohortId} includeIdentity={includeIdentity} onFollowed={handleFollowed} />
          <p>{EXPORT_IDENTITY_NOTE}</p>
          <p>{EXPORT_LIMIT_NOTE}</p>
          <p>{EXPORT_SUMMARY_NOTE}</p>
        </>
      )}
    </section>
  );
}

"use client";
/**
 * The interview console shell (EBATT-728 Sprints 2 to 4, spec §4.3, PRD §7.9, §8 IC_S11). Reads the cohort
 * list through listCohortsRequest and sendOperatorRequest, holds the selected cohort id, and shows the
 * server's refusal message instead of the table. A request counter drops a stale response (precedent
 * CatalogueReviewClient.tsx). Nothing is shown except a 2xx result.
 * From Sprint 3 it mounts the create form; a created cohort is selected and the list re-read.
 * From Sprint 4 it mounts the selected cohort's detail, keyed by its id; a stored change there re-reads
 * the list.
 * From Sprint 6 it passes canWriteGate to the detail, whose gate panel enables its writes by it.
 * From Sprint 7 it passes the viewer's user id (A10) to the detail, and the list read is a hook.
 *
 * Shared append points (A5(c)): each spec adds its imports below its own import anchor and its
 * section below its own section anchor; no spec edits another's lines.
 */
// imports: IC_S11

import { useCallback, useEffect, useRef, useState } from "react";
import type { InterviewCohort } from "@/lib/interviews/types";
import {
  OPERATOR_GATE_ROLE_NOTE, listCohortsRequest, sendOperatorRequest, type CohortListResult,
} from "@/lib/interviews/operator-api";
import { TabPanel, TabsProvider } from "@/components/ui/Tabs";
import { buttonClassName, toneTextClassName } from "@/components/ui/control-classes";
import CohortList from "./CohortList";
import CohortCreateForm from "./CohortCreateForm";
import { CohortHeader, CohortInvitationsView, CohortSetupView } from "./CohortDetail";
import { CohortPicker, ConsoleTabBar, PickCohortHint, useConsoleTab, type ConsoleTabSlug } from "./ConsoleTabs";
import { useCohortDetail } from "./useCohortDetail";

// imports: IC_S12

// EBATT-730 Sprint 1: the response list.
import ResponseList from "./ResponseList";

// EBATT-730 Sprint 8: the evidence board.
import EvidenceBoard from "./EvidenceBoard";

// EBATT-730 Sprint 9: the cohort export.
import EvidenceExport from "./EvidenceExport";

// imports: IC_S13

// EBATT-731 Sprint 5: the live-entry form.
import LiveEntryForm from "./LiveEntryForm";

interface CohortListRead {
  cohorts: InterviewCohort[] | null;
  error: string | null;
  loading: boolean;
  load: () => Promise<void>;
}

/** The cohort list read; a later read supersedes an earlier one's answer. */
function useCohortList(): CohortListRead {
  const [cohorts, setCohorts] = useState<InterviewCohort[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestSeq = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const request = ++requestSeq.current;
    setLoading(true);
    setError(null);
    const call = await sendOperatorRequest<CohortListResult>(listCohortsRequest());
    if (request !== requestSeq.current) return;
    setLoading(false);
    if (call.ok) {
      setCohorts(call.result.cohorts);
    } else {
      setCohorts(null);
      setError(call.message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  return { cohorts, error, loading, load };
}

export interface ConsoleClientProps {
  canWriteGate: boolean;
  aiModeReleased: boolean;
  viewerUserId: string;
}

export default function ConsoleClient({
  canWriteGate, aiModeReleased, viewerUserId,
}: ConsoleClientProps): React.ReactElement {
  const { cohorts, error, loading, load } = useCohortList();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const read = useCohortDetail(selectedId);
  const [tab, setTab] = useConsoleTab();
  const selectedCohort = cohorts?.find((cohort) => cohort.id === selectedId) ?? null;

  /** On a 201 the new cohort is selected and the list re-read; it shows once the server lists it. */
  function handleCreated(cohort: InterviewCohort): void {
    setSelectedId(cohort.id);
    void load();
  }

  return (
    <div className="mt-6 space-y-6">
      {canWriteGate ? null : <p className={`text-sm ${toneTextClassName("warn")}`}>{OPERATOR_GATE_ROLE_NOTE}</p>}
      {/* --- IC_S11 sections --- */}

      <div className="space-y-3">
        <CohortPicker cohorts={cohorts} selectedId={selectedId} onSelect={setSelectedId} />
        {selectedId === null ? null
          : read.detail !== null ? <CohortHeader cohort={read.detail.cohort} />
          : read.error !== null ? <p role="alert" className={`text-sm ${toneTextClassName("error")}`}>{read.error}</p>
          : <p className={`text-sm ${toneTextClassName("muted")}`}>Reading the cohort…</p>}
      </div>

      <TabsProvider value={tab} onChange={(next) => setTab(next as ConsoleTabSlug)} panelMode>
        <ConsoleTabBar />

        <TabPanel id="cohorts" className="space-y-6">
          <section aria-labelledby="interview-console-cohorts">
            <div className="flex items-center justify-between">
              <h2 id="interview-console-cohorts" className="text-lg font-semibold">Cohorts</h2>
              <button
                type="button"
                className={buttonClassName({ variant: "secondary", size: "sm" })}
                onClick={() => void load()}
              >
                Reload
              </button>
            </div>
            {loading ? <p className={`mt-2 text-sm ${toneTextClassName("muted")}`}>Reading cohorts…</p> : null}
            {error === null ? null : <p role="alert" className={`mt-2 text-sm ${toneTextClassName("error")}`}>{error}</p>}
            {cohorts === null ? null : (
              <CohortList cohorts={cohorts} selectedId={selectedId} onSelect={setSelectedId} aiModeReleased={aiModeReleased} />
            )}
          </section>
          <CohortCreateForm onCreated={handleCreated} aiModeReleased={aiModeReleased} />
        </TabPanel>

        <TabPanel id="cohort-setup">
          {selectedId === null ? <PickCohortHint />
            : read.detail === null ? null
            : (
              <CohortSetupView
                cohortId={selectedId}
                detail={read.detail}
                error={read.error}
                setDetail={read.setDetail}
                setError={read.setError}
                applyResult={read.applyResult}
                onChanged={() => void load()}
                aiModeReleased={aiModeReleased}
                canWriteGate={canWriteGate}
                viewerUserId={viewerUserId}
              />
            )}
        </TabPanel>

        <TabPanel id="invitations">
          {selectedId === null ? <PickCohortHint />
            : read.detail === null ? null
            : <CohortInvitationsView cohort={read.detail.cohort} gate={read.detail.gate} onGateRefused={read.reload} />}
        </TabPanel>

        {/* --- IC_S12 sections --- */}

        {/* EBATT-730 Sprint 1: the response list, keyed so a cohort change resets it. */}
        <TabPanel id="responses">
          <ResponseList
            key={`responses-${selectedId ?? "all"}`}
            cohortId={selectedId}
            canRecord={canWriteGate}
            viewerUserId={viewerUserId}
          />
        </TabPanel>

        {/* EBATT-730 Sprint 8: the evidence board, global across cohorts, so mounted once and unkeyed. */}
        <TabPanel id="evidence"><EvidenceBoard /></TabPanel>

        {/* EBATT-730 Sprint 9: the cohort export, keyed so a cohort change unticks identity. */}
        <TabPanel id="export">
          <EvidenceExport
            key={`export-${selectedId ?? "none"}`}
            cohortId={selectedId}
            canExport={canWriteGate}
          />
        </TabPanel>

        {/* --- IC_S13 sections --- */}

        {/* EBATT-731 Sprint 5: the live-entry form, keyed so a cohort change resets its drafts. */}
        <TabPanel id="record">
          {selectedId === null ? <PickCohortHint /> : (
            <LiveEntryForm key={`live-entry-${selectedId}`} cohort={selectedCohort} />
          )}
        </TabPanel>
      </TabsProvider>
    </div>
  );
}

"use client";
/**
 * The interview console's cohort table (EBATT-728 Sprint 2, spec §4.3, amendment A2). Every cell is
 * a stored value or a fixed word for one. The AI column never reads as live while the AI interviewer
 * is unreleased: no respondent is offered it, whatever a cohort's aiEnabled says (A2, PROVISIONAL
 * wording, A12).
 */
import type { InterviewCohort } from "@/lib/interviews/types";
import type { InterviewCohortKind } from "@/lib/interviews/vocab";
import { buttonClassName, toneTextClassName } from "@/components/ui/control-classes";

/** One word per cohort kind; exhaustive, so a new kind fails tsc. */
export const COHORT_KIND_LABELS: Readonly<Record<InterviewCohortKind, string>> = {
  invited: "Invited",
  registration_users: "Registration (users)",
  registration_vendors: "Registration (vendors)",
};

/** A2: never "on", "live" or "active". An enabled cohort is "not offered" until the AI mode is released. */
export function aiColumnLabel(aiEnabled: boolean, aiModeReleased: boolean): string {
  if (!aiEnabled) return "AI: off";
  return aiModeReleased ? "AI: enabled" : "AI: enabled, not offered";
}

export interface CohortListProps {
  cohorts: readonly InterviewCohort[];
  selectedId: string | null;
  onSelect: (cohortId: string) => void;
  aiModeReleased: boolean;
}

export default function CohortList({
  cohorts,
  selectedId,
  onSelect,
  aiModeReleased,
}: CohortListProps): React.ReactElement {
  if (cohorts.length === 0) {
    return <p className={`mt-2 text-sm ${toneTextClassName("muted")}`}>No cohorts yet.</p>;
  }
  return (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr>
            <th scope="col" className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Name</th>
            <th scope="col" className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Guide</th>
            <th scope="col" className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Kind</th>
            <th scope="col" className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Status</th>
            <th scope="col" className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">AI interviewer</th>
            <th scope="col" className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          {cohorts.map((cohort) => {
            const selected = cohort.id === selectedId;
            return (
              <tr key={cohort.id} aria-current={selected ? "true" : undefined} className={selected ? "border-b border-rim-hair bg-surface-raised" : "border-b border-rim-hair"}>
                <td className="py-2 pr-3 text-ink">{cohort.name}</td>
                <td className="py-2 pr-3 text-ink">{cohort.guideId}</td>
                <td className="py-2 pr-3 text-ink">{COHORT_KIND_LABELS[cohort.kind]}</td>
                <td className="py-2 pr-3 text-ink">{cohort.status}</td>
                <td className="py-2 pr-3 text-ink">{aiColumnLabel(cohort.aiEnabled, aiModeReleased)}</td>
                <td className="py-2 pr-3 text-ink">
                  <button type="button" aria-label={`Open ${cohort.name}`} className={buttonClassName({ variant: "secondary", size: "sm" })} onClick={() => onSelect(cohort.id)}>
                    Open
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

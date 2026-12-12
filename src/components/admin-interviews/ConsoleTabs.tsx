"use client";
/**
 * The interview console's tab shell (EBATT-828 Sprint 2, spec §4.3): the seven section slugs, their
 * labels, the `?tab=<slug>` URL state, the persistent cohort picker and the tab bar. ConsoleClient
 * owns the single TabsProvider around this bar and all seven TabPanels (§4.5), so the picker and the
 * tablist share one selection.
 *
 * The only new user-facing strings are the seven tab names and `Pick a cohort` (spec §2.5). The
 * operator-console census scans this directory: `@/lib/interviews/types` is imported type-only, and
 * this file has no runtime interview import.
 */
import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Tab, TabList } from "@/components/ui/Tabs";
import { fieldClassName } from "@/components/ui/control-classes";
import type { InterviewCohort } from "@/lib/interviews/types";

export const CONSOLE_TAB_SLUGS = [
  "cohorts", "cohort-setup", "invitations", "responses", "evidence", "export", "record",
] as const;
export type ConsoleTabSlug = (typeof CONSOLE_TAB_SLUGS)[number];

const TAB_LABELS: Record<ConsoleTabSlug, string> = {
  cohorts: "Cohorts",
  "cohort-setup": "Cohort setup",
  invitations: "Invitations",
  responses: "Responses",
  evidence: "Evidence",
  export: "Export",
  record: "Record an interview",
};

export const PICK_COHORT_HINT = "Pick a cohort";

function tabFromParam(raw: string | null): ConsoleTabSlug {
  return raw !== null && (CONSOLE_TAB_SLUGS as readonly string[]).includes(raw)
    ? (raw as ConsoleTabSlug)
    : "cohorts";
}

/**
 * The active tab and its setter. A selection updates local state synchronously, then replaces the
 * URL's `?tab=` (Cohorts deletes the param) so a reload or a shared link restores it. The effect
 * follows the param for browser back/forward; an unknown or missing slug selects Cohorts without
 * rewriting the URL on mount.
 */
export function useConsoleTab(): [ConsoleTabSlug, (next: ConsoleTabSlug) => void] {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const current = searchParams.get("tab");
  const [value, setValue] = useState<ConsoleTabSlug>(() => tabFromParam(current));

  useEffect(() => {
    setValue(tabFromParam(current));
  }, [current]);

  const select = useCallback((next: ConsoleTabSlug): void => {
    setValue(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next === "cohorts") params.delete("tab");
    else params.set("tab", next);
    const query = params.toString();
    router.replace(query === "" ? pathname : `${pathname}?${query}`, { scroll: false });
  }, [pathname, router, searchParams]);

  return [value, select];
}

export interface CohortPickerProps {
  cohorts: readonly InterviewCohort[] | null;
  selectedId: string | null;
  onSelect: (cohortId: string | null) => void;
}

/** The one cohort picker, above the tabs; the placeholder option clears the selection. */
export function CohortPicker({ cohorts, selectedId, onSelect }: CohortPickerProps): React.ReactElement {
  return (
    <select
      aria-label={PICK_COHORT_HINT}
      className={fieldClassName()}
      value={selectedId ?? ""}
      onChange={(event) => onSelect(event.target.value === "" ? null : event.target.value)}
    >
      <option value="">{PICK_COHORT_HINT}</option>
      {(cohorts ?? []).map((cohort) => (
        <option key={cohort.id} value={cohort.id}>{cohort.name}</option>
      ))}
    </select>
  );
}

/** The in-panel hint for a section that needs a cohort; the picker above the tabs resolves it. */
export function PickCohortHint(): React.ReactElement {
  return <p className="text-sm text-ink-2">{PICK_COHORT_HINT}</p>;
}

/** The seven tabs, in spec order, in one horizontally scrollable row at 375 px. */
export function ConsoleTabBar(): React.ReactElement {
  return (
    <TabList className="overflow-x-auto">
      {CONSOLE_TAB_SLUGS.map((slug) => (
        <Tab key={slug} id={slug} testId={`console-tab-${slug}`}>{TAB_LABELS[slug]}</Tab>
      ))}
    </TabList>
  );
}

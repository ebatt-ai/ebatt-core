// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 2 — the cohort table (spec §5 Sprint 2 tests 6-8, amendment A2; plan §13.4 5b).
 *
 * CohortList is rendered directly with a `vi.fn()` `onSelect`. Kind words, the guide id and the
 * stored status render as stored; the AI column never reads as live while the AI mode is unreleased.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

import CohortList, { COHORT_KIND_LABELS, aiColumnLabel } from "@/components/admin-interviews/CohortList";
import type { InterviewCohort } from "@/lib/interviews/types";
import { INTERVIEW_COHORT_KINDS } from "@/lib/interviews/vocab";

const COHORTS: readonly InterviewCohort[] = [
  {
    id: "cohort-invited",
    kind: "invited",
    guideId: "A4",
    name: "Installers A",
    aiEnabled: true,
    status: "open",
    notes: null,
    createdBy: "user-1",
    createdAt: "2026-11-01T09:00:00Z",
    updatedAt: "2026-11-01T09:00:00Z",
    closedAt: null,
  },
  {
    id: "cohort-users",
    kind: "registration_users",
    guideId: "NS",
    name: "Sign-ups B",
    aiEnabled: false,
    status: "closed",
    notes: null,
    createdBy: "user-1",
    createdAt: "2026-11-02T09:00:00Z",
    updatedAt: "2026-11-02T09:00:00Z",
    closedAt: null,
  },
  {
    id: "cohort-vendors",
    kind: "registration_vendors",
    guideId: "NS",
    name: "Vendors C",
    aiEnabled: true,
    status: "open",
    notes: null,
    createdBy: "user-1",
    createdAt: "2026-11-03T09:00:00Z",
    updatedAt: "2026-11-03T09:00:00Z",
    closedAt: null,
  },
];

function renderList(aiModeReleased: boolean, selectedId: string | null = null) {
  const onSelect = vi.fn();
  render(
    <CohortList
      cohorts={COHORTS}
      selectedId={selectedId}
      onSelect={onSelect}
      aiModeReleased={aiModeReleased}
    />,
  );
  return { onSelect };
}

afterEach(cleanup);

describe("EBATT-728 Sprint 2 — CohortList", () => {
  it("case 1: kind words, the guide id and the stored status render as stored", () => {
    renderList(false);
    expect(screen.getByText("Invited")).toBeInTheDocument();
    expect(screen.getByText("Registration (users)")).toBeInTheDocument();
    expect(screen.getByText("Registration (vendors)")).toBeInTheDocument();
    expect(screen.getAllByText("NS")).toHaveLength(2);
    expect(screen.getByText("A4")).toBeInTheDocument();
    expect(screen.getAllByText("open")).toHaveLength(2);
    expect(screen.getByText("closed")).toBeInTheDocument();
  });

  it("case 2: aiColumnLabel gives the A2 words for every combination", () => {
    expect(aiColumnLabel(false, false)).toBe("AI: off");
    expect(aiColumnLabel(false, true)).toBe("AI: off");
    expect(aiColumnLabel(true, false)).toBe("AI: enabled, not offered");
    expect(aiColumnLabel(true, true)).toBe("AI: enabled");
  });

  it("case 3: no AI cell reads as on, live or active, for either prop value", () => {
    for (const released of [false, true]) {
      renderList(released);
      const rows = screen.getAllByRole("row").slice(1);
      for (const row of rows) {
        const cells = row.querySelectorAll("td");
        const aiCell = cells[4];
        expect(aiCell.textContent ?? "").not.toMatch(/\b(on|live|active)\b/i);
      }
      cleanup();
    }
  });

  it("case 4: Open calls onSelect with the row id, and only the selected row carries aria-current", async () => {
    const { onSelect } = renderList(true, "cohort-users");
    await userEvent.click(screen.getByRole("button", { name: "Open Installers A" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith("cohort-invited");

    const rowA = screen.getByText("Installers A").closest("tr");
    const rowB = screen.getByText("Sign-ups B").closest("tr");
    const rowC = screen.getByText("Vendors C").closest("tr");
    expect(rowA).not.toHaveAttribute("aria-current");
    expect(rowB).toHaveAttribute("aria-current", "true");
    expect(rowC).not.toHaveAttribute("aria-current");
  });

  it("case 5: zero cohorts renders the empty state and no table", () => {
    render(<CohortList cohorts={[]} selectedId={null} onSelect={vi.fn()} aiModeReleased={false} />);
    expect(screen.getByText("No cohorts yet.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("case 6: COHORT_KIND_LABELS has exactly the keys of INTERVIEW_COHORT_KINDS", () => {
    expect(Object.keys(COHORT_KIND_LABELS).sort()).toEqual([...INTERVIEW_COHORT_KINDS].sort());
  });

  it("case 7: the table sits inside an overflow-x-auto wrapper that carries the mt-2 spacing", () => {
    renderList(false);
    const table = screen.getByRole("table");
    const wrapper = table.parentElement;
    if (wrapper === null) throw new Error("the table has no wrapper");
    expect(wrapper).toHaveClass("overflow-x-auto");
    expect(wrapper).toHaveClass("mt-2");
    expect(table).not.toHaveClass("mt-2");
  });
});

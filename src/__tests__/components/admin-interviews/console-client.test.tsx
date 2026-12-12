// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 2 — the console shell (spec §5 Sprint 2 tests 1-5, amendment A2; plan §13.4 5a).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the withdraw-panel.test.tsx:19-25 shape). Fixture cohorts
 * are full `InterviewCohort` objects with fixed timestamps, so nothing depends on the clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

/** EBATT-828 Sprint 2: the console reads `?tab=` through next/navigation. */
const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  pathname: "/admin-interviews",
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => nav.params,
  useRouter: () => ({ replace: nav.replace, push: vi.fn() }),
  usePathname: () => nav.pathname,
}));

vi.mock("@/components/admin-interviews/GateChecklist", async () => {
  const React = await import("react");
  return {
    default: (props: { cohortId: string; canWriteGate: boolean; viewerUserId: string }) =>
      React.createElement("div", {
        "data-testid": "gate-checklist",
        "data-cohort-id": props.cohortId,
        "data-can-write-gate": String(props.canWriteGate),
        "data-viewer-user-id": props.viewerUserId,
      }),
  };
});

vi.mock("@/components/admin-interviews/InvitationTable", async () => {
  const React = await import("react");
  return {
    default: () => React.createElement("div", { "data-testid": "invitation-table" }),
  };
});

const list = vi.hoisted(() => ({ props: [] as Array<{ cohortId: string | null; canRecord: boolean; viewerUserId: string }> }));
vi.mock("@/components/admin-interviews/ResponseList", async () => {
  const React = await import("react");
  return {
    default: (props: { cohortId: string | null; canRecord: boolean; viewerUserId: string }) => {
      list.props.push(props);
      return React.createElement("div", { "data-testid": "response-list", "data-cohort-id": props.cohortId ?? "" });
    },
  };
});

const liveEntry = vi.hoisted(() => ({ props: [] as Array<{ cohort: InterviewCohort | null }> }));
vi.mock("@/components/admin-interviews/LiveEntryForm", async () => {
  const React = await import("react");
  return {
    default: (props: { cohort: InterviewCohort | null }) => {
      liveEntry.props.push(props);
      return React.createElement("div", {
        "data-testid": "live-entry-form",
        "data-cohort-id": props.cohort?.id ?? "",
      });
    },
  };
});

/** The evidence board is stubbed: its own suite asserts what it reads (plan §S8.6 8c). */
const evidence = vi.hoisted(() => ({ mounts: 0 }));
vi.mock("@/components/admin-interviews/EvidenceBoard", async () => {
  const React = await import("react");
  return {
    default: function EvidenceBoardStub() {
      React.useEffect(() => {
        evidence.mounts += 1;
      }, []);
      return React.createElement("div", { "data-testid": "evidence-board" });
    },
  };
});

/** The export control is stubbed: its own suite asserts what it reads (plan §S9.6 9c). */
const exportStub = vi.hoisted(() => ({
  props: [] as Array<{ cohortId: string | null; canExport: boolean }>,
  mounts: 0,
}));
vi.mock("@/components/admin-interviews/EvidenceExport", async () => {
  const React = await import("react");
  return {
    default: function EvidenceExportStub(props: { cohortId: string | null; canExport: boolean }) {
      React.useEffect(() => {
        exportStub.mounts += 1;
      }, []);
      exportStub.props.push(props);
      return React.createElement("div", {
        "data-testid": "evidence-export",
        "data-cohort-id": props.cohortId ?? "",
      });
    },
  };
});

import ConsoleClient from "@/components/admin-interviews/ConsoleClient";
import {
  OPERATOR_GATE_ROLE_NOTE, cohortCreateBody, cohortRequest, createCohortRequest, listCohortsRequest,
  patchCohortRequest,
} from "@/lib/interviews/operator-api";
import type { OperatorRequest } from "@/lib/interviews/operator-api";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import type { InterviewCohort } from "@/lib/interviews/types";

const COHORT_A: InterviewCohort = {
  id: "cohort-a",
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
};
const COHORT_B: InterviewCohort = {
  id: "cohort-b",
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
};

function listOk(cohorts: readonly InterviewCohort[]) {
  return { ok: true as const, status: 200, result: { cohorts: [...cohorts] } };
}

/** Every fixture cohort is unconfirmed and never confirmed; the detail's gate line only needs one. */
const UNCONFIRMED: InterviewGateState = {
  confirmed: false,
  reason: "never_confirmed",
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: null,
};

function detailOk(cohort: InterviewCohort) {
  return { ok: true as const, status: 200, result: { cohort, gate: UNCONFIRMED } };
}

/** Path-routed mock: the list request is answered with the list, a cohort request with its detail. */
function respond(cohorts: readonly InterviewCohort[]) {
  return async (request: OperatorRequest) => {
    const cohort = cohorts.find((entry) => request.path === cohortRequest(entry.id).path);
    return cohort === undefined ? listOk(cohorts) : detailOk(cohort);
  };
}

const COHORT_C: InterviewCohort = {
  id: "cohort-c",
  kind: "invited",
  guideId: "A1",
  name: "Installers C",
  aiEnabled: false,
  status: "open",
  notes: null,
  createdBy: "user-1",
  createdAt: "2026-11-03T09:00:00Z",
  updatedAt: "2026-11-03T09:00:00Z",
  closedAt: null,
};

beforeEach(() => {
  api.send.mockReset();
  nav.params = new URLSearchParams();
  nav.replace.mockReset();
  list.props = [];
  liveEntry.props = [];
  evidence.mounts = 0;
  exportStub.props = [];
  exportStub.mounts = 0;
});

afterEach(cleanup);

/** The Cohorts region: the picker's <option> duplicates every cohort name, so scope name reads. */
function cohortsRegion(): HTMLElement {
  return screen.getByRole("region", { name: "Cohorts" });
}

describe("EBATT-728 Sprint 2 — ConsoleClient", () => {
  it("case 1: sends exactly listCohortsRequest() once on mount", async () => {
    api.send.mockResolvedValue(listOk([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.send.mock.calls[0][0]).toEqual(listCohortsRequest());
  });

  it("case 2: a 200 with two cohorts renders both names in a table", async () => {
    api.send.mockResolvedValue(listOk([COHORT_A, COHORT_B]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();
    expect(within(cohortsRegion()).getByText("Sign-ups B")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("case 3: a 403 renders the server's message in an alert and no table", async () => {
    api.send.mockResolvedValue({
      ok: false, status: 403, code: null, message: "Operator staff only.", details: {},
    });
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Operator staff only.");
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("case 4: a response for the first request that resolves after the second is ignored", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const first = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    api.send.mockReturnValueOnce(first).mockResolvedValueOnce(listOk([COHORT_B]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(await within(cohortsRegion()).findByText("Sign-ups B")).toBeInTheDocument();

    resolveFirst(listOk([COHORT_A]));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(screen.queryByText("Installers A")).toBeNull();
    expect(within(cohortsRegion()).getByText("Sign-ups B")).toBeInTheDocument();
    expect(api.send.mock.calls[0][0]).toEqual(listCohortsRequest());
    expect(api.send.mock.calls[1][0]).toEqual(listCohortsRequest());
  });

  it("case 5: the role note renders for canWriteGate false and not for true", async () => {
    api.send.mockResolvedValue(listOk([]));
    render(<ConsoleClient canWriteGate={false} aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await screen.findByText(OPERATOR_GATE_ROLE_NOTE)).toBeInTheDocument();
    cleanup();

    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await waitFor(() => expect(api.send).toHaveBeenCalled());
    expect(screen.queryByText(OPERATOR_GATE_ROLE_NOTE)).toBeNull();
  });

  it("case 6: A2 passes through the shell for both values of aiModeReleased", async () => {
    api.send.mockResolvedValue(listOk([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await screen.findByText("AI: enabled, not offered")).toBeInTheDocument();
    cleanup();

    render(<ConsoleClient canWriteGate aiModeReleased viewerUserId="viewer-1" />);
    expect(await screen.findByText("AI: enabled")).toBeInTheDocument();
  });

  it("case 7: clicking Open sets aria-current on that cohort's row only, and reads its detail", async () => {
    api.send.mockImplementation(respond([COHORT_A, COHORT_B]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Installers A" }));
    const rowA = within(cohortsRegion()).getByText("Installers A").closest("tr");
    const rowB = within(cohortsRegion()).getByText("Sign-ups B").closest("tr");
    expect(rowA).toHaveAttribute("aria-current", "true");
    expect(rowB).not.toHaveAttribute("aria-current");
    await waitFor(() => expect(api.send.mock.calls.map(([request]) => request))
      .toContainEqual(cohortRequest("cohort-a")));
  });

  it("case 8: the mounted form creates a cohort, which is selected and re-read from the list", async () => {
    api.send
      .mockResolvedValueOnce(listOk([COHORT_A]))
      .mockResolvedValueOnce({ ok: true, status: 201, result: { cohort: COHORT_C } })
      .mockResolvedValueOnce(listOk([COHORT_A, COHORT_C]))
      .mockResolvedValueOnce(detailOk(COHORT_C));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "New cohort" })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Name"), "Installers C");
    await userEvent.click(screen.getByRole("button", { name: "Create cohort" }));

    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(4));
    expect(api.send.mock.calls[1][0]).toEqual(createCohortRequest(
      cohortCreateBody({ kind: "invited", guideId: "A1", name: "Installers C", aiEnabled: false }),
    ));
    expect(api.send.mock.calls[2][0]).toEqual(listCohortsRequest());
    expect(api.send.mock.calls[3][0]).toEqual(cohortRequest("cohort-c"));
    const rowC = (await within(cohortsRegion()).findByText("Installers C")).closest("tr");
    expect(rowC).toHaveAttribute("aria-current", "true");
  });

  it("case 10: nothing is selected on load, and Open mounts the keyed detail for one cohort at a time", async () => {
    api.send.mockImplementation(respond([COHORT_A, COHORT_B]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();
    expect(screen.queryByText("Reading the cohort…")).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Cohort:/ })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Open Installers A" }));
    expect(await screen.findByRole("heading", { name: "Cohort: Installers A" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Open Sign-ups B" }));
    expect(await screen.findByRole("heading", { name: "Cohort: Sign-ups B" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Cohort: Installers A" })).toBeNull();
  });

  it("case 11: a stored change in the detail re-reads the cohort list", async () => {
    api.send.mockImplementation(async (request: OperatorRequest) =>
      request.init.method === "PATCH" ? detailOk({ ...COHORT_A, status: "closed" }) : respond([COHORT_A])(request));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Open Installers A" }));
    await userEvent.click(screen.getByRole("tab", { name: "Cohort setup" }));
    await userEvent.click(await screen.findByRole("button", { name: "Close cohort" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, close it" }));

    await waitFor(() => {
      const requests: OperatorRequest[] = api.send.mock.calls.map(([request]) => request);
      const patchIndex = requests.findIndex((request) => request.init.method === "PATCH");
      expect(patchIndex).toBeGreaterThanOrEqual(0);
      expect(requests[patchIndex + 1]).toEqual(listCohortsRequest());
    });
    expect(api.send.mock.calls
      .map(([request]) => request)
      .filter((request) => request.init.method === "PATCH"))
      .toContainEqual(patchCohortRequest("cohort-a", { status: "closed" }));
  });

  it("case 9: a refused create leaves the list unchanged and selects nothing", async () => {
    api.send
      .mockResolvedValueOnce(listOk([COHORT_A]))
      .mockResolvedValueOnce({
        ok: false, status: 409, code: "registration_cohort_open",
        message: "An open cohort of this registration kind already exists; close it first",
        details: { code: "registration_cohort_open" },
      });
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Name"), "Installers C");
    await userEvent.click(screen.getByRole("button", { name: "Create cohort" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    expect(api.send).toHaveBeenCalledTimes(2);
    for (const row of screen.getAllByRole("row")) expect(row).not.toHaveAttribute("aria-current");
  });

  it("case 12: the gate panel follows the selected cohort", async () => {
    api.send.mockImplementation(respond([COHORT_A, COHORT_B]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);

    await userEvent.click(await screen.findByRole("button", { name: "Open Installers A" }));
    expect(await screen.findByTestId("gate-checklist")).toHaveAttribute("data-cohort-id", "cohort-a");
    expect(screen.getAllByTestId("gate-checklist")).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Open Sign-ups B" }));
    await waitFor(() => expect(screen.getByTestId("gate-checklist")).toHaveAttribute("data-cohort-id", "cohort-b"));
    expect(screen.getAllByTestId("gate-checklist")).toHaveLength(1);
  });

  it("case 13: the panel receives canWriteGate as given", async () => {
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Installers A" }));
    expect(await screen.findByTestId("gate-checklist")).toHaveAttribute("data-can-write-gate", "true");
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate={false} aiModeReleased={false} viewerUserId="viewer-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Installers A" }));
    expect(await screen.findByTestId("gate-checklist")).toHaveAttribute("data-can-write-gate", "false");
  });

  it("case 14: the mounted panel receives viewerUserId as given (A10)", async () => {
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Open Installers A" }));
    expect(await screen.findByTestId("gate-checklist")).toHaveAttribute("data-viewer-user-id", "viewer-1");
  });

  it("EBATT-730 Sprint 1: case 15 — the response list receives the opened cohort and canWriteGate", async () => {
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();
    expect(list.props.at(-1)).toEqual({ cohortId: null, canRecord: true, viewerUserId: "viewer-1" });
    expect(screen.getAllByTestId("response-list")).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Open Installers A" }));
    await waitFor(() => expect(list.props.at(-1)).toEqual({ cohortId: "cohort-a", canRecord: true, viewerUserId: "viewer-1" }));
    expect(screen.getAllByTestId("response-list")).toHaveLength(1);
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate={false} aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();
    expect(list.props.at(-1)).toEqual({ cohortId: null, canRecord: false, viewerUserId: "viewer-1" });
  });

  it("EBATT-731 Sprint 5: the live-entry form mounts for the opened cohort and survives a refused list re-read", async () => {
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();
    expect(screen.queryByTestId("live-entry-form")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Open Installers A" }));
    await waitFor(() =>
      expect(screen.getByTestId("live-entry-form")).toHaveAttribute("data-cohort-id", "cohort-a"));
    expect(liveEntry.props.at(-1)?.cohort).toEqual(COHORT_A);

    api.send.mockImplementation(async (request: OperatorRequest) =>
      (request.path === listCohortsRequest().path
        ? { ok: false, status: 403, code: "forbidden", message: "Forbidden", details: {} }
        : respond([COHORT_A])(request)));
    const cohorts = screen.getByRole("region", { name: "Cohorts" });
    await userEvent.click(within(cohorts).getByRole("button", { name: "Reload" }));

    await waitFor(() =>
      expect(screen.getByTestId("live-entry-form")).toHaveAttribute("data-cohort-id", ""));
    expect(liveEntry.props.at(-1)?.cohort).toBeNull();
  });

  it("EBATT-730 Sprint 8: the evidence board mounts once, below the response list, and stays mounted", async () => {
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();

    const listRegion = screen.getByTestId("response-list");
    const board = screen.getByTestId("evidence-board");
    expect(screen.getAllByTestId("evidence-board")).toHaveLength(1);
    expect(listRegion.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(evidence.mounts).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Open Installers A" }));
    const live = await screen.findByTestId("live-entry-form");
    expect(screen.getAllByTestId("evidence-board")).toHaveLength(1);
    expect(evidence.mounts).toBe(1);
    expect(board.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("EBATT-730 Sprint 9: the export control follows the opened cohort and canWriteGate", async () => {
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();

    expect(exportStub.props.at(-1)).toEqual({ cohortId: null, canExport: true });
    expect(screen.getAllByTestId("evidence-export")).toHaveLength(1);
    const board = screen.getByTestId("evidence-board");
    const control = screen.getByTestId("evidence-export");
    expect(board.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(exportStub.mounts).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Open Installers A" }));
    await waitFor(() =>
      expect(exportStub.props.at(-1)).toEqual({ cohortId: "cohort-a", canExport: true }));
    expect(exportStub.mounts).toBe(2);
    expect(screen.getAllByTestId("evidence-export")).toHaveLength(1);
    cleanup();

    api.send.mockReset();
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate={false} aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(await within(cohortsRegion()).findByText("Installers A")).toBeInTheDocument();
    await waitFor(() => expect(exportStub.props.at(-1)?.canExport).toBe(false));
  });
});

describe("EBATT-828 Sprint 2 — the tab shell, the picker and the persistent header", () => {
  it("test 1: seven tabs in spec order, Cohorts selected on a bare URL", async () => {
    api.send.mockResolvedValue(listOk([]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await waitFor(() => expect(api.send).toHaveBeenCalled());

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Cohorts", "Cohort setup", "Invitations", "Responses", "Evidence", "Export", "Record an interview",
    ]);
    expect(screen.getByRole("tab", { name: "Cohorts" })).toHaveAttribute("aria-selected", "true");
  });

  it("test 2: clicking a tab replaces the URL and selects it; Cohorts deletes the param", async () => {
    api.send.mockResolvedValue(listOk([]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);

    await userEvent.click(screen.getByRole("tab", { name: "Responses" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/admin-interviews?tab=responses", { scroll: false });
    expect(screen.getByRole("tab", { name: "Responses" })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(screen.getByRole("tab", { name: "Cohorts" }));
    expect(nav.replace).toHaveBeenLastCalledWith("/admin-interviews", { scroll: false });
    expect(screen.getByRole("tab", { name: "Cohorts" })).toHaveAttribute("aria-selected", "true");
  });

  it("test 3: ?tab=responses selects Responses; an unknown or missing param selects Cohorts", async () => {
    api.send.mockResolvedValue(listOk([]));

    nav.params = new URLSearchParams("tab=responses");
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(screen.getByRole("tab", { name: "Responses" })).toHaveAttribute("aria-selected", "true");
    cleanup();

    nav.params = new URLSearchParams("tab=not-a-tab");
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(screen.getByRole("tab", { name: "Cohorts" })).toHaveAttribute("aria-selected", "true");
    cleanup();

    nav.params = new URLSearchParams();
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    expect(screen.getByRole("tab", { name: "Cohorts" })).toHaveAttribute("aria-selected", "true");
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("test 4: ArrowRight/End/Home move the selection and focus", async () => {
    api.send.mockResolvedValue(listOk([]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);

    screen.getByRole("tab", { name: "Cohorts" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    const setup = screen.getByRole("tab", { name: "Cohort setup" });
    expect(setup).toHaveAttribute("aria-selected", "true");
    expect(setup).toHaveFocus();

    await userEvent.keyboard("{End}");
    const record = screen.getByRole("tab", { name: "Record an interview" });
    expect(record).toHaveAttribute("aria-selected", "true");
    expect(record).toHaveFocus();

    await userEvent.keyboard("{Home}");
    const cohorts = screen.getByRole("tab", { name: "Cohorts" });
    expect(cohorts).toHaveAttribute("aria-selected", "true");
    expect(cohorts).toHaveFocus();
  });

  it("test 5: inactive panels carry hidden and a typed Name survives Cohorts → Responses → Cohorts", async () => {
    api.send.mockResolvedValue(listOk([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await within(cohortsRegion()).findByText("Installers A");

    const panels = screen.getAllByRole("tabpanel", { hidden: true });
    expect(panels).toHaveLength(7);
    expect(panels.filter((panel) => panel.hasAttribute("hidden"))).toHaveLength(6);

    await userEvent.type(screen.getByLabelText("Name"), "Draft cohort");
    await userEvent.click(screen.getByRole("tab", { name: "Responses" }));
    expect(screen.getByRole("tabpanel")).toContainElement(screen.getByTestId("response-list"));
    await userEvent.click(screen.getByRole("tab", { name: "Cohorts" }));
    expect(screen.getByLabelText("Name")).toHaveValue("Draft cohort");
  });

  it("test 6: with no cohort the gated panels hint, and the picker selects a cohort for the header", async () => {
    api.send.mockImplementation(respond([COHORT_A]));
    render(<ConsoleClient canWriteGate aiModeReleased={false} viewerUserId="viewer-1" />);
    await within(cohortsRegion()).findByText("Installers A");

    for (const slug of ["cohort-setup", "invitations", "record"]) {
      const panel = Array.from(document.querySelectorAll<HTMLElement>('[role="tabpanel"]'))
        .find((element) => element.id.endsWith(`-panel-${slug}`));
      if (panel === undefined) throw new Error(`no panel for ${slug}`);
      expect(within(panel).getByText("Pick a cohort")).toBeInTheDocument();
    }
    const picker = screen.getByRole("combobox", { name: "Pick a cohort" });
    expect(picker).toBeInTheDocument();

    await userEvent.selectOptions(picker, "cohort-a");
    expect(await screen.findByRole("heading", { name: "Cohort: Installers A" })).toBeInTheDocument();
    await waitFor(() => expect(api.send.mock.calls.map(([request]) => request))
      .toContainEqual(cohortRequest("cohort-a")));
    expect(within(cohortsRegion()).getByText("Installers A").closest("tr"))
      .toHaveAttribute("aria-current", "true");
  });
});

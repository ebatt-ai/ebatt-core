// @vitest-environment jsdom
/**
 * EBATT-535 Sprint 5 — RequirementsConfirmSection: Confirm writes through
 * POST /api/v1/projects/{id}/requirements, and the chat message is posted only
 * after a 2xx (claim ↔ effect). T5-1 … T5-7, plus T5-8 on the card wiring.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { ProjectContext } from "@/lib/project-context/types";
import type { ExtractionInput } from "@/lib/project-documents/extraction-to-requirements";

const activate = vi.fn().mockResolvedValue(undefined);
interface MockProject {
  id: string;
  name: string;
  loadProfile?: {
    presetId: string | null;
    steps: { durationMinutes: number; loadKw: number; label: string }[];
  };
}
let projectMock: MockProject | null;

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project: projectMock, activate, patchContext: vi.fn() }),
}));

import { ChatActionProvider } from "@/components/ai/ChatActionContext";
import { RequirementsConfirmSection } from "@/components/ai/cards/RequirementsConfirmSection";
import { ProjectExtractionCard } from "@/components/ai/cards/project-document-cards";

const sendMessage = vi.fn().mockResolvedValue(undefined);
const fetchMock = vi.fn();
const EXTRACTION = { params: { systemVoltage: 108, totalContinuousLoad: 2500 }, uploadId: "up-1" };
const SAVED_PROJECT = {
  id: "p1", name: "ZR", systemVoltageV: 108, selectedBattery: { batteryId: null },
} as unknown as ProjectContext;

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
const ok200 = (): Response => jsonResponse(200, { success: true, result: { project: SAVED_PROJECT, saved: ["systemVoltageV"] } });

function renderSection(canConfirm = true, extraction: ExtractionInput = EXTRACTION): void {
  render(
    <ChatActionProvider value={{ sendMessage, isAuthenticated: true }}>
      <RequirementsConfirmSection extraction={extraction} canConfirm={canConfirm} />
    </ChatActionProvider>,
  );
}
const confirmButton = (): HTMLElement => screen.getByRole("button", { name: /Confirm & Save to Project/ });

beforeEach(() => {
  projectMock = { id: "p1", name: "ZR" };
  activate.mockClear();
  sendMessage.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RequirementsConfirmSection", () => {
  it("T5-1: should POST the mapper's body to the requirements route once", async () => {
    fetchMock.mockResolvedValue(ok200());
    renderSection();
    await userEvent.click(confirmButton());
    await screen.findByTestId("requirements-saved");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/projects/p1/requirements");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as { values: { systemVoltageV: number }; source: string };
    expect(body.values.systemVoltageV).toBe(108);
    expect(body.source).toBe("spec:up-1");
  });

  it("T5-2: should post the chat message only after the save resolves 2xx", async () => {
    let resolve: (r: Response) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise<Response>((r) => { resolve = r; }));
    renderSection();
    await userEvent.click(confirmButton());
    expect(screen.getByRole("button", { name: /Saving…/ })).toBeDisabled();
    expect(sendMessage).not.toHaveBeenCalled();
    resolve(ok200());
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    const text = sendMessage.mock.calls[0][0] as string;
    expect(text).toContain("System voltage: 108 V");
    expect(text).not.toMatch(/workflow/i);
  });

  it("T5-3: should show an alert and Retry, and send no message, on a 400", async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { success: false, error: { message: "Invalid request body" } }));
    renderSection();
    await userEvent.click(confirmButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("The requirements were not saved: Invalid request body");
    expect(screen.getByRole("button", { name: /Retry/ })).toBeEnabled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("T5-4: should show an alert and Retry, and send no message, on a network error", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    renderSection();
    await userEvent.click(confirmButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to fetch");
    expect(screen.getByRole("button", { name: /Retry/ })).toBeEnabled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("T5-5: should show the open-a-project note, no button and no fetch, with no project", () => {
    projectMock = null;
    renderSection();
    expect(screen.getByText("Open the Assistant from a project to save these values.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("T5-6: should disable the button when canConfirm is false", () => {
    renderSection(false);
    expect(confirmButton()).toBeDisabled();
  });

  it("T5-7: should activate the project and list saved and not-saved values after a 200", async () => {
    fetchMock.mockResolvedValue(ok200());
    renderSection();
    await userEvent.click(confirmButton());
    const panel = await screen.findByTestId("requirements-saved");
    expect(activate).toHaveBeenCalledWith("p1");
    expect(panel).toHaveTextContent("System voltage: 108 V");
    expect(panel).toHaveTextContent("Total Continuous Load (2500)");
  });

  it("T5-8: the extraction card should offer Confirm & Save to Project, not Start Workflow", () => {
    render(
      <ChatActionProvider value={{ sendMessage, isAuthenticated: true }}>
        <ProjectExtractionCard
          data={{
            uploadId: "up-1", filename: "spec.pdf", status: "completed", gapCount: 0, hasGaps: false,
            params: { systemVoltage: 108 },
            gapAnalysis: { criticalGaps: [], optionalGaps: [], completenessPercent: 100, canStartWorkflow: true },
          }}
        />
      </ChatActionProvider>,
    );
    expect(confirmButton()).toBeEnabled();
    expect(screen.queryByText(/Start Workflow/)).toBeNull();
  });

  const CONTINUOUS_ONLY: ExtractionInput = {
    params: { systemVoltage: 108, totalContinuousLoad: 2500, backupDuration: 8 },
    uploadId: "up-1",
  };
  const ONE_STEP = { presetId: null, steps: [{ durationMinutes: 480, loadKw: 270, label: "Total continuous load" }] };
  const THREE_STEPS = {
    presetId: null,
    steps: [
      { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
      { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
      { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
    ],
  };

  it("T5-9: omits a one-step loadProfile against a multi-step project and says so", async () => {
    projectMock = { id: "p1", name: "ZR", loadProfile: THREE_STEPS };
    fetchMock.mockResolvedValue(ok200());
    renderSection(true, CONTINUOUS_ONLY);
    await userEvent.click(confirmButton());
    const panel = await screen.findByTestId("requirements-saved");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { values: Record<string, unknown> };
    expect(body.values).not.toHaveProperty("loadProfile");
    expect(body.values).toHaveProperty("systemVoltageV", 108);
    expect(panel).toHaveTextContent("Load profile not saved:");
    const text = sendMessage.mock.calls[0][0] as string;
    expect(text).toContain("Load profile not saved:");
  });

  it("T5-10: keeps the one-step loadProfile when the project profile is one step", async () => {
    projectMock = { id: "p1", name: "ZR", loadProfile: ONE_STEP };
    fetchMock.mockResolvedValue(ok200());
    renderSection(true, CONTINUOUS_ONLY);
    await userEvent.click(confirmButton());
    const panel = await screen.findByTestId("requirements-saved");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { values: { loadProfile?: { steps: unknown[] } } };
    expect(body.values.loadProfile?.steps).toHaveLength(1);
    expect(panel).not.toHaveTextContent("Load profile not saved:");
    expect(sendMessage.mock.calls[0][0] as string).not.toContain("Load profile not saved:");
  });

  it("T5-11: drops a dangling fieldSources.loadProfile from the omitted body", async () => {
    projectMock = { id: "p1", name: "ZR", loadProfile: THREE_STEPS };
    fetchMock.mockResolvedValue(ok200());
    renderSection(true, {
      ...CONTINUOUS_ONLY,
      sourceMap: { totalContinuousLoad: { uploadId: "up-2" } },
    });
    await userEvent.click(confirmButton());
    await screen.findByTestId("requirements-saved");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      values: Record<string, unknown>;
      fieldSources?: Record<string, string>;
    };
    expect(body.values).not.toHaveProperty("loadProfile");
    expect(body.fieldSources?.loadProfile).toBeUndefined();
  });

  it("T5-12: posts the T1 summary's three steps and says Load profile: 3 steps (EBATT-971)", async () => {
    const T1_971 =
      "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479";
    projectMock = { id: "p1", name: "ZR", loadProfile: ONE_STEP };
    fetchMock.mockResolvedValue(
      jsonResponse(200, {
        success: true,
        result: { project: { ...SAVED_PROJECT, loadProfile: THREE_STEPS }, saved: ["loadProfile"] },
      }),
    );
    renderSection(true, {
      params: { systemVoltage: 108, backupDuration: 8, totalContinuousLoad: 23.15, loadSummary: T1_971 },
      uploadId: "ra971-up-t1",
    });
    await userEvent.click(confirmButton());
    await screen.findByTestId("requirements-saved");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      values: { loadProfile?: { steps: { durationMinutes: number }[] } };
    };
    expect(body.values).toHaveProperty("loadProfile");
    expect(body.values.loadProfile?.steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    const text = sendMessage.mock.calls[0][0] as string;
    expect(text).toContain("Load profile: 3 steps");
  });
});
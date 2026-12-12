// @vitest-environment jsdom
/**
 * EBATT-631 Sprint 1: the panel's `distribution` prop through the REAL useGenerateDrawings. Only the PDF
 * renderer and DrawingSheetPDF are mocked (as useGenerateDrawings.test.ts does); DrawingsPanel.test.tsx
 * mocks the hook, so it cannot see the compose body. The prepare fetch answers 500, so `generate` throws
 * after one call and only the prepare body is read. Fixtures are copied, not imported from sibling tests.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import React from "react";

vi.mock("@react-pdf/renderer", () => ({
  pdf: () => ({ toBlob: async () => new Blob(["%PDF"], { type: "application/pdf" }) }),
}));
vi.mock("@/components/pdf/drawing/DrawingSheetPDF", () => ({ DrawingSheetPDF: () => null }));

import { TWO_STRING_TWO_BUS } from "@/lib/distribution/fixtures/two-string-two-bus";
import DrawingsPanel, { type DrawingsPanelProps } from "../DrawingsPanel";

/** Copied from DrawingsPanel.test.tsx. */
const props: DrawingsPanelProps = {
  projectId: "proj-1",
  systemData: {} as DrawingsPanelProps["systemData"],
  room: { roomLengthM: 0, roomWidthM: 0, cabinets: [], ports: [] },
  electrical: {
    systemVoltageV: null, cellsInSeries: null, designMargin: null, agingFactor: null,
    temperatureCorrection: null, model: null, manufacturer: null, chemistry: null, blockVoltageV: null,
    cellCount: null, capacityAh: null, weightKg: null, seriesGroups: null, parallelGroups: null, quantity: null,
  },
  issueDate: "2026-06-13",
};
const PRE_CHANGE_KEYS = ["systemData", "room", "electrical", "issueDate"];

/** Renders the panel, clicks Generate and returns the parsed prepare body. */
async function prepareBody(extra: Partial<DrawingsPanelProps>): Promise<Record<string, unknown>> {
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 500 }));
  render(<DrawingsPanel {...props} {...extra} />);
  fireEvent.click(screen.getByRole("button", { name: /generate drawings/i }));
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  const [url, init] = fetchSpy.mock.calls[0];
  expect(String(url)).toBe("/api/v1/projects/proj-1/drawings/prepare");
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EBATT-631 DrawingsPanel distribution through the real hook", () => {
  it("should send the pre-change body keys without the prop (case 1)", async () => {
    expect(Object.keys(await prepareBody({}))).toEqual(PRE_CHANGE_KEYS);
  });

  it("should omit the key for a null topology, never send null (case 2)", async () => {
    const body = await prepareBody({ distribution: null });
    expect("distribution" in body).toBe(false);
    expect(Object.keys(body)).toEqual(PRE_CHANGE_KEYS);
  });

  it("should send the topology as the body's last key (case 3)", async () => {
    const body = await prepareBody({ distribution: TWO_STRING_TWO_BUS });
    expect(body.distribution).toEqual(TWO_STRING_TWO_BUS);
    expect(Object.keys(body).at(-1)).toBe("distribution");
  });
});

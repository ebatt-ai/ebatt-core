// @vitest-environment jsdom
/**
 * EBATT-556 Sprint 1 (#1236) — SavedRequirementsCard / SelectedBatteryCard,
 * their getToolCard routing, and the project-record helpers they read.
 *
 * The saveProjectRequirements fixture's projectRecord is built with the REAL
 * renderProjectRecord(buildProjectRecord(...)), so the line format the card
 * parses is pinned by the renderer that produces it (SPEC §7 coupling risk).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { SavedRequirementsCard, SelectedBatteryCard } from "../project-write-cards";
import type { SavedRequirementsOutput } from "../project-write-cards";
import { getToolCard } from "../../ToolResultCard";
import { buildProjectRecord, heldLabel, recordLineValue, renderProjectRecord } from "@/lib/ai/project-record";
import { REQUIREMENT_FIELDS } from "@/lib/project-context/requirement-fields";
import { buildProjectNotFoundResult } from "@/lib/ai/tools/auth-required";
import type { ProjectContext } from "@/lib/project-context/types";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** 200 for the fixture battery; records every URL. */
function installBatteryFetch(urls: string[]): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, result: { battery: { review_status: "unreviewed" } } }),
      } as unknown as Response;
    }),
  );
}

function pc(partial: Partial<ProjectContext>): ProjectContext {
  return { id: "p", stage: 9, name: "t", application: null, ...partial } as unknown as ProjectContext;
}

// designLifeYears is a sizing field (requirement-fields.ts:51-53), so it lives in sizingInputs.
const RECORD = renderProjectRecord(
  buildProjectRecord(
    pc({
      systemVoltageV: 108,
      backupTimeMinutes: 480,
      sizingInputs: { designLifeYears: 20 },
      requirementsProvenance: { designLifeYears: { source: "user" } },
    } as unknown as Partial<ProjectContext>),
  ),
);

const SAVED_OUT: SavedRequirementsOutput = {
  saved: ["systemVoltageV", "backupTimeMinutes", "designLifeYears"],
  projectRecord: RECORD,
};

const BATTERY_LINE =
  "EBATT-542 Fixture Co F-100 (VRLA, 12 V, 100 Ah per unit), 9 in series × 2 parallel strings = 18 units";

/** The [label, value] pairs a ResultTable rendered, in order. */
function rowPairs(container: HTMLElement): [string, string][] {
  const dts = Array.from(container.querySelectorAll("dt"));
  const dds = Array.from(container.querySelectorAll("dd"));
  return dts.map((dt, i) => [dt.textContent ?? "", dds[i]?.textContent ?? ""]);
}

describe("SavedRequirementsCard", () => {
  it("should list each saved field by its record label and value, without the source tag", () => {
    // Guard: the fixture really carries a source tag, so the strip below is not vacuous.
    expect(RECORD.find((l) => l.startsWith("- Design life: "))).toContain("[source: user]");

    const { container } = render(<SavedRequirementsCard data={SAVED_OUT} />);
    expect(screen.getByTestId("saved-requirements-card-shell")).toBeInTheDocument();
    expect(screen.getByText("Saved to project: 3 fields")).toBeInTheDocument();
    expect(rowPairs(container)).toEqual([
      ["System voltage", "108 V DC"],
      ["Backup time", "480 min"],
      ["Design life", "20 years"],
    ]);
    expect(container.textContent).not.toContain("[source");
  });

  it("should show a saved field with no record line as cleared", () => {
    const { container } = render(<SavedRequirementsCard data={{ saved: ["redundancy"], projectRecord: [] }} />);
    expect(screen.getByText("Saved to project: 1 field")).toBeInTheDocument();
    expect(rowPairs(container)).toEqual([["Redundancy", "cleared"]]);
  });

  it("should not render the raw JSON of the tool result", () => {
    const { container } = render(<SavedRequirementsCard data={SAVED_OUT} />);
    expect(container.textContent).not.toContain('"saved"');
    expect(container.textContent).not.toContain("{");
  });

  it("should render zero fields for malformed stored output without throwing", () => {
    render(<SavedRequirementsCard data={{ saved: "x", projectRecord: null }} />);
    expect(screen.getByText("Saved to project: 0 fields")).toBeInTheDocument();
  });
});

describe("SelectedBatteryCard", () => {
  it("should show the selected battery line under the record label", () => {
    const { container } = render(<SelectedBatteryCard data={{ saved: true, selectedBattery: BATTERY_LINE }} />);
    expect(screen.getByTestId("selected-battery-card-shell")).toBeInTheDocument();
    expect(screen.getByText("Battery saved to project")).toBeInTheDocument();
    expect(rowPairs(container)).toEqual([["Selected battery", BATTERY_LINE]]);
    expect(container.textContent).toContain("= 18 units");
  });

  it("should print the review status line for a catalogue battery id (EBATT-719 Sprint 5)", async () => {
    const urls: string[] = [];
    installBatteryFetch(urls);
    const { container } = render(
      <SelectedBatteryCard data={{ saved: true, selectedBattery: BATTERY_LINE, batteryId: "812" }} />,
    );
    const line = await screen.findByTestId("battery-review-status-line");
    expect(line).toHaveTextContent("Battery data review status: unreviewed");
    expect(rowPairs(container)).toEqual([["Selected battery", BATTERY_LINE]]);
    expect(urls).toEqual(["/api/v1/batteries/812"]);
  });

  it("should render exactly as before, and make no request, for an output without batteryId", () => {
    const fetchStub = vi.fn(async () => {
      throw new Error("no battery read expected for a pre-spec output");
    });
    vi.stubGlobal("fetch", fetchStub);
    const { container } = render(<SelectedBatteryCard data={{ saved: true, selectedBattery: BATTERY_LINE }} />);
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();
    expect(fetchStub).not.toHaveBeenCalled();
    expect(rowPairs(container)).toEqual([["Selected battery", BATTERY_LINE]]);
    expect(container.textContent).toContain("= 18 units");
  });

  it("should treat an explicit null or a user-battery id as no catalogue battery", () => {
    const fetchStub = vi.fn(async () => {
      throw new Error("no battery read expected without a catalogue id");
    });
    vi.stubGlobal("fetch", fetchStub);
    const { container, rerender } = render(
      <SelectedBatteryCard data={{ saved: true, selectedBattery: BATTERY_LINE, batteryId: null }} />,
    );
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();
    rerender(<SelectedBatteryCard data={{ saved: true, selectedBattery: BATTERY_LINE, batteryId: "ub-1" }} />);
    expect(screen.queryByTestId("battery-review-status-line")).toBeNull();
    expect(fetchStub).not.toHaveBeenCalled();
    expect(rowPairs(container)).toEqual([["Selected battery", BATTERY_LINE]]);
  });

  it("should show recorded when the stored battery line is null or blank", () => {
    const { container, rerender } = render(<SelectedBatteryCard data={{ saved: true, selectedBattery: null }} />);
    expect(rowPairs(container)).toEqual([["Selected battery", "recorded"]]);
    rerender(<SelectedBatteryCard data={{ saved: true, selectedBattery: "   " }} />);
    expect(rowPairs(container)).toEqual([["Selected battery", "recorded"]]);
  });
});

describe("getToolCard routing for the project write tools", () => {
  it("should route both write tools to their cards and errors to the error branch first", () => {
    expect(getToolCard("saveProjectRequirements", SAVED_OUT).type).toBe(SavedRequirementsCard);
    expect(getToolCard("selectProjectBattery", { saved: true, selectedBattery: BATTERY_LINE }).type).toBe(
      SelectedBatteryCard,
    );
    expect(getToolCard("saveProjectRequirements", { error: "x" }).type).not.toBe(SavedRequirementsCard);
    expect(getToolCard("selectProjectBattery", { error: "x" }).type).not.toBe(SelectedBatteryCard);
    const notFound = buildProjectNotFoundResult("p");
    expect(getToolCard("saveProjectRequirements", notFound).type).not.toBe(SavedRequirementsCard);
    expect(getToolCard("selectProjectBattery", notFound).type).not.toBe(SelectedBatteryCard);
  });
});

describe("heldLabel / recordLineValue", () => {
  it("should give every requirement field a record label and return unknown keys as-is", () => {
    for (const f of REQUIREMENT_FIELDS) {
      const label = heldLabel(f);
      expect(typeof label).toBe("string");
      expect(label.length).toBeGreaterThan(0);
      expect(label).not.toBe(f);
    }
    expect(heldLabel("selectedBattery")).toBe("Selected battery");
    expect(heldLabel("notAField")).toBe("notAField");
    // Stored history is untrusted: a prototype key must not resolve to Object.prototype.
    expect(heldLabel("constructor")).toBe("constructor");
  });

  it("should read only the line for its own label and strip the source tag", () => {
    expect(recordLineValue([], "systemVoltageV")).toBeNull();
    expect(recordLineValue(["- Design margin: 1.25"], "designLifeYears")).toBeNull();
    expect(recordLineValue(["- Design life: 20 years [source: user]"], "designLifeYears")).toBe("20 years");
  });
});

// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import ContextSummaryCard from "../ContextSummaryCard";
import type { ProjectContext } from "@/lib/project-context/types";
import { SUMMARY_FIELDS } from "@/lib/project-workspace/field-links";
import { REQUIREMENT_FIELDS } from "@/lib/project-context/requirement-fields";

const PROJECT_ID = "proj-320-abc";

/**
 * Minimal ProjectContext fixture — only the fields the card reads are real; the
 * cast keeps the test from hand-writing all ~60 interface fields (the
 * StageRail.test.tsx fixture-minimalism convention). Deterministic: no time,
 * no random data.
 */
function makeProject(overrides: Partial<ProjectContext>): ProjectContext {
  return {
    id: PROJECT_ID,
    systemVoltageV: null,
    chemistryPreference: null,
    backupTimeMinutes: null,
    temperatureRangeC: null,
    redundancy: null,
    selectedBattery: { batteryId: null, snapshot: null },
    ...overrides,
  } as ProjectContext;
}

// Codepoint-explicit expected fragments (unambiguous vs a raw glyph in source):
const MINUS = String.fromCharCode(0x2212); // U+2212 MINUS SIGN (not ASCII "-")
const DEGREE = String.fromCharCode(0x00b0); // U+00B0 DEGREE SIGN

afterEach(cleanup);

describe("ContextSummaryCard", () => {
  it("renders a populated system voltage as a link to the sizing tool", () => {
    const { container } = render(
      <ContextSummaryCard project={makeProject({ systemVoltageV: 48 })} />,
    );
    const row = container.querySelector('[data-field="System voltage"]');
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain("48 V");
    const anchor = row?.querySelector("a");
    expect(anchor?.getAttribute("href")).toContain(
      `/tools/ieee-485-battery-sizing?projectId=${PROJECT_ID}`,
    );
    expect(anchor?.getAttribute("data-empty")).toBeNull();
  });

  it("renders an unset chemistry as 'Not set' that still links to the sizing tool", () => {
    const { container } = render(
      <ContextSummaryCard project={makeProject({ chemistryPreference: null })} />,
    );
    const anchor = container.querySelector('[data-field="Chemistry"] a');
    expect(anchor?.textContent).toBe("Not set");
    expect(anchor?.getAttribute("data-empty")).toBe("true");
    expect(anchor?.getAttribute("href")).toContain(
      `/tools/ieee-485-battery-sizing?projectId=${PROJECT_ID}`,
    );
  });

  it("formats the temperature range with a U+2212 minus and U+00B0 degree sign", () => {
    const { container } = render(
      <ContextSummaryCard
        project={makeProject({ temperatureRangeC: { min: -10, max: 40 } })}
      />,
    );
    const text = container.querySelector('[data-field="Temperature range"] a')
      ?.textContent;
    expect(text).toBe(`${MINUS}10 to 40 ${DEGREE}C`);
  });

  it("uses the typographic minus, never an ASCII hyphen, in the temperature", () => {
    const { container } = render(
      <ContextSummaryCard
        project={makeProject({ temperatureRangeC: { min: -10, max: 40 } })}
      />,
    );
    const text = container.querySelector('[data-field="Temperature range"] a')
      ?.textContent;
    expect(text).not.toContain("-10"); // ASCII hyphen-minus U+002D
    expect(text).toContain(MINUS); // U+2212
  });

  it("links a selected battery to battery-search and shows 'Not set' when none chosen", () => {
    const withBattery = render(
      <ContextSummaryCard
        project={makeProject({
          selectedBattery: {
            batteryId: "bat-1",
            snapshot: { model: "GXL-200" },
          } as ProjectContext["selectedBattery"],
        })}
      />,
    );
    const anchor = withBattery.container.querySelector(
      '[data-field="Selected battery"] a',
    );
    expect(anchor?.textContent).toBe("GXL-200");
    expect(anchor?.getAttribute("href")).toContain(
      `/battery-search?projectId=${PROJECT_ID}`,
    );
    cleanup();

    const withoutBattery = render(
      <ContextSummaryCard project={makeProject({})} />,
    );
    const emptyAnchor = withoutBattery.container.querySelector(
      '[data-field="Selected battery"] a',
    );
    expect(emptyAnchor?.textContent).toBe("Not set");
    expect(emptyAnchor?.getAttribute("data-empty")).toBe("true");
  });

  it("T6-1: formats the five sizing inputs, the temperature with a U+2212 minus", () => {
    const { container } = render(
      <ContextSummaryCard
        project={makeProject({
          sizingInputs: {
            agingFactor: 1.25,
            designMarginFactor: 1.15,
            designLifeYears: 10,
            endOfDischargeVpc: 1.85,
            sizingTemperatureC: -5,
          },
        })}
      />,
    );
    const text = (label: string): string | null | undefined =>
      container.querySelector(`[data-field="${label}"] a`)?.textContent;
    expect(text("Aging factor")).toBe("1.25");
    expect(text("Design margin")).toBe("15 %");
    expect(text("Design life")).toBe("10 years");
    expect(text("End-of-discharge voltage")).toBe("1.85 V/cell");
    expect(text("Sizing temperature")).toBe(`${MINUS}5 ${DEGREE}C`);
  });

  it("T6-2: shows 'Not set' on the eight new rows when the fixture omits them", () => {
    const { container } = render(<ContextSummaryCard project={makeProject({})} />);
    const labels = [
      "Application", "Standards", "Load profile", "Sizing temperature",
      "Aging factor", "End-of-discharge voltage", "Design margin", "Design life",
    ];
    for (const label of labels) {
      const anchor = container.querySelector(`[data-field="${label}"] a`);
      expect(anchor?.textContent).toBe("Not set");
      expect(anchor?.getAttribute("data-empty")).toBe("true");
    }
  });

  it("T6-3: joins standards and counts load-profile steps", () => {
    const { container } = render(
      <ContextSummaryCard
        project={makeProject({
          standards: ["IEEE-485", "IEEE-1375"],
          loadProfile: {
            presetId: null,
            steps: [
              { durationMinutes: 1, loadKw: 7.9 },
              { durationMinutes: 478, loadKw: 2.5 },
              { durationMinutes: 1, loadKw: 13.3 },
            ],
          } as ProjectContext["loadProfile"],
        })}
      />,
    );
    expect(container.querySelector('[data-field="Standards"] a')?.textContent).toBe(
      "IEEE-485, IEEE-1375",
    );
    expect(container.querySelector('[data-field="Load profile"] a')?.textContent).toBe(
      "3 steps",
    );
  });

  it("T6-4: the rows together cover every requirement field", () => {
    const covered = new Set(SUMMARY_FIELDS.flatMap((row) => row.fields));
    expect(covered).toEqual(new Set(REQUIREMENT_FIELDS));
  });

  it("should render the battery review status line for an unreviewed battery", () => {
    const { container } = render(
      <ContextSummaryCard project={makeProject({})} batteryReviewStatus="unreviewed" />,
    );
    const line = container.querySelector('[data-testid="context-summary-battery-review"]');
    expect(line).not.toBeNull();
    expect(line?.textContent).toBe("Battery data review status: unreviewed");
  });

  it("should render 'not available' for an unavailable battery", () => {
    const { container } = render(
      <ContextSummaryCard project={makeProject({})} batteryReviewStatus="unavailable" />,
    );
    expect(
      container.querySelector('[data-testid="context-summary-battery-review"]')?.textContent,
    ).toBe("Battery data review status: not available");
  });

  it("should render no status line without the prop or with null, leaving the rows unchanged", () => {
    const withoutProp = render(<ContextSummaryCard project={makeProject({})} />);
    expect(
      withoutProp.container.querySelector('[data-testid="context-summary-battery-review"]'),
    ).toBeNull();
    expect(
      withoutProp.container.querySelector('[data-field="Selected battery"] a')?.textContent,
    ).toBe("Not set");
    cleanup();

    const withNull = render(
      <ContextSummaryCard project={makeProject({})} batteryReviewStatus={null} />,
    );
    expect(
      withNull.container.querySelector('[data-testid="context-summary-battery-review"]'),
    ).toBeNull();
  });
});

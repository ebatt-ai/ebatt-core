// @vitest-environment jsdom
/**
 * EBATT-631 Sprint 3 (spec §5 S3, cases 1–7): the Distribution & Switching tab body on a stub StudioDistribution.
 * No draft, a valid draft, editing, an invalid draft, the save states, root issues, and the copy's claim rule.
 * fetch is stubbed so the real catalogue hook can never reach the network (no picker is opened here).
 */
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import {
  DISTRIBUTION_STALE_NOTE, DISTRIBUTION_TAB_NOTE, DISTRIBUTION_TAB_TITLE, REMOVE_TOPOLOGY, SAVE_TOPOLOGY, START_TOPOLOGY,
  STARTER_TOPOLOGY, addBus, addBusTie, topologyIssues,
} from "@/lib/distribution/topology-edit";
import { TWO_STRING_TWO_BUS } from "@/lib/distribution/fixtures/two-string-two-bus";
import { TOPOLOGY_SAVE_TEXT } from "../../studio-selection-distribution";
import type { StudioDistribution } from "../../use-studio-distribution";
import { DistributionTab } from "../DistributionTab";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("no network in unit test"))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A StudioDistribution with no topology, idle, every action a vi.fn(); `over` replaces fields. */
function stub(over: Partial<StudioDistribution> = {}): StudioDistribution {
  return {
    draft: null, effective: null, issues: {}, bomLines: [], saveState: "idle",
    start: vi.fn(), edit: vi.fn(), remove: vi.fn(), carry: vi.fn(), queue: vi.fn(), saveTopology: vi.fn(),
    ...over,
  };
}

/** Renders the tab for `dist`, with a counter of test ids by prefix. */
function setup(dist: StudioDistribution) {
  const view = render(<DistributionTab dist={dist} />);
  const count = (prefix: string): number => view.container.querySelectorAll(`[data-testid^="${prefix}"]`).length;
  const save = (): HTMLButtonElement => view.getByTestId("dist-tab-save") as HTMLButtonElement;
  return { ...view, count, save };
}

const VALID = stub({ draft: TWO_STRING_TWO_BUS, effective: TWO_STRING_TWO_BUS });
const INVALID_DRAFT = addBusTie(addBus(STARTER_TOPOLOGY));

describe("DistributionTab (EBATT-631 S3)", () => {
  it("should show the title, the note and Start a topology with no draft, and no editor, preview or stale banner", () => {
    const dist = stub();
    const s = setup(dist);
    expect(s.getByRole("heading", { level: 2 }).textContent).toBe(DISTRIBUTION_TAB_TITLE);
    expect(s.getByTestId("dist-tab-note").textContent).toBe(DISTRIBUTION_TAB_NOTE);
    fireEvent.click(s.getByTestId("dist-tab-start"));
    expect(dist.start).toHaveBeenCalledTimes(1);
    expect(s.container.querySelector('[data-testid^="dist-edit-"]')).toBeNull();
    expect(s.queryByTestId("dist-sld-preview")).toBeNull();
    expect(s.queryByTestId("dist-tab-stale")).toBeNull();
    expect(s.save().disabled).toBe(false);
    expect(s.save().textContent).toBe(SAVE_TOPOLOGY);
  });

  it("should render the editors and the preview of a valid draft with no stale banner", () => {
    const s = setup(VALID);
    for (const id of ["dist-edit-bus-B1", "dist-edit-bustie", "dist-edit-feeder-F3"]) expect(s.getByTestId(id)).toBeTruthy();
    expect(s.getByTestId("dist-sld-preview")).toBeTruthy();
    expect([s.count("dist-sld-bus-"), s.count("dist-sld-string-"), s.count("dist-sld-device-")]).toEqual([2, 2, 10]);
    expect(s.queryByTestId("dist-tab-stale")).toBeNull();
    expect(s.queryByTestId("dist-tab-start")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("should call edit with addBus(draft) on Add bus and remove on Remove topology", () => {
    const dist = stub({ draft: TWO_STRING_TWO_BUS, effective: TWO_STRING_TWO_BUS });
    const s = setup(dist);
    fireEvent.click(s.getByTestId("dist-edit-add-bus"));
    expect(vi.mocked(dist.edit).mock.lastCall?.[0]).toEqual(addBus(TWO_STRING_TWO_BUS));
    expect(s.getByTestId("dist-tab-remove").textContent).toBe(REMOVE_TOPOLOGY);
    fireEvent.click(s.getByTestId("dist-tab-remove"));
    expect(dist.remove).toHaveBeenCalledTimes(1);
  });

  it("should show the stale banner, disable Save and preview the effective topology for an invalid draft", () => {
    const issues = topologyIssues(INVALID_DRAFT);
    expect(Object.keys(issues).length).toBeGreaterThan(0);
    const s = setup(stub({ draft: INVALID_DRAFT, effective: STARTER_TOPOLOGY, issues }));
    expect(s.getByTestId("dist-tab-stale").textContent).toBe(DISTRIBUTION_STALE_NOTE);
    expect(s.save().disabled).toBe(true);
    expect(s.count("dist-sld-bus-")).toBe(1);
  });

  const STATES = Object.keys(TOPOLOGY_SAVE_TEXT) as (keyof typeof TOPOLOGY_SAVE_TEXT)[];
  it.each(STATES)("should show the %s save text and disable Save only while saving", (saveState) => {
    const dist = stub({ ...VALID, saveState, saveTopology: vi.fn() });
    const s = setup(dist);
    expect(s.getByTestId("dist-tab-save-state").textContent).toBe(TOPOLOGY_SAVE_TEXT[saveState]);
    expect(s.save().disabled).toBe(saveState === "saving");
    fireEvent.click(s.save());
    expect(dist.saveTopology).toHaveBeenCalledTimes(saveState === "saving" ? 0 : 1);
  });

  it("should show no save text when idle, and disable Save for an invalid draft while idle", () => {
    const s = setup(stub({ draft: INVALID_DRAFT, effective: STARTER_TOPOLOGY, issues: topologyIssues(INVALID_DRAFT) }));
    expect(s.queryByTestId("dist-tab-save-state")).toBeNull();
    expect(s.save().disabled).toBe(true);
  });

  it("should show an issue at the root path", () => {
    const s = setup(stub({ ...VALID, issues: { "": ["root problem"] } }));
    expect(s.container.textContent).toContain("root problem");
  });

  it("should keep every tab and save string free of digits and of coordinated or compliant", () => {
    const texts = [
      DISTRIBUTION_TAB_TITLE, DISTRIBUTION_TAB_NOTE, DISTRIBUTION_STALE_NOTE, START_TOPOLOGY, SAVE_TOPOLOGY, REMOVE_TOPOLOGY,
      ...Object.values(TOPOLOGY_SAVE_TEXT),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(/\d/);
      expect(text).not.toMatch(/coordinated|compliant/i);
    }
    expect(DISTRIBUTION_TAB_NOTE).toContain("No fault current, protection coordination or cable sizing is calculated");
  });
});

// @vitest-environment jsdom
/**
 * EBATT-633 Sprint 6 (spec §5 S6, cases 1–7): the bus-tie, changeovers and feeders editor with a stub catalogue (no
 * fetch). Two-bus hints, the fixture's rows, pair selects and issues, the changeover guard, feeder edits, limits, no claim.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { DistributionTopology } from "@/lib/distribution/topology-schema";
import { STARTER_TOPOLOGY, addBus, addChangeover, addFeeder, removeChangeover, removeFeeder } from "@/lib/distribution/topology-edit";
import { TWO_STRING_TWO_BUS } from "@/lib/distribution/fixtures/two-string-two-bus";
import { TopologyLinksEditor } from "../TopologyLinksEditor";

afterEach(cleanup);

/** Redeclared from scripts/verify-ebatt-627-distswmodel.ts:51 (a script, not an export). */
const CLAIM_WORDS = /coordinat|complian|fault|short-circuit|prospective/i;
const KA_FIGURE = /\d\s*kA\b/;

/** Unmounts any earlier render, then renders the editor for `topology` with `issues` (the S5 test's setup). */
function setup(topology: DistributionTopology = STARTER_TOPOLOGY, issues: Record<string, string[]> = {}) {
  cleanup();
  const onChange = vi.fn();
  const view = render(<TopologyLinksEditor topology={topology} issues={issues} catalogue={{ byType: {}, request: vi.fn() }}
    onChange={onChange} />);
  const lastCall = (): DistributionTopology => vi.mocked(onChange).mock.lastCall?.[0] as DistributionTopology;
  const click = (id: string): void => { fireEvent.click(view.getByTestId(id)); };
  const change = (id: string, value: string): void => { fireEvent.change(view.getByTestId(id), { target: { value } }); };
  return { ...view, onChange, lastCall, click, change };
}

/** `op` applied `n` times. */
const times = (n: number, op: (t: DistributionTopology) => DistributionTopology, t: DistributionTopology): DistributionTopology =>
  Array.from({ length: n }).reduce<DistributionTopology>((acc) => op(acc), t);

describe("TopologyLinksEditor (EBATT-633 S6)", () => {
  it("should disable the bus-tie and changeover adds on one bus with the two-bus hints, and add a blank feeder on B1", () => {
    const s = setup();
    expect(s.getByTestId("dist-edit-add-bustie")).toHaveProperty("disabled", true);
    expect(s.getByTestId("dist-edit-add-changeover")).toHaveProperty("disabled", true);
    expect(s.container.textContent).toContain("A bus-tie needs two buses");
    expect(s.container.textContent).toContain("A changeover needs two buses");
    s.click("dist-edit-add-feeder");
    expect(s.lastCall().feeders).toEqual([{ id: "F1", from: "B1", load: "" }]);
  });

  it("should render the fixture's bus-tie, changeover and feeder rows, and no bus-tie add", () => {
    const s = setup(TWO_STRING_TWO_BUS);
    for (const id of ["bustie", "changeover-C1", "feeder-F1", "feeder-F2", "feeder-F3"]) expect(s.getByTestId(`dist-edit-${id}`)).toBeTruthy();
    expect(s.queryByTestId("dist-edit-add-bustie")).toBeNull();
  });

  it("should edit the bus-tie's buses, show its pair issue, remove it, and render its device as required", () => {
    const s = setup(TWO_STRING_TWO_BUS);
    s.change("dist-edit-bustie-bus-1", "B1");
    expect(s.lastCall().busTie?.buses).toEqual(["B1", "B1"]);
    expect(s.queryByTestId("dist-device-T1-device-remove")).toBeNull();
    const flagged = setup(TWO_STRING_TWO_BUS, { "busTie.buses": ["a bus-tie joins two distinct buses"] });
    expect(flagged.getByTestId("dist-edit-bustie").textContent).toContain("a bus-tie joins two distinct buses");
    flagged.click("dist-edit-bustie-remove");
    expect(flagged.lastCall()).not.toHaveProperty("busTie");
  });

  it("should block removing a changeover a feeder is fed from, naming it, and remove it once nothing is", () => {
    const s = setup(TWO_STRING_TWO_BUS);
    expect(s.getByTestId("dist-edit-changeover-C1-remove")).toHaveProperty("disabled", true);
    expect(s.getByTestId("dist-edit-changeover-C1").textContent).toContain("In use by F3: move or remove those first");
    const free = removeFeeder(TWO_STRING_TWO_BUS, "F3");
    const f = setup(free);
    expect(f.getByTestId("dist-edit-changeover-C1-remove")).toHaveProperty("disabled", false);
    f.click("dist-edit-changeover-C1-remove");
    expect(f.lastCall()).toEqual(removeChangeover(free, "C1"));
  });

  it("should offer bus then changeover sources, edit a load, offer the feeder kinds, and always allow Remove", () => {
    const s = setup(TWO_STRING_TWO_BUS);
    const options = (id: string, key: "value" | "textContent"): (string | null)[] =>
      [...s.getByTestId(id).querySelectorAll("option")].map((o) => o[key]);
    expect(options("dist-edit-feeder-F3-from", "value")).toEqual(["B1", "B2", "C1"]);
    expect(options("dist-device-F2-device-kind", "textContent")).toEqual(["Fuse", "Circuit breaker", "DC distribution"]);
    s.change("dist-edit-feeder-F1-load", "Rectifier shelf");
    expect(s.lastCall().feeders[0].load).toBe("Rectifier shelf");
    expect(s.getByTestId("dist-edit-feeder-F2-remove")).toHaveProperty("disabled", false);
    s.click("dist-edit-feeder-F2-remove");
    expect(s.lastCall().feeders.map((f) => f.id)).toEqual(["F1", "F3"]);
  });

  it("should disable Add feeder at 24 feeders and Add changeover at 4 changeovers", () => {
    const t24 = times(24, addFeeder, STARTER_TOPOLOGY);
    expect(t24.feeders).toHaveLength(24);
    const s = setup(t24);
    expect(s.getByTestId("dist-edit-add-feeder")).toHaveProperty("disabled", true);
    expect(s.container.textContent).toContain("Up to 24 feeders");
    const c4 = setup(times(4, addChangeover, addBus(STARTER_TOPOLOGY)));
    expect(c4.getByTestId("dist-edit-add-changeover")).toHaveProperty("disabled", true);
    expect(c4.container.textContent).toContain("Up to 4 changeovers");
  });

  it("should render no claim words and no kA figure for the fixture", () => {
    const text = setup(TWO_STRING_TWO_BUS).container.textContent ?? "";
    expect(text).not.toMatch(CLAIM_WORDS);
    expect(text).not.toMatch(KA_FIGURE);
  });
});

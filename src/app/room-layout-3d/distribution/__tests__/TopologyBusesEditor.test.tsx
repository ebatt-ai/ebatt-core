// @vitest-environment jsdom
/**
 * EBATT-633 Sprint 5 (spec §5 S5, cases 1–8): the buses, strings and LVD editor with a stub catalogue (no fetch).
 * Removal guards, add limits, the On bus selects, an isolator slot, the fixture, a stored-but-stale tag, no claim text.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { DistributionTopology } from "@/lib/distribution/topology-schema";
import { STARTER_TOPOLOGY, removeBus } from "@/lib/distribution/topology-edit";
import { TWO_STRING_TWO_BUS } from "@/lib/distribution/fixtures/two-string-two-bus";
import { TopologyBusesEditor } from "../TopologyBusesEditor";

afterEach(cleanup);

/** Redeclared from scripts/verify-ebatt-627-distswmodel.ts:51 (a script, not an export). */
const CLAIM_WORDS = /coordinat|complian|fault|short-circuit|prospective/i;
const TWO_BUSES = { ...STARTER_TOPOLOGY, buses: [{ id: "B1" }, { id: "B2" }] };

/** Unmounts any earlier render, then renders the editor for `topology` with `issues`. */
function setup(topology: DistributionTopology = STARTER_TOPOLOGY, issues: Record<string, string[]> = {}) {
  cleanup();
  const onChange = vi.fn();
  const view = render(<TopologyBusesEditor topology={topology} issues={issues} catalogue={{ byType: {}, request: vi.fn() }}
    onChange={onChange} />);
  const lastCall = (): DistributionTopology => vi.mocked(onChange).mock.lastCall?.[0] as DistributionTopology;
  const click = (id: string): void => { fireEvent.click(view.getByTestId(id)); };
  const change = (id: string, value: string): void => { fireEvent.change(view.getByTestId(id), { target: { value } }); };
  return { ...view, onChange, lastCall, click, change };
}

describe("TopologyBusesEditor (EBATT-633 S5)", () => {
  it("should block removing the starter's bus and string with the reason, and add a blank LVD on B1", () => {
    const s = setup();
    expect(s.getByTestId("dist-edit-bus-B1-remove")).toHaveProperty("disabled", true);
    expect(s.getByTestId("dist-edit-bus-B1").textContent).toContain("In use by S1: move or remove those first");
    expect(s.getByTestId("dist-edit-string-S1-remove")).toHaveProperty("disabled", true);
    expect(s.getByTestId("dist-edit-string-S1").textContent).toContain("A topology needs at least one battery string");
    s.click("dist-edit-add-lvd");
    expect(s.lastCall().lvd).toEqual({ id: "K1", bus: "B1", device: { kind: "lvd", model: "" } });
  });

  it("should append the next bus, and disable Add bus at the limit", () => {
    const s = setup();
    s.click("dist-edit-add-bus");
    expect(s.lastCall().buses).toEqual([{ id: "B1" }, { id: "B2" }]);
    const full = setup({ ...STARTER_TOPOLOGY, buses: ["B1", "B2", "B3", "B4"].map((id) => ({ id })) });
    expect(full.getByTestId("dist-edit-add-bus")).toHaveProperty("disabled", true);
    expect(full.container.textContent).toContain("Up to 4 buses");
  });

  it("should add a string on the first bus, and move a string to another bus", () => {
    const added = setup();
    added.click("dist-edit-add-string");
    expect(added.lastCall().strings).toEqual([{ id: "S1", bus: "B1" }, { id: "S2", bus: "B1" }]);
    const s = setup({ ...TWO_BUSES, strings: [{ id: "S1", bus: "B1" }, { id: "S2", bus: "B1" }] });
    s.change("dist-edit-string-S2-bus", "B2");
    expect(s.lastCall().strings[1]).toEqual({ id: "S2", bus: "B2" });
  });

  it("should add, edit and remove a string's isolator through updateIn", () => {
    const s = setup();
    s.click("dist-device-S1-isolator-add");
    expect(s.lastCall().strings[0].isolator).toEqual({ kind: "isolator", model: "" });
    const present = setup(s.lastCall());
    present.change("dist-device-S1-isolator-field-model", "ISO-1");
    expect(present.lastCall().strings[0].isolator).toEqual({ kind: "isolator", model: "ISO-1" });
    present.click("dist-device-S1-isolator-remove");
    expect(present.lastCall().strings[0]).toEqual({ id: "S1", bus: "B1" });
    expect(present.lastCall().strings[0]).not.toHaveProperty("isolator");
  });

  it("should render the fixture's rows and a required LVD device, move the LVD and remove it", () => {
    const s = setup(TWO_STRING_TWO_BUS);
    for (const id of ["bus-B1", "bus-B2", "string-S1", "string-S2", "lvd"]) expect(s.getByTestId(`dist-edit-${id}`)).toBeTruthy();
    expect(s.queryByTestId("dist-edit-add-lvd")).toBeNull();
    expect(s.queryByTestId("dist-device-K1-device-remove")).toBeNull();
    s.change("dist-edit-lvd-bus", "B2");
    expect(s.lastCall().lvd?.bus).toBe("B2");
    s.click("dist-edit-lvd-remove");
    expect(s.lastCall()).not.toHaveProperty("lvd");
  });

  it("should remove a bus nothing names", () => {
    const s = setup(TWO_BUSES);
    expect(s.getByTestId("dist-edit-bus-B2-remove")).toHaveProperty("disabled", false);
    expect(s.getByTestId("dist-edit-bus-B2").textContent).not.toContain("In use");
    s.click("dist-edit-bus-B2-remove");
    expect(s.lastCall()).toEqual(removeBus(TWO_BUSES, "B2"));
  });

  it("should show a string's bus issue under its select, with the stale tag shown as stored", () => {
    const s = setup({ ...STARTER_TOPOLOGY, strings: [{ id: "S1", bus: "B9" }] }, { "strings.0.bus": ["no bus B9"] });
    expect(s.getByTestId("dist-edit-string-S1-bus")).toHaveProperty("value", "B9");
    expect(s.getByTestId("dist-edit-string-S1-bus").closest("label")?.textContent).toContain("no bus B9");
  });

  it("should render no claim words, and no kA figure but the fixture's entered one", () => {
    const text = setup(TWO_STRING_TWO_BUS).container.textContent ?? "";
    expect(text).not.toMatch(CLAIM_WORDS);
    // S1's protection is a pick whose entered rating ratingsAsEntered prints as entered (R4-2). Any other kA figure
    // would be a computed claim, so the only one allowed is the fixture's own (deviation R5-2 from spec test 8).
    expect(text.match(/\d+(?:\.\d+)?\s*kA\b/g)).toEqual([`${TWO_STRING_TWO_BUS.strings[0].protection?.breaking_capacity_ka} kA`]);
  });
});

// @vitest-environment jsdom
/**
 * EBATT-633 Sprint 4 (spec §5 S4, cases 1–7): one device slot with a stub catalogue (no fetch). Add and remove, the
 * kind select (J6), the source select and picker, hand entry (J8), a read-only pick (J7), issues, and no claim text.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { DistributionDevice } from "@/lib/distribution/topology-schema";
import { NOT_A_NUMBER, NO_CATALOGUE_ROWS, SLOT_KINDS, blankDevice } from "@/lib/distribution/topology-edit";
import { TopologyDeviceFields, type TopologyDeviceFieldsProps } from "../TopologyDeviceFields";
import type { DistributionCatalogue } from "../use-distribution-catalogue";

afterEach(cleanup);

/** Redeclared from scripts/verify-ebatt-627-distswmodel.ts:51 (a script, not an export). */
const CLAIM_WORDS = /coordinat|complian|fault|short-circuit|prospective/i;
const KA_FIGURE = /\d\s*kA\b/;

// No breaking_capacity_ka: ratingsAsEntered prints an entered one as "10 kA breaking capacity", which KA_FIGURE matches (R4-2).
const PICKED: DistributionDevice = { kind: "fuse", componentId: "fuse-1", manufacturer: "Acme", model: "NH-1", current_a: 160, poles: 2 };

/** Unmounts any earlier render, then renders one slot (a blank optional fuse unless overridden). */
function setup(overrides: Partial<TopologyDeviceFieldsProps> = {}) {
  cleanup();
  const catalogue: DistributionCatalogue = { byType: {}, request: vi.fn() };
  const props: TopologyDeviceFieldsProps = {
    testId: "d", label: "Fuse or breaker", kinds: SLOT_KINDS.protection, device: blankDevice("fuse"), optional: true,
    path: "strings.0.protection", issues: {}, catalogue, onChange: vi.fn(), ...overrides,
  };
  const view = render(<TopologyDeviceFields {...props} />);
  const lastCall = (): unknown => vi.mocked(props.onChange).mock.lastCall?.[0];
  const change = (id: string, value: string): void => { fireEvent.change(view.getByTestId(id), { target: { value } }); };
  return { ...view, props, lastCall, change, catalogue: props.catalogue };
}

describe("TopologyDeviceFields (EBATT-633 S4)", () => {
  it("should add a blank device of the first kind, remove an optional one, and offer no Remove when required", () => {
    const absent = setup({ device: undefined });
    expect(absent.getByTestId("d-add").textContent).toBe("Add fuse or breaker");
    fireEvent.click(absent.getByTestId("d-add"));
    expect(absent.lastCall()).toEqual({ kind: "fuse", model: "" });
    const present = setup();
    fireEvent.click(present.getByTestId("d-remove"));
    expect(present.props.onChange).toHaveBeenCalledWith(undefined);
    expect(setup({ optional: false }).queryByTestId("d-remove")).toBeNull();
  });

  it("should start a blank device on a kind change (J6) and show no kind select for a one-kind slot", () => {
    const s = setup();
    s.change("d-kind", "breaker");
    expect(s.lastCall()).toEqual({ kind: "breaker", model: "" });
    expect(setup({ kinds: SLOT_KINDS.isolator, device: blankDevice("isolator") }).queryByTestId("d-kind")).toBeNull();
  });

  it("should offer no source for a breaker, request the fuse type once, and bring hand entry back via Source", () => {
    expect(setup({ device: blankDevice("breaker") }).queryByTestId("d-source")).toBeNull();
    const browse = setup();
    browse.change("d-source", "catalogue");
    expect(browse.catalogue.request).toHaveBeenCalledTimes(1);
    expect(browse.catalogue.request).toHaveBeenCalledWith("battery_fuse");
    const s = setup({ catalogue: { byType: { battery_fuse: { status: "ready", rows: [] } }, request: vi.fn() } });
    s.change("d-source", "catalogue");
    expect(s.getByTestId("d-catalogue-status").textContent).toBe(NO_CATALOGUE_ROWS);
    expect(s.queryByTestId("d-field-model")).toBeNull();
    s.change("d-source", "hand");
    expect(s.getByTestId("d-field-model")).toBeTruthy();
  });

  it("should store hand-entered text and ratings, omit a cleared rating, and flag a non-decimal one (J8)", () => {
    const s = setup();
    s.change("d-field-model", "NH00");
    expect(s.lastCall()).toEqual({ kind: "fuse", model: "NH00" });
    s.change("d-field-current_a", "160");
    expect(s.lastCall()).toMatchObject({ current_a: 160 });
    const rated = setup({ device: { kind: "fuse", model: "NH00", current_a: 160 } });
    rated.change("d-field-current_a", "");
    expect(rated.lastCall()).not.toHaveProperty("current_a");
    rated.change("d-field-current_a", "16o");
    const nan = rated.lastCall() as DistributionDevice;
    expect(Number.isNaN(nan.current_a)).toBe(true);
    rated.rerender(<TopologyDeviceFields {...rated.props} device={nan} />);
    expect(rated.getByTestId("d-field-current_a").closest("label")?.textContent).toContain(NOT_A_NUMBER);
  });

  it("should show a pick read-only, and keep its values without componentId on Hand entry (J7)", () => {
    const s = setup({ device: PICKED });
    expect(s.getByTestId("d-picked").textContent).toContain("Acme NH-1: 160 A · 2-pole");
    expect(s.getByTestId("d-picked").textContent).toContain("fuse-1");
    expect(s.container.querySelectorAll('[data-testid*="-field-"]')).toHaveLength(0);
    s.change("d-source", "hand");
    const { componentId: _dropped, ...kept } = PICKED;
    expect(s.lastCall()).toEqual(kept);
    expect(s.lastCall()).not.toHaveProperty("componentId");
  });

  it("should show a field's issues under it", () => {
    const s = setup({ issues: { "strings.0.protection.model": ["Required"] } });
    expect(s.getByTestId("d-field-model").closest("label")?.textContent).toContain("Required");
  });

  it("should render no claim words and no kA figure for a hand-entry or a picked slot", () => {
    for (const device of [blankDevice("fuse"), PICKED]) {
      const text = setup({ device }).getByTestId("d").textContent ?? "";
      expect(text).not.toMatch(CLAIM_WORDS);
      expect(text).not.toMatch(KA_FIGURE);
    }
  });
});

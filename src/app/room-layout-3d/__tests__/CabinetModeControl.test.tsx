// @vitest-environment jsdom
/**
 * EBATT-624 Sprint 4 — CabinetModeControl (spec §4.11, cases 24–28).
 *
 * The control was moved verbatim out of DesignFormPanel; these cases pin the moved
 * behaviour directly on the new component: the library optgroups and option text, the
 * Library/Custom toggle (including the active-button no-op), the select → updateField
 * wiring, the five custom number fields, and the type-only import cycle rule.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState, useEffect } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import CabinetModeControl from "../CabinetModeControl";
import { DesignNumberField, INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { CABINET_CATEGORY_LABELS, type CabinetRow } from "@/lib/cabinets/types";

afterEach(cleanup);

const makeCabinet = (over: Partial<CabinetRow>): CabinetRow =>
  ({
    id: "cab-1",
    name: "Cabinet",
    category: "telecom",
    width_mm: 600,
    height_mm: 1200,
    depth_mm: 450,
    door_type: "single",
    nema_rating: null,
    description: null,
    compartments: 1,
    ...over,
  }) as CabinetRow;

const TELECOM = makeCabinet({ id: "cab-tel", name: "Telecom 600", category: "telecom" });
const OUTDOOR = makeCabinet({
  id: "cab-out", name: "Outdoor 800", category: "outdoor",
  width_mm: 800, height_mm: 1800, depth_mm: 700, nema_rating: "4X",
});

/** Custom seeds that differ from every cabinet value, so a copy is observable. */
const SEED: FormState = {
  ...INITIAL_FORM,
  customCabinetWidth: "111",
  customCabinetDepth: "222",
  customCabinetHeight: "333",
  customWallThickness: "7",
};

interface HarnessProps {
  initialForm?: FormState;
  cabinets?: CabinetRow[];
  selected?: CabinetRow | null;
  updateField?: (field: keyof FormState, value: string | number) => void;
  onForm?: (form: FormState) => void;
}

/** Stateful wrapper: the real setForm, a spied updateField, and the latest form reported out. */
function Harness({ initialForm = SEED, cabinets = [TELECOM, OUTDOOR], selected = null, updateField = vi.fn(), onForm }: HarnessProps): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm);
  useEffect(() => {
    onForm?.(form);
  }, [form, onForm]);
  return (
    <CabinetModeControl
      form={form}
      setForm={setForm}
      updateField={updateField}
      cabinets={cabinets}
      getSelectedCabinet={() => selected}
      NumberField={DesignNumberField}
    />
  );
}

function renderTracked(props: HarnessProps = {}): { latest: () => FormState } {
  let latest: FormState = props.initialForm ?? SEED;
  render(<Harness {...props} onForm={(f) => { latest = f; }} />);
  return { latest: () => latest };
}

describe("CabinetModeControl (EBATT-624 §4.11)", () => {
  it("case 24: should render one optgroup per populated category with the byte-exact option text", () => {
    const { container } = render(<Harness />);
    const groups = Array.from(container.querySelectorAll("optgroup"));
    expect(groups.map((g) => g.getAttribute("label"))).toEqual([
      CABINET_CATEGORY_LABELS.telecom,
      CABINET_CATEGORY_LABELS.outdoor,
    ]);
    expect(groups[0].querySelector("option")?.textContent).toBe("Telecom 600 — 600×1200×450mm");
    expect(groups[1].querySelector("option")?.textContent).toBe("Outdoor 800 — 800×1800×700mm (NEMA 4X)");
  });

  it("case 25: should copy the selected row's dims into the custom fields when Custom is clicked", () => {
    const { latest } = renderTracked({ selected: TELECOM });
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(latest()).toMatchObject({
      cabinetMode: "custom",
      customCabinetWidth: "600",
      customCabinetDepth: "450",
      customCabinetHeight: "1200",
      customWallThickness: "3",
    });
  });

  it("case 25: should change only cabinetMode when Custom is clicked with no selected row", () => {
    const { latest } = renderTracked({ selected: null });
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(latest()).toEqual({ ...SEED, cabinetMode: "custom" });
  });

  it("case 26: should switch to library on Library, and treat clicking the active button as a no-op", () => {
    const { latest } = renderTracked({ initialForm: { ...SEED, cabinetMode: "custom" } });
    const beforeCustomClick = latest();
    fireEvent.click(screen.getByRole("button", { name: "Custom" }));
    expect(latest()).toBe(beforeCustomClick);

    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    expect(latest().cabinetMode).toBe("library");
    const afterLibrary = latest();
    fireEvent.click(screen.getByRole("button", { name: "Library" }));
    expect(latest()).toBe(afterLibrary);
  });

  it("case 27: should call updateField('cabinetId', id) when the Cabinet Model select changes", () => {
    const updateField = vi.fn();
    const { container } = render(<Harness updateField={updateField} />);
    expect(screen.getByText("Cabinet Model")).toBeInTheDocument();
    const select = container.querySelector("select") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: OUTDOOR.id } });
    expect(updateField).toHaveBeenCalledWith("cabinetId", OUTDOOR.id);
  });

  it("case 27: should render the auto-select option when the cabinet list is empty", () => {
    render(<Harness cabinets={[]} />);
    expect(screen.getByRole("option", { name: "Auto-select by battery size" })).toBeInTheDocument();
  });

  it("case 27: should render the five custom number fields with the moved labels, steps, mins and maxes", () => {
    render(<Harness initialForm={{ ...SEED, cabinetMode: "custom" }} />);
    const expected: [string, string, string, string | null][] = [
      ["Width (mm)", "1", "200", null],
      ["Depth (mm)", "1", "200", null],
      ["Height (mm)", "1", "300", null],
      ["Wall Thickness (mm)", "0.5", "1", "20"],
      ["Compartments", "1", "1", "4"],
    ];
    for (const [label, step, min, max] of expected) {
      const input = screen.getByText(label).parentElement?.querySelector("input");
      expect(input, label).not.toBeNull();
      expect(input?.getAttribute("step"), label).toBe(step);
      expect(input?.getAttribute("min"), label).toBe(min);
      expect(input?.getAttribute("max"), label).toBe(max);
    }
    expect(screen.queryByText("Cabinet Model")).toBeNull();
  });

  it("case 28: should import DesignFormPanel type-only (the cycle rule)", () => {
    const src = readFileSync(resolve(process.cwd(), "src/app/room-layout-3d/CabinetModeControl.tsx"), "utf8");
    expect(src).toContain('import type { DesignNumberField, FormState } from "./DesignFormPanel";');
    expect(src).not.toMatch(/^import\s+(?!type\b)[^;]*from\s+"\.\/DesignFormPanel"/m);
  });
});

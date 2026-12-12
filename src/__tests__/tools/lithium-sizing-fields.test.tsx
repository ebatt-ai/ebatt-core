// @vitest-environment jsdom
/**
 * EBATT-914 Sprint 2 — the LFP-1 field group rendered by the Cosmic IEEE 485
 * calculator. Rendered directly (no hook mock): the component is a pure
 * projection of the field-state values it is handed.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  EMPTY_LITHIUM_FIELDS,
  type LithiumSizingFieldValues,
} from "@/hooks/useLithiumSizingInputs";
import {
  LITHIUM_CALCULATOR_LABEL,
  LithiumSizingFields,
} from "@/components/tools/LithiumSizingFields";
import { LFP_METHOD_VERSION } from "@/lib/calculations/shared/lithium-sizing-types";

afterEach(cleanup);

const GOVERNING_LINE = `Manufacturer's figures govern — enter them from the battery datasheet. A blank field uses the ${LFP_METHOD_VERSION} default shown.`;
const COLD_HELPER =
  "Leave empty if the datasheet gives no cold figure: below 20 °C the result is sized at 100 % and stamped provisional.";
const CELLS_HELPER = `${LFP_METHOD_VERSION} converts power at cells × 3.2 V for the ampere-hour and current checks (36 cells = 115.2 V), not at the nominal system voltage.`;
const TIER_HELPER =
  "Enter a C rating and a duration, or leave both blank. Up to three tiers.";

const ALL_IDS = [
  "lithium-cells-in-series",
  "lithium-usable-percent",
  "lithium-end-of-life-percent",
  "lithium-cold-percent",
  "lithium-continuous-c",
  "lithium-tier-1-c",
  "lithium-tier-2-c",
  "lithium-tier-3-c",
  "lithium-tier-1-seconds",
  "lithium-tier-2-seconds",
  "lithium-tier-3-seconds",
  "lithium-recovery-seconds",
  "lithium-low-charge-c",
  "lithium-rack-ah",
  "lithium-min-discharge-temperature",
  "lithium-manufacturer",
  "lithium-model",
  "lithium-datasheet-revision",
];

function makeFields(
  overrides: Partial<LithiumSizingFieldValues> = {},
): LithiumSizingFieldValues {
  return { ...EMPTY_LITHIUM_FIELDS, ...overrides };
}

function renderFields(options: {
  fields?: Partial<LithiumSizingFieldValues>;
  errors?: Record<string, string>;
  systemVoltage?: string;
  onField?: (field: unknown, value: unknown) => void;
  onTier?: (index: unknown, part: unknown, value: unknown) => void;
} = {}) {
  const onField = options.onField ?? vi.fn();
  const onTier = options.onTier ?? vi.fn();
  const result = render(
    <LithiumSizingFields
      fields={makeFields(options.fields)}
      errors={options.errors ?? {}}
      systemVoltage={options.systemVoltage ?? "48"}
      onField={onField as never}
      onTier={onTier as never}
    />,
  );
  return { ...result, onField, onTier };
}

describe("LithiumSizingFields — EBATT-914 Sprint 2", () => {
  it("renders the calculator label and the exact governing sentence", () => {
    renderFields();
    expect(screen.getByText(LITHIUM_CALCULATOR_LABEL)).toBeInTheDocument();
    expect(screen.getByText(GOVERNING_LINE)).toBeInTheDocument();
  });

  it("renders every control id from the spec table", () => {
    const { container } = renderFields();
    for (const id of ALL_IDS) {
      expect(container.querySelector(`#${id}`), id).not.toBeNull();
    }
  });

  it("shows the LFP defaults as placeholders", () => {
    const { container } = renderFields();
    const placeholder = (id: string): string | null =>
      (container.querySelector(`#${id}`) as HTMLInputElement | null)?.placeholder ??
      null;

    expect(placeholder("lithium-cells-in-series")).toBe("Auto (15 at 48 V)");
    expect(placeholder("lithium-usable-percent")).toBe("95");
    expect(placeholder("lithium-end-of-life-percent")).toBe("80");
    expect(placeholder("lithium-cold-percent")).toBe("Not entered");
    expect(placeholder("lithium-continuous-c")).toBe("1");
    for (const id of [
      "lithium-tier-1-c",
      "lithium-tier-2-c",
      "lithium-tier-3-c",
      "lithium-tier-1-seconds",
      "lithium-tier-2-seconds",
      "lithium-tier-3-seconds",
    ]) {
      expect(placeholder(id), id).toBe("None");
    }
    expect(placeholder("lithium-recovery-seconds")).toBe("Tier duration");
    expect(placeholder("lithium-low-charge-c")).toBe("Warning only");
    expect(placeholder("lithium-rack-ah")).toBe("100");
    expect(placeholder("lithium-min-discharge-temperature")).toBe("−20");
  });

  it("derives the cells placeholder from the selected system voltage", () => {
    const { container, unmount } = renderFields({ systemVoltage: "120" });
    expect(
      (container.querySelector(
        "#lithium-cells-in-series",
      ) as HTMLInputElement).placeholder,
    ).toBe("Auto (38 at 120 V)");
    unmount();
  });

  it("renders the cold, cells and per-tier helper copy verbatim", () => {
    renderFields();
    expect(screen.getByText(COLD_HELPER)).toBeInTheDocument();
    expect(screen.getByText(CELLS_HELPER)).toBeInTheDocument();
    expect(screen.getAllByText(TIER_HELPER)).toHaveLength(3);
  });

  it("wires the numeric, tier and text callbacks", () => {
    const onField = vi.fn();
    const onTier = vi.fn();
    const { container } = renderFields({ onField, onTier });

    fireEvent.change(container.querySelector("#lithium-cells-in-series")!, {
      target: { value: "36" },
    });
    expect(onField).toHaveBeenCalledWith("cellsInSeries", 36);

    fireEvent.change(container.querySelector("#lithium-tier-1-c")!, {
      target: { value: "2" },
    });
    expect(onTier).toHaveBeenCalledWith(0, "cRating", 2);

    fireEvent.change(container.querySelector("#lithium-manufacturer")!, {
      target: { value: "Acme" },
    });
    expect(onField).toHaveBeenCalledWith("manufacturer", "Acme");
  });

  it("renders a field error once and a tier-pair error once", () => {
    renderFields({ errors: { cellsInSeries: "bad cells", tier1: "bad tier" } });
    expect(screen.getAllByText("bad cells")).toHaveLength(1);
    expect(screen.getAllByText("bad tier")).toHaveLength(1);
  });
});

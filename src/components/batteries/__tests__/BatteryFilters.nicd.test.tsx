// @vitest-environment jsdom
/**
 * EBATT-992 Sprint 3 — the /batteries chemistry filter offers no NiCd.
 *
 * PUBLIC_BATTERY_CHEMISTRIES drops NiCd for /batteries; BatteryFilters keeps the
 * shared enum as its default so the calculator picker (CatalogBatteryTab) still
 * lists every chemistry. A stale filter value renders one disabled
 * "NiCd (no longer offered)" option and stays selected.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";
import BatteryFilters, {
  PUBLIC_BATTERY_CHEMISTRIES,
  type BatteryFilterValues,
} from "@/components/batteries/BatteryFilters";

const DEFAULT_FILTERS: BatteryFilterValues = {
  chemistry: "",
  voltage: "",
  minCapacity: "",
  maxCapacity: "",
};

function renderFilters(
  filters: BatteryFilterValues,
  chemistries?: readonly string[],
): HTMLSelectElement {
  const { container } = render(
    <BatteryFilters
      filters={filters}
      onFilterChange={vi.fn()}
      {...(chemistries ? { chemistries } : {})}
    />,
  );
  const select = container.querySelector("select");
  if (!select) throw new Error("the Chemistry select was not rendered");
  return select as HTMLSelectElement;
}

afterEach(cleanup);

describe("BatteryFilters — NiCd is no longer offered (EBATT-992)", () => {
  it("should keep the shared enum four-valued and derive the public three-valued list", () => {
    expect(BATTERY_CHEMISTRIES).toEqual(["VRLA", "LiFePO4", "NiCd", "VLA"]);
    expect(PUBLIC_BATTERY_CHEMISTRIES).toEqual(["VRLA", "LiFePO4", "VLA"]);
  });

  it("should render no NiCd option when the public list is passed", () => {
    const select = renderFilters(DEFAULT_FILTERS, PUBLIC_BATTERY_CHEMISTRIES);
    expect(within(select).queryAllByRole("option", { name: /NiCd/ })).toHaveLength(0);
    expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "All",
      "VRLA",
      "LiFePO4",
      "VLA",
    ]);
  });

  it("should still render an enabled NiCd option for the picker path (no prop)", () => {
    const select = renderFilters(DEFAULT_FILTERS);
    const option = within(select).getByRole("option", { name: "NiCd" });
    expect(option).toBeEnabled();
  });

  it("should render one disabled retired-value option when a stale NiCd filter is set", () => {
    const select = renderFilters({ ...DEFAULT_FILTERS, chemistry: "NiCd" }, PUBLIC_BATTERY_CHEMISTRIES);
    const options = within(select).queryAllByRole("option", { name: /NiCd/ });
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("NiCd (no longer offered)");
    expect(options[0]).toBeDisabled();
    expect((options[0] as HTMLOptionElement).selected).toBe(true);
    expect(select).toHaveValue("NiCd");
  });
});

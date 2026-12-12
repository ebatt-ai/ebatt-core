// @vitest-environment jsdom
/**
 * EBATT-580 — ComponentCatalogTab render test (spec §5 S1 cases 1–5, S6 case 6):
 * counts from the payload, class filter, the read-only review column (EBATT-704),
 * the GET error state, and the CSV buttons wired to the components endpoints.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ComponentCatalogTab from "@/components/admin/ComponentCatalogTab";
import type { ComponentReviewStatus, ComponentType, PowerComponentInput } from "@/lib/components/types";

const makeComponent = (id: string, component_type: ComponentType, review_status: ComponentReviewStatus): PowerComponentInput => ({
  id, component_type, review_status, sector: "telecom", tenant_id: null, manufacturer_id: 1,
  manufacturer_name: "Eltek", model_number: `M-${id}`, name: `Component ${id}`, description: null,
  series: null, u_height: 1, is_full_depth: null, airflow: null, slot_width_units: null,
  height_mm: null, width_mm: null, depth_mm: null, weight: null, weight_unit: null, weight_kg: null,
  heat_load_w: null, voltage_dc: null, current_a: null, power_w: null, input_phase: null,
  efficiency_pct: null, module_slots: null, accepts_module_series: null, indicative_price: null,
  currency: null, source_citation: "Eltek datasheet", data_vintage: "2026", created_at: 0,
});

// 2 rectifier_module (unreviewed), 1 subrack (verified), 1 mccb_panel (flagged).
const FIXTURE: PowerComponentInput[] = [
  makeComponent("rect-1", "rectifier_module", "unreviewed"),
  makeComponent("rect-2", "rectifier_module", "unreviewed"),
  makeComponent("sub-1", "subrack", "verified"),
  makeComponent("mccb-1", "mccb_panel", "flagged"),
];

type Reply = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (ok: boolean, status: number, body: unknown): Reply => ({ ok, status, json: async () => body });

function stubFetch(get: Reply): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => get);
  vi.stubGlobal("fetch", fn);
  return fn;
}

const okGet = (): Reply => reply(true, 200, { result: { components: FIXTURE, total: FIXTURE.length } });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ComponentCatalogTab", () => {
  it("should render class and review counts from the fetched payload", async () => {
    const fetchMock = stubFetch(okGet());
    render(<ComponentCatalogTab />);
    const classCounts = await screen.findByTestId("component-class-counts");
    for (const part of ["rectifier_module 2", "subrack 1", "inverter_space 0", "Total 4"]) {
      expect(classCounts).toHaveTextContent(part);
    }
    expect(screen.getByTestId("component-review-counts")).toHaveTextContent("Unreviewed 2 · Verified 1 · Flagged 1");
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/components?review_status=all", expect.objectContaining({ cache: "no-store" }));
  });

  it("should narrow the table to one class and restore it", async () => {
    stubFetch(okGet());
    render(<ComponentCatalogTab />);
    const select = await screen.findByLabelText("Component class");
    fireEvent.change(select, { target: { value: "subrack" } });
    expect(screen.getAllByTestId("component-row")).toHaveLength(1);
    expect(screen.getByTestId("component-class")).toHaveTextContent("subrack");
    fireEvent.change(select, { target: { value: "all" } });
    expect(screen.getAllByTestId("component-row")).toHaveLength(4);
  });

  it("should show the review status as read-only text and issue no PATCH", async () => {
    const fetchMock = stubFetch(okGet());
    render(<ComponentCatalogTab />);
    const cells = await screen.findAllByTestId("component-review-status");
    expect(cells.map((cell) => cell.textContent)).toEqual(["Unreviewed", "Unreviewed", "Verified", "Flagged"]);
    expect(screen.queryByRole("group", { name: "Review status of rect-1" })).toBeNull();
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === "PATCH")).toBe(false);
    expect(screen.getByText(
      /Review status is read-only here\. Only an operator reviewer action that records evidence may raise it; an import that changes an attested value returns a reviewed row to unreviewed\./,
    )).toBeInTheDocument();
    expect(screen.queryByText(/not available yet/)).toBeNull();
  });

  it("should render the error state when the catalogue GET fails", async () => {
    stubFetch(reply(false, 500, {}));
    render(<ComponentCatalogTab />);
    expect(await screen.findByText("Unable to load catalogue.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("should wire Export and Import to the components endpoints, never the battery defaults", async () => {
    // Non-GET URLs get a 401, which short-circuits the export blob path and the import refresh.
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) =>
      url === "/api/v1/components?review_status=all"
        ? okGet()
        : { ok: false, status: 401, json: async () => ({}), text: async () => "" },
    );
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<ComponentCatalogTab />);
    await screen.findByText(/Total 4/);
    expect(screen.getByText(/A blank heat_load_w is derived on import/)).toBeInTheDocument();
    const calledWith = (url: string, method?: string): boolean =>
      fetchMock.mock.calls.some((call) => call[0] === url && (!method || call[1]?.method === method));

    fireEvent.click(screen.getByRole("button", { name: /export csv/i }));
    await waitFor(() => expect(calledWith("/api/v1/components/export")).toBe(true));

    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["id\n"], "c.csv", { type: "text/csv" })] } });
    await waitFor(() => expect(calledWith("/api/v1/components/import", "POST")).toBe(true));

    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes("/batteries/"))).toBe(false);
  });
});

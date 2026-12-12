// @vitest-environment jsdom
/**
 * EBATT-295 Sprint 6 — CabinetCatalogTab render test.
 *
 * Covers spec Sprint-6 test cases 1 & 4:
 *  - counts by category are computed from the fetched /api/v1/cabinets payload
 *    (not hardcoded), and the indicative-data notice is rendered;
 *  - the embedded CsvImportExportButtons target the cabinet endpoints
 *    (/api/v1/cabinets/export), not the battery defaults.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import CabinetCatalogTab from "@/components/admin/CabinetCatalogTab";
import type { CabinetRow } from "@/lib/cabinets/types";

// Minimal fixture spanning three categories (3 telecom, 2 substation, 1 outdoor).
const makeRow = (id: string, category: CabinetRow["category"]): CabinetRow => ({
  id,
  name: `Cabinet ${id}`,
  category,
  width_mm: 600,
  height_mm: 1800,
  depth_mm: 600,
  wall_thickness_mm: 2,
  door_type: "single",
  nema_rating: null,
  description: null,
  sort_order: 1,
  created_at: "2026-07-06T00:00:00Z",
  compartments: 1,
  divider_thickness_mm: 0,
  manufacturer_id: null,
  ip_rating: null,
  weight_capacity_per_shelf_kg: null,
  max_total_load_kg: null,
  internal_width_mm: null,
  internal_depth_mm: null,
  internal_height_mm: null,
  plinth_height_mm: 0,
  top_vent_height_mm: 0,
  electronics_height_mm: 0,
  door_config: "single_front",
  mounting_type: "floor_standing",
  is_open_frame: 0,
  tier_count: null,
  tier_spacing_mm: null,
  tier_depth_positions: null,
  seismic_rating: null,
  max_load_per_tier_kg: null,
  frame_material: null,
  frame_weight_kg: null,
  review_status: "unreviewed" as const,
});

const FIXTURE: CabinetRow[] = [
  makeRow("t1", "telecom"),
  makeRow("t2", "telecom"),
  makeRow("t3", "telecom"),
  makeRow("s1", "substation"),
  makeRow("s2", "substation"),
  makeRow("o1", "outdoor"),
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("CabinetCatalogTab", () => {
  it("renders per-category counts from the fetched catalog and the indicative notice", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, result: { cabinets: FIXTURE } }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<CabinetCatalogTab />);

    await waitFor(() => {
      expect(container.textContent).toContain("Telecom 3");
    });
    expect(container.textContent).toContain("Substation 2");
    expect(container.textContent).toContain("Outdoor 1");
    expect(container.textContent).toContain("Rack-Mount 0");
    expect(container.textContent).toContain("Total 6");
    // Indicative-data notice (claim↔effect parity: indicative, not verified).
    expect(container.textContent).toMatch(/indicative/i);
    expect(container.textContent).toMatch(/before procurement/i);
    // Catalog fetch hit the cabinet list endpoint.
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/cabinets?is_open_frame=all",
      expect.objectContaining({ cache: "no-store" }),
    );
  });

  it("wires the export button to the cabinet export endpoint, not the battery default", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/v1/cabinets?is_open_frame=all") {
        return {
          ok: true,
          json: async () => ({ success: true, result: { cabinets: FIXTURE } }),
        };
      }
      // Export path — short-circuit before the blob/anchor DOM path.
      return { ok: false, status: 401, text: async () => "" };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<CabinetCatalogTab />);
    await screen.findByText(/Total 6/);

    fireEvent.click(screen.getByRole("button", { name: /export csv/i }));

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          (call) => call[0] === "/api/v1/cabinets/export",
        ),
      ).toBe(true);
    });
    // Never fell back to the battery endpoint.
    expect(
      fetchMock.mock.calls.some(
        (call) =>
          typeof call[0] === "string" && call[0].includes("/batteries/export"),
      ),
    ).toBe(false);
  });

  it("shows the review_status notice for an import and refreshes the catalog", async () => {
    let catalogCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/v1/cabinets?is_open_frame=all") {
        catalogCalls += 1;
        return {
          ok: true,
          json: async () => ({ success: true, result: { cabinets: FIXTURE } }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          result: {
            type: "cabinets",
            totalRows: 1,
            imported: 1,
            updated: 0,
            skipped: 0,
            errors: [],
            ignoredReviewStatus: 1,
          },
        }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<CabinetCatalogTab />);
    await screen.findByText(/Total 6/);

    const input = container.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    const file = new File(["name\nX"], "cabinets.csv", { type: "text/csv" });
    Object.defineProperty(input, "files", { value: [file], writable: false });
    fireEvent.change(input);

    const notice = await screen.findByTestId("import-review-status-notice");
    expect(notice.textContent).toBe(
      "1 review_status value was ignored: an import never raises a review status; on components and cabinets a changed attested value returns a reviewed row to unreviewed.",
    );
    await waitFor(() => expect(catalogCalls).toBe(2));
  });
});

// @vitest-environment jsdom
/**
 * EBATT-490 Sprint 4 — AtlasProductRow advisory-chip tests (SPEC §5 Sprint 4).
 *
 *   1. Renders "No 480-min anchor" when the flag is true and rows exist.
 *   2. Does NOT render it when the flag is false.
 *   3. Does NOT render it when discharge_row_count is 0 even though the flag is
 *      true — the SPEC §4.4 guard (a zero-row product's blocking signals already
 *      dominate; a second amber chip restating them is noise).
 *   4. That same zero-row row still renders the existing "0 discharge rows"
 *      chip — proving case 3 suppressed only the new chip, not the whole row.
 *
 * Global vitest env is `node`; the first-line pragma switches this file to jsdom.
 * The chip row lives inside the `expanded` branch, which also mounts four child
 * components that fetch on mount — so they are mocked here (the components, not
 * `fetch`) to keep this test about the chip. AtlasProductRow returns bare <tr>
 * fragments, hence the <table><tbody> wrapper.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("@/app/admin-atlas-7/ProductCurationForm", () => ({
  default: (): null => null,
}));
vi.mock("@/app/admin-atlas-7/DischargeRateGrid", () => ({
  default: (): null => null,
}));
vi.mock("@/app/admin-atlas-7/ProductDocumentsPicker", () => ({
  default: (): null => null,
}));
vi.mock("@/app/admin-atlas-7/ProductPromotePanel", () => ({
  default: (): null => null,
}));

import AtlasProductRow from "@/app/admin-atlas-7/AtlasProductRow";
import type { AtlasReviewDetail } from "@/lib/atlas/review-types";
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";

type AtlasProduct = AtlasReviewDetail["products"][number];

const ANCHOR_CHIP = "No 480-min anchor";

/** Mirrors ProductPromotePanel.test.tsx:37-49 — a green readiness by default. */
function makeReadiness(
  overrides: Partial<ProductReadiness> = {},
): ProductReadiness {
  return {
    specs_complete: true,
    missing_fields: [],
    chemistry_status: "confirmed",
    chemistry_mapped: "VRLA",
    discharge_row_count: 1,
    discharge_anchor_480_missing: false,
    ...overrides,
  };
}

function makeProduct(overrides: Partial<AtlasProduct> = {}): AtlasProduct {
  return {
    product_id: "4900001",
    model_number: "EB-490-TEST",
    chemistry: "vrla",
    application_type: "stationary",
    voltage_nominal: 12,
    capacity_ah: 100,
    form_factor: "monobloc",
    source_url: null,
    readiness: makeReadiness(),
    promoted: false,
    last_promoted_at: null,
    ...overrides,
  };
}

function renderRow(readiness: ProductReadiness): void {
  render(
    <table>
      <tbody>
        <AtlasProductRow
          product={makeProduct({ readiness })}
          certificates={[]}
          manufacturerId="4900000"
          sourceBalanceSatisfied={true}
          expanded={true}
          onToggle={(): void => {}}
          onSaved={(): void => {}}
        />
      </tbody>
    </table>,
  );
}

afterEach(cleanup);

describe("AtlasProductRow — EBATT-490 480-minute anchor advisory chip", () => {
  it("renders the chip when the anchor is missing and rows exist", () => {
    renderRow(
      makeReadiness({
        discharge_row_count: 3,
        discharge_anchor_480_missing: true,
      }),
    );
    expect(screen.getByText(ANCHOR_CHIP)).toBeInTheDocument();
  });

  it("does not render the chip when the anchor is present", () => {
    renderRow(
      makeReadiness({
        discharge_row_count: 3,
        discharge_anchor_480_missing: false,
      }),
    );
    expect(screen.queryByText(ANCHOR_CHIP)).toBeNull();
  });

  it("does not render the chip for a zero-row product even when the flag is true", () => {
    renderRow(
      makeReadiness({
        discharge_row_count: 0,
        discharge_anchor_480_missing: true,
      }),
    );
    expect(screen.queryByText(ANCHOR_CHIP)).toBeNull();
  });

  it("still renders the discharge-row-count chip for that zero-row product", () => {
    renderRow(
      makeReadiness({
        discharge_row_count: 0,
        discharge_anchor_480_missing: true,
      }),
    );
    expect(screen.getByText("0 discharge rows")).toBeInTheDocument();
    expect(screen.queryByText(ANCHOR_CHIP)).toBeNull();
  });
});

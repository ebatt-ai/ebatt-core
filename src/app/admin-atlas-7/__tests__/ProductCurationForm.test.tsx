// @vitest-environment jsdom
/**
 * EBATT-318 Sprint 1 — ProductCurationForm tests (spec §5, all four cases).
 *   1. rejects a float mm input (client validation mirrors Zod .int()) — no PUT.
 *   2. dropdown defaults per CHEMISTRY_DEFAULT_MAP (lead_acid → VLA), correctable.
 *   3. unsupported chemistry renders the EXACT block message + no confirm checkbox.
 *   4. Save PUTs a curationUpsertSchema-shaped body (blank optionals omitted).
 *
 * Global vitest env is `node`; the first-line pragma switches this file to jsdom.
 * Harness mirrors src/__tests__/components/design-package-card-upgrade-402.test.tsx.
 */
import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  cleanup,
  waitFor,
} from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import ProductCurationForm from "@/app/admin-atlas-7/ProductCurationForm";
import { UNSUPPORTED_CHEMISTRY_MESSAGE } from "@/lib/atlas/promotion-readiness";
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";

function makeReadiness(
  overrides: Partial<ProductReadiness> = {},
): ProductReadiness {
  return {
    specs_complete: false,
    missing_fields: [],
    chemistry_status: "unconfirmed",
    chemistry_mapped: "VLA",
    discharge_row_count: 0,
    discharge_anchor_480_missing: false,
    ...overrides,
  };
}

interface FetchCall {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

function installFetchMock(): { calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      // Both the mount GET (curation:null → no hydration) and the Save PUT
      // return the same success envelope; the form distinguishes by method.
      return new Response(
        JSON.stringify({
          success: true,
          result: { curation: null, readiness: makeReadiness() },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    },
  );
  global.fetch = fetchMock as typeof global.fetch;
  return { calls };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ProductCurationForm (EBATT-318 Sprint 1)", () => {
  it("rejects a float mm input and does not fire a PUT", async () => {
    const { calls } = installFetchMock();
    render(
      <ProductCurationForm
        productId="p1"
        atlasChemistry="lead_acid"
        readiness={makeReadiness()}
        onSaved={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText("Length (mm)"), {
      target: { value: "10.5" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await screen.findByText(/whole number/i);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("defaults the chemistry dropdown per CHEMISTRY_DEFAULT_MAP and is correctable", () => {
    installFetchMock();
    render(
      <ProductCurationForm
        productId="p1"
        atlasChemistry="lead_acid"
        readiness={makeReadiness()}
        onSaved={vi.fn()}
      />,
    );

    const select = screen.getByLabelText("Mapped chemistry") as HTMLSelectElement;
    expect(select).toHaveValue("VLA");
    fireEvent.change(select, { target: { value: "VRLA" } });
    expect(select).toHaveValue("VRLA");
  });

  it("renders the exact unsupported message and no confirm checkbox", () => {
    installFetchMock();
    render(
      <ProductCurationForm
        productId="p1"
        atlasChemistry="lithium_ion"
        readiness={makeReadiness({
          chemistry_status: "unsupported",
          chemistry_mapped: null,
        })}
        onSaved={vi.fn()}
      />,
    );

    expect(screen.getByText(UNSUPPORTED_CHEMISTRY_MESSAGE)).toBeInTheDocument();
    expect(
      screen.queryByLabelText("Chemistry confirmed"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /save/i }),
    ).not.toBeInTheDocument();
  });

  it("PUTs a Zod-shaped body with blank optionals omitted", async () => {
    const { calls } = installFetchMock();
    const onSaved = vi.fn();
    render(
      <ProductCurationForm
        productId="p1"
        atlasChemistry="lead_acid"
        readiness={makeReadiness()}
        onSaved={onSaved}
      />,
    );

    fireEvent.change(screen.getByLabelText("Cell count"), {
      target: { value: "24" },
    });
    fireEvent.change(screen.getByLabelText("Length (mm)"), {
      target: { value: "100" },
    });
    fireEvent.click(screen.getByLabelText("Chemistry confirmed"));
    fireEvent.click(screen.getByRole("button", { name: /save/i }));

    await waitFor(() =>
      expect(calls.some((c) => c.method === "PUT")).toBe(true),
    );
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toContain(
      "/api/v1/admin/atlas/products/p1/curation",
    );
    expect(put?.body).toMatchObject({
      cell_count: 24,
      length_mm: 100,
      chemistry_mapped: "VLA",
      chemistry_confirmed: true,
    });
    // Blank optionals must be OMITTED (Zod .positive() would 400 on 0/"").
    expect(put?.body).not.toHaveProperty("width_mm");
    expect(put?.body).not.toHaveProperty("weight_kg");
    expect(put?.body).not.toHaveProperty("notes");
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});

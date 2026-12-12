// @vitest-environment jsdom
/**
 * EBATT-318 Sprint 3 — ProductPromotePanel tests (SPEC §5 Sprint 3 cases 1-5),
 * extended by EBATT-490 Sprint 1 (cases 6-7):
 *   1. Promote disabled until specs_complete && chemistry_status==="confirmed";
 *      an unsupported product renders the EXACT block message and NO button.
 *   2. 409 exists_no_overwrite -> overwrite confirm -> resubmit sends
 *      overwriteExisting:true (asserted on the 2nd POST body).
 *   3. 422 failing ref -> "Include as link-only" flip -> resubmit sends that ref
 *      as link_only (asserted on the 2nd POST documents).
 *   4. stageFlipResult "failed: ..." -> banner + Retry POSTs the EXISTING decision
 *      route with { decision:"approve" }.
 *   5. 200 success calls onPromoted (badge refetch) and renders the counts.
 *   6-7. EBATT-490: isPromotable requires a discharge row, and the panel
 *      disables Promote + names discharge rows when the product has zero.
 *
 * Global vitest env is `node`; the first-line pragma switches this file to jsdom.
 * installFetchMock replays a queued response per call (sequenced 409->200 etc.).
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

import ProductPromotePanel from "@/app/admin-atlas-7/ProductPromotePanel";
import { isPromotable } from "@/app/admin-atlas-7/promotePanelHelpers";
import { UNSUPPORTED_CHEMISTRY_MESSAGE } from "@/lib/atlas/promotion-readiness";
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";
import type { DocChoice } from "@/app/admin-atlas-7/ProductDocumentsPicker";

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

interface FetchCall {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

/** Replays `responses[i]` for the i-th call (clamped to the last entry). */
function installFetchMock(
  responses: Array<{ status: number; json: unknown }>,
): { calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  let i = 0;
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
      const r = responses[Math.min(i, responses.length - 1)];
      i += 1;
      return new Response(JSON.stringify(r.json), {
        status: r.status,
        headers: { "Content-Type": "application/json" },
      });
    },
  );
  global.fetch = fetchMock as typeof global.fetch;
  return { calls };
}

const SUCCESS = {
  status: 200,
  json: {
    success: true,
    result: {
      batteryId: 42,
      dischargeRowsCopied: 2,
      documentsMirrored: 1,
      documentsLinked: 0,
      stageFlipResult: "flipped",
      overwrote: false,
    },
  },
};

const CERT_CHOICE: DocChoice = {
  ref: "c1",
  label: "UL 9540",
  documentType: "UL 9540",
  mode: "mirror",
};

function renderPanel(props: Partial<React.ComponentProps<typeof ProductPromotePanel>> = {}) {
  return render(
    <ProductPromotePanel
      productId="p1"
      manufacturerId="mfr-abc"
      readiness={makeReadiness()}
      promoted={false}
      lastPromotedAt={null}
      docChoices={[CERT_CHOICE]}
      sourceBalanceSatisfied
      onPromoted={vi.fn()}
      {...props}
    />,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ProductPromotePanel (EBATT-318 Sprint 3)", () => {
  it("disables Promote until promotable; unsupported renders the block message + no button", () => {
    installFetchMock([SUCCESS]);

    // Not promotable (specs incomplete) → button present but disabled.
    const notReady = renderPanel({
      readiness: makeReadiness({ specs_complete: false }),
    });
    expect(screen.getByRole("button", { name: "Promote" })).toBeDisabled();
    expect(
      screen.getByText(/complete specs, confirm chemistry/i),
    ).toBeInTheDocument();
    notReady.unmount();

    // Promotable → enabled.
    const ready = renderPanel();
    expect(screen.getByRole("button", { name: "Promote" })).toBeEnabled();
    ready.unmount();

    // Unsupported → exact block message, no button at all.
    renderPanel({
      readiness: makeReadiness({
        chemistry_status: "unsupported",
        chemistry_mapped: null,
      }),
    });
    expect(
      screen.getByText(UNSUPPORTED_CHEMISTRY_MESSAGE),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("409 exists_no_overwrite → confirm → resubmits with overwriteExisting:true", async () => {
    const { calls } = installFetchMock([
      {
        status: 409,
        json: {
          success: false,
          error: {
            message: "A catalog battery already exists",
            details: { code: "exists_no_overwrite" },
          },
        },
      },
      SUCCESS,
    ]);
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Promote" }));

    // The first POST omits overwriteExisting=true; the overwrite confirm appears.
    await screen.findByRole("button", { name: "Confirm overwrite" });
    const firstPost = calls.find((c) => c.method === "POST");
    expect(firstPost?.body).toMatchObject({ overwriteExisting: false });

    fireEvent.click(screen.getByRole("button", { name: "Confirm overwrite" }));

    await waitFor(() =>
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(2),
    );
    const secondPost = calls.filter((c) => c.method === "POST")[1];
    expect(secondPost.url).toContain("/api/v1/admin/atlas/promote-product");
    expect(secondPost.body).toMatchObject({ overwriteExisting: true });
  });

  it("422 mirror failure → link-only flip → resubmit sends that ref as link_only", async () => {
    const { calls } = installFetchMock([
      {
        status: 422,
        json: {
          success: false,
          error: {
            message: "One or more documents failed to mirror",
            details: { failed: [{ ref: "c1", error: "mirror failed: 404" }] },
          },
        },
      },
      SUCCESS,
    ]);
    renderPanel({ docChoices: [CERT_CHOICE] });

    fireEvent.click(screen.getByRole("button", { name: "Promote" }));

    // The failing ref + its error surface with a one-click link-only fix.
    await screen.findByText(/mirror failed: 404/i);
    fireEvent.click(
      screen.getByRole("button", { name: "Include as link-only" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Resubmit" }));

    await waitFor(() =>
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(2),
    );
    const secondPost = calls.filter((c) => c.method === "POST")[1];
    expect(secondPost.body).toMatchObject({
      documents: [{ ref: "c1", mode: "link_only" }],
    });
  });

  it("stageFlipResult 'failed:' → banner + Retry POSTs the decision route", async () => {
    const { calls } = installFetchMock([
      {
        status: 200,
        json: {
          success: true,
          result: {
            batteryId: 42,
            dischargeRowsCopied: 0,
            documentsMirrored: 0,
            documentsLinked: 0,
            stageFlipResult: "failed: not flipped",
            overwrote: false,
          },
        },
      },
      { status: 200, json: { success: true, result: { ok: true } } },
    ]);
    renderPanel({ sourceBalanceSatisfied: false });

    fireEvent.click(screen.getByRole("button", { name: "Promote" }));

    await screen.findByText(/manufacturer stage flip FAILED/i);
    fireEvent.click(screen.getByRole("button", { name: "Retry approval" }));

    await waitFor(() =>
      expect(calls.some((c) => c.url.includes("/decision"))).toBe(true),
    );
    const decision = calls.find((c) => c.url.includes("/decision"));
    expect(decision?.url).toContain(
      "/api/v1/admin/atlas/review/mfr-abc/decision",
    );
    expect(decision?.method).toBe("POST");
    expect(decision?.body).toMatchObject({ decision: "approve" });
  });

  // EBATT-490 — claim ↔ effect parity with the server's discharge_rows_missing
  // gate: the panel must not offer a button the promote route would 409.
  it("isPromotable requires at least one discharge row", () => {
    expect(isPromotable(makeReadiness({ discharge_row_count: 0 }))).toBe(false);
    expect(isPromotable(makeReadiness({ discharge_row_count: 1 }))).toBe(true);
  });

  it("disables Promote and names discharge rows when the product has zero rows", () => {
    installFetchMock([SUCCESS]);
    const zero = renderPanel({
      readiness: makeReadiness({ discharge_row_count: 0 }),
    });
    expect(screen.getByRole("button", { name: "Promote" })).toBeDisabled();
    expect(
      screen.getByText(/enter at least one discharge row/i),
    ).toBeInTheDocument();
    zero.unmount();

    renderPanel({ readiness: makeReadiness({ discharge_row_count: 1 }) });
    expect(screen.getByRole("button", { name: "Promote" })).toBeEnabled();
  });

  it("200 success calls onPromoted and renders the counts", async () => {
    const onPromoted = vi.fn();
    installFetchMock([SUCCESS]);
    renderPanel({ onPromoted });

    fireEvent.click(screen.getByRole("button", { name: "Promote" }));

    await screen.findByText(/promoted to catalog/i);
    expect(screen.getByText(/2 discharge rows/i)).toBeInTheDocument();
    await waitFor(() => expect(onPromoted).toHaveBeenCalled());
  });
});

// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 2: the per-code version history panel.
 *
 * `fetch` is stubbed per URL. The panel must call the list route with
 * `{ status: "all", systemCode }`, keep the API's version order and show a
 * refusal verbatim.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherVersionHistory from "@/components/publisher/PublisherVersionHistory";
import { makeDcSystemRow } from "@/__tests__/fixtures/publisher-dc-system-row";

const HISTORY_PATH =
  "/api/v1/publisher/standard-systems?status=all&systemCode=PB-1";

const okList = (rows: unknown[]) => ({
  ok: true,
  status: 200,
  json: async () => ({ success: true, result: { orgId: "org_kereru", rows, truncated: false } }),
});

const denyJson = (status: number, message: string) => ({
  ok: false,
  status,
  json: async () => ({ success: false, error: { message } }),
});

let mockFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mockFetch = vi.fn();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("PublisherVersionHistory (EBATT-680 Sprint 2)", () => {
  it("fetches every version of the code and renders the API's order", async () => {
    mockFetch.mockResolvedValue(
      okList([
        makeDcSystemRow({ id: 12, system_code: "PB-1", version: 2, status: "published" }),
        makeDcSystemRow({
          id: 11,
          system_code: "PB-1",
          version: 1,
          status: "superseded",
          published_at: null,
        }),
      ]),
    );
    render(<PublisherVersionHistory systemCode="PB-1" onClose={vi.fn()} />);

    expect(
      await screen.findByRole("heading", { name: "Version history of PB-1" }),
    ).toBeInTheDocument();
    expect(mockFetch.mock.calls[0][0]).toBe(HISTORY_PATH);

    const rows = screen.getAllByRole("row");
    expect(rows).toHaveLength(3); // header + v2 + v1
    expect(within(rows[1]).getByText("2")).toBeInTheDocument();
    expect(within(rows[1]).getByText("Published")).toBeInTheDocument();
    expect(within(rows[2]).getByText("1")).toBeInTheDocument();
    expect(within(rows[2]).getByText("Superseded")).toBeInTheDocument();
    expect(within(rows[2]).getByText("—")).toBeInTheDocument();
  });

  it("shows a refusal in an alert and closes on request", async () => {
    mockFetch.mockResolvedValue(
      denyJson(403, "Your organisation does not hold the C1 capability."),
    );
    const onClose = vi.fn();
    render(<PublisherVersionHistory systemCode="PB-1" onClose={onClose} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your organisation does not hold the C1 capability.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

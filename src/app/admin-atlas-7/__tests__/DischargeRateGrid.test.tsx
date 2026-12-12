// @vitest-environment jsdom
/**
 * EBATT-318 Sprint 2 — DischargeRateGrid tests (spec §5, all four cases + a
 * float/non-positive rejection case):
 *   1. loads existing rows via GET (hydrate populates the inputs).
 *   2. duplicate (end_voltage_vpc, duration_minutes) blocked client-side with
 *      DIFFERENT amps — pins that amps is EXCLUDED from the dedup key — no PUT.
 *   3. Save sends the full REPLACE payload { rates:[…] } and calls onSaved.
 *   4. empty grid Saves cleanly (PUT { rates:[] }) and the 0-rows helper text is
 *      shown (badge consequence explained).
 *   5. rejects a float duration_minutes + a non-positive amps — no PUT (mirrors
 *      the Zod .int().positive()/.positive() contract).
 *
 * Global vitest env is `node`; the first-line pragma switches this file to jsdom.
 * Harness mirrors ProductCurationForm.test.tsx (Sprint 1) installFetchMock.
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

import DischargeRateGrid from "@/app/admin-atlas-7/DischargeRateGrid";

interface FetchCall {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

interface Rate {
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/**
 * Records {url, method, body}. GET returns `getRates` (default empty), PUT echoes
 * the same envelope — the component distinguishes by method, not the payload.
 */
function installFetchMock(getRates: Rate[] = []): { calls: FetchCall[] } {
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
      const rates = method === "PUT" ? (body?.rates ?? []) : getRates;
      return new Response(
        JSON.stringify({ success: true, result: { rates } }),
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

const ROUTE = "/api/v1/admin/atlas/products/p1/discharge-rates";

describe("DischargeRateGrid (EBATT-318 Sprint 2)", () => {
  it("loads existing rows via GET and populates the inputs", async () => {
    installFetchMock([{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 }]);
    render(<DischargeRateGrid productId="p1" onSaved={vi.fn()} />);

    // Hydration is async — wait for the first field, then assert the rest.
    expect(await screen.findByDisplayValue("1.75")).toBeInTheDocument();
    expect(screen.getByDisplayValue("60")).toBeInTheDocument();
    expect(screen.getByDisplayValue("100")).toBeInTheDocument();
  });

  it("blocks a duplicate (vpc, minutes) tuple with different amps — no PUT", async () => {
    const { calls } = installFetchMock();
    render(<DischargeRateGrid productId="p1" onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    fireEvent.click(screen.getByRole("button", { name: "Add row" }));

    fireEvent.change(screen.getByLabelText("End voltage (V/cell) row 1"), {
      target: { value: "1.75" },
    });
    fireEvent.change(screen.getByLabelText("Duration (min) row 1"), {
      target: { value: "60" },
    });
    fireEvent.change(screen.getByLabelText("Amps (A) row 1"), {
      target: { value: "100" },
    });
    fireEvent.change(screen.getByLabelText("End voltage (V/cell) row 2"), {
      target: { value: "1.75" },
    });
    fireEvent.change(screen.getByLabelText("Duration (min) row 2"), {
      target: { value: "60" },
    });
    fireEvent.change(screen.getByLabelText("Amps (A) row 2"), {
      target: { value: "200" }, // different amps — still a conflict
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save discharge rates" }),
    );

    await screen.findByText(/Duplicate discharge-rate rows/i);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });

  it("Save sends the full replace payload and calls onSaved", async () => {
    const { calls } = installFetchMock();
    const onSaved = vi.fn();
    render(<DischargeRateGrid productId="p1" onSaved={onSaved} />);

    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    fireEvent.change(screen.getByLabelText("End voltage (V/cell) row 1"), {
      target: { value: "1.75" },
    });
    fireEvent.change(screen.getByLabelText("Duration (min) row 1"), {
      target: { value: "60" },
    });
    fireEvent.change(screen.getByLabelText("Amps (A) row 1"), {
      target: { value: "100" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save discharge rates" }),
    );

    await waitFor(() =>
      expect(calls.some((c) => c.method === "PUT")).toBe(true),
    );
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toContain(ROUTE);
    expect(put?.body).toEqual({
      rates: [{ end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 }],
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("allows an empty grid (PUT { rates: [] }) and shows the 0-rows helper text", async () => {
    const { calls } = installFetchMock();
    const onSaved = vi.fn();
    render(<DischargeRateGrid productId="p1" onSaved={onSaved} />);

    // No rows added — the helper text explains the 0-rows badge consequence.
    expect(
      screen.getByText(/this product can still be promoted/i),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Save discharge rates" }),
    );

    await waitFor(() =>
      expect(calls.some((c) => c.method === "PUT")).toBe(true),
    );
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.body).toEqual({ rates: [] });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("rejects a float duration_minutes and a non-positive amps — no PUT", async () => {
    const { calls } = installFetchMock();
    render(<DischargeRateGrid productId="p1" onSaved={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    fireEvent.change(screen.getByLabelText("End voltage (V/cell) row 1"), {
      target: { value: "1.75" },
    });
    fireEvent.change(screen.getByLabelText("Duration (min) row 1"), {
      target: { value: "60.5" }, // float — Zod .int() rejects
    });
    fireEvent.change(screen.getByLabelText("Amps (A) row 1"), {
      target: { value: "-5" }, // non-positive — Zod .positive() rejects
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Save discharge rates" }),
    );

    expect(await screen.findByText(/whole number/i)).toBeInTheDocument();
    expect(screen.getByText(/positive number/i)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });
});

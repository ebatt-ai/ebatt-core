// @vitest-environment jsdom
/**
 * EBATT-680 Sprint 3: PublisherWithdrawControl.
 *
 * `fetch` is stubbed per test. Proves the confirm step gates the POST, the POST
 * is the screen's documented init exactly once (a second click while pending is
 * ignored), the success sentence reads the route's own count, and every route
 * failure message reaches `onDone` verbatim.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import PublisherWithdrawControl from "@/components/publisher/PublisherWithdrawControl";

const WITHDRAW_PATH = "/api/v1/publisher/standard-systems/withdraw";
const FALLBACK_MESSAGE = "The request failed. Reload the page and try again.";

const okWithdraw = (withdrawn: number, systemCode = "PB-1") => ({
  ok: true,
  status: 200,
  json: async () => ({
    success: true,
    result: {
      withdrawn,
      systemCode,
      id: 1,
      version: 1,
      rows: [{ id: 1, version: 1 }],
    },
  }),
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

function renderControl(onDone: (message: string) => void, systemCode = "PB-1"): void {
  render(<PublisherWithdrawControl systemCode={systemCode} onDone={onDone} />);
}

describe("PublisherWithdrawControl (EBATT-680 Sprint 3)", () => {
  it("sends nothing until Confirm, and Cancel returns to the Withdraw button", () => {
    const onDone = vi.fn();
    renderControl(onDone, "RA680-A");

    fireEvent.click(screen.getByRole("button", { name: "Withdraw RA680-A" }));
    expect(
      screen.getByText(
        "Withdraw every live row of RA680-A? Buyers will no longer be offered it.",
      ),
    ).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Withdraw RA680-A" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm withdraw" })).not.toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("posts the strict one-key body exactly once", async () => {
    let resolveFetch: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    mockFetch.mockReturnValue(pending);
    const onDone = vi.fn();
    renderControl(onDone);

    fireEvent.click(screen.getByRole("button", { name: "Withdraw PB-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe(WITHDRAW_PATH);
    expect(mockFetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"systemCode":"PB-1"}',
      credentials: "include",
      cache: "no-store",
    });

    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));
    expect(mockFetch).toHaveBeenCalledTimes(1);

    resolveFetch(okWithdraw(1));
    await screen.findByRole("button", { name: "Withdraw PB-1" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("reports the route's own count with correct singular and plural", async () => {
    mockFetch.mockResolvedValueOnce(okWithdraw(2));
    const plural = vi.fn();
    renderControl(plural);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw PB-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));
    await waitFor(() => expect(plural).toHaveBeenCalledWith("Withdrew 2 rows of PB-1."));

    cleanup();
    mockFetch.mockResolvedValueOnce(okWithdraw(1));
    const singular = vi.fn();
    renderControl(singular);
    fireEvent.click(screen.getByRole("button", { name: "Withdraw PB-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));
    await waitFor(() => expect(singular).toHaveBeenCalledWith("Withdrew 1 row of PB-1."));
  });

  it("passes each route failure message to onDone verbatim", async () => {
    const messages: ReadonlyArray<[number, string]> = [
      [
        404,
        "No live row with system code PB-1 in this organisation's catalogue — nothing withdrawn",
      ],
      [403, "You can no longer maintain this organisation's catalogue — nothing written"],
      [409, "The catalogue changed while withdrawing — nothing withdrawn; reload and retry"],
      [409, "The catalogue changed during the write — nothing withdrawn; reload and retry"],
      [
        409,
        "The catalogue changed during the write: 1 of 2 live rows of PB-1 were withdrawn — reload to see the current state",
      ],
    ];

    for (const [status, message] of messages) {
      cleanup();
      mockFetch.mockResolvedValueOnce(denyJson(status, message));
      const onDone = vi.fn();
      renderControl(onDone);
      fireEvent.click(screen.getByRole("button", { name: "Withdraw PB-1" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));
      await screen.findByRole("button", { name: "Withdraw PB-1" });
      expect(onDone).toHaveBeenCalledWith(message);
    }
  });

  it("reports the fallback message when the request rejects", async () => {
    mockFetch.mockRejectedValueOnce(new Error("network down"));
    const onDone = vi.fn();
    renderControl(onDone);

    fireEvent.click(screen.getByRole("button", { name: "Withdraw PB-1" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdraw" }));

    expect(await screen.findByRole("button", { name: "Withdraw PB-1" })).toBeInTheDocument();
    expect(onDone).toHaveBeenCalledWith(FALLBACK_MESSAGE);
  });
});

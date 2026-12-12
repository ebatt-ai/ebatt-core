// @vitest-environment jsdom
/**
 * EBATT-899 Sprint 1 — the authenticated PDF download hook reads the server's credit waiver.
 *
 * T1-5 … T1-7 pin the contract from SPEC §4.2: `credits.waived` comes from the balance response
 * (`balance.creditsWaived`), a waived submission POST is not refused by the client gate, and a
 * waived response's `remaining_balance: null` (the Infinity/JSON path) keeps the previous balance.
 * The hook's post-download 1500 ms delay is advanced with fake timers so the suite stays
 * deterministic; jsdom has no blob URLs or real navigation, so both are stubbed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

import { useAuthenticatedPDFDownload } from "@/hooks/useAuthenticatedPDFDownload";

type FetchImpl = (_input: RequestInfo | URL, _init?: RequestInit) => Promise<Response>;

const USER = { id: "899e0000-0000-4000-8000-000000000001", email: "ra899-ui@e2e.invalid", firstName: "RA" };
const USE_PATH = "/api/credits/use";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface Scenario {
  totalCredits: number;
  waived: boolean;
}

function stubFetch(scenario: Scenario): ReturnType<typeof vi.fn<FetchImpl>> {
  const fetchMock = vi.fn<FetchImpl>(async (input): Promise<Response> => {
    const url = String(input);
    if (url.startsWith("/api/auth/check")) {
      return json({ authenticated: true, user: USER });
    }
    if (url.startsWith("/api/credits/balance")) {
      return json({
        success: true,
        balance: { total_credits: scenario.totalCredits, creditsWaived: scenario.waived },
      });
    }
    if (url === USE_PATH) {
      return json({ success: true, credits_deducted: 0, remaining_balance: null });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function useCalls(fetchMock: ReturnType<typeof vi.fn<FetchImpl>>): number {
  return fetchMock.mock.calls.filter(([input]) => String(input) === USE_PATH).length;
}

const generatePDF = vi.fn(async () => new Blob(["%PDF-1.7 ra-bs-ui"], { type: "application/pdf" }));

beforeEach(() => {
  vi.useFakeTimers();
  (URL as unknown as { createObjectURL: () => string }).createObjectURL = vi.fn(() => "blob:ra-bs-ui");
  (URL as unknown as { revokeObjectURL: (url: string) => void }).revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
  generatePDF.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Renders the hook, flushes the initial auth check, opens the modal and selects `tierId`. */
async function openWithTier(tierId: "submission" | "draft") {
  const rendered = renderHook(() =>
    useAuthenticatedPDFDownload({
      calculatorType: "h2-venting",
      generatePDF,
      fileName: "ra-bs-ui.pdf",
      inputsHash: "ra899-hash",
    }),
  );
  const { result } = rendered;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    await result.current.initiateDownload();
  });
  const tier = result.current.availableTiers.find((candidate) => candidate.id === tierId);
  if (!tier) throw new Error(`no ${tierId} tier`);
  act(() => {
    result.current.selectTier(tier);
  });
  return rendered;
}

/** Runs confirmDownload and advances past the hook's post-download close delay. */
async function runConfirm(result: { current: ReturnType<typeof useAuthenticatedPDFDownload> }): Promise<void> {
  let done: Promise<void> | undefined;
  await act(async () => {
    done = result.current.confirmDownload();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1500);
  });
  await done;
}

describe("useAuthenticatedPDFDownload — EBATT-899 waiver", () => {
  it("T1-5: a waived balance posts the submission tier once with no insufficient-credit error", async () => {
    const fetchMock = stubFetch({ totalCredits: 0, waived: true });
    const { result } = await openWithTier("submission");

    expect(result.current.credits.waived).toBe(true);
    expect(result.current.credits.balance).toBe(0);

    await runConfirm(result);

    expect(useCalls(fetchMock)).toBe(1);
    expect(result.current.error).toBeNull();
  });

  it("T1-6: a waived response's remaining_balance=null keeps the previous balance", async () => {
    stubFetch({ totalCredits: 4, waived: false });
    const { result } = await openWithTier("submission");

    await runConfirm(result);

    expect(result.current.credits.balance).toBe(4);
    expect(result.current.error).toBeNull();
  });

  it("T1-7: creditsWaived=false and a 0 balance keep the refusal and never post", async () => {
    const fetchMock = stubFetch({ totalCredits: 0, waived: false });
    const { result } = await openWithTier("submission");

    expect(result.current.credits.waived).toBe(false);

    await runConfirm(result);

    expect(useCalls(fetchMock)).toBe(0);
    expect(result.current.error).toMatch(/insufficient credits/i);
    expect(generatePDF).not.toHaveBeenCalled();
  });
});

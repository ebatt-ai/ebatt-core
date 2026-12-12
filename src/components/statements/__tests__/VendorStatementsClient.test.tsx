// @vitest-environment jsdom
/**
 * EBATT-884 Sprint 4: the vendor statement view. Spec cases 1–6.
 * Fetch is stubbed; the clock is frozen so the default period is deterministic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import VendorStatementsClient, { STATEMENT_COPY } from "@/components/statements/VendorStatementsClient";
import { periodLabel } from "@/lib/statements/period";
import type {
  StatementCreditedEntry, StatementCurrencyTotal, StatementEntry, StatementLine,
  StatementLineVerdictView, StatementOrderEntry, StatementReceivedEntry,
} from "@/lib/statements/types";

const VENDOR = { kind: "org" as const, ref: "org-1", orgId: "org-1" };

function line(overrides: Partial<StatementLine> = {}): StatementLine {
  return {
    quoteKind: "generic",
    quoteRef: "q_001",
    vendor: VENDOR,
    acceptedAt: "2026-11-12T00:00:00.000Z",
    period: "2026-11",
    currency: "AUD",
    orderValueMinor: 13200,
    feeMinor: 0,
    hasLetter: false,
    verdict: null,
    ...overrides,
  };
}

function receiptEntry(overrides: Partial<StatementReceivedEntry> = {}): StatementEntry {
  return {
    kind: "charge_received", chargeId: "ec_1", at: "2026-11-05T00:00:00.000Z",
    period: "2026-11", currency: "AUD", amountMinor: 123456, feeMinor: 0, ...overrides,
  };
}
function orderEntry(overrides: Partial<StatementOrderEntry> = {}): StatementEntry {
  return {
    kind: "order", quoteKind: "generic", quoteRef: "q_001", at: "2026-11-12T00:00:00.000Z",
    period: "2026-11", currency: "AUD", amountMinor: 550000, feeMinor: 0, verdict: null, ...overrides,
  };
}
function creditEntry(overrides: Partial<StatementCreditedEntry> = {}): StatementEntry {
  return {
    kind: "charge_credited", chargeId: "ec_1", quoteRef: "q_001",
    at: "2026-11-12T00:00:00.000Z", period: "2026-11", currency: "AUD",
    amountMinor: -123456, feeMinor: 0, ...overrides,
  };
}
const AUD_TOTAL: StatementCurrencyTotal = { currency: "AUD", netMinor: 550000 };

function ledgerBody(entries: StatementEntry[], totals: StatementCurrencyTotal[] = []) {
  return { result: { period: "2026-11", lines: [] as StatementLine[], entries, totals } };
}

function jsonResponse(ok: boolean, status: number, body: unknown): Response {
  return { ok, status, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("STATEMENT_COPY", () => {
  it("pins the owner's heading, lede and five columns", () => {
    const month = periodLabel("2026-11");
    expect(month).toBe("November 2026");
    expect(STATEMENT_COPY.heading(month)).toBe("Statement for November 2026");
    expect(STATEMENT_COPY.lede(month)).toBe(
      "These are the quotes of yours that a buyer accepted in November 2026. eBatt charges no fee on them. Tell us whether each line is right.",
    );
    expect(STATEMENT_COPY.columns).toEqual(["Quote", "Accepted on", "Order value", "Fee", "Your answer"]);
  });
});

describe("VendorStatementsClient", () => {
  it("renders the heading, lede, columns, No fee, Confirm and Challenge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(true, 200, { result: { period: "2026-11", lines: [line()] } })));
    render(<VendorStatementsClient />);

    expect(await screen.findByText("Statement for November 2026")).toBeInTheDocument();
    expect(
      screen.getByText(
        "These are the quotes of yours that a buyer accepted in November 2026. eBatt charges no fee on them. Tell us whether each line is right.",
      ),
    ).toBeInTheDocument();
    for (const column of STATEMENT_COPY.columns) {
      expect(screen.getByRole("columnheader", { name: column })).toBeInTheDocument();
    }
    expect(screen.getByText("No fee")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Challenge" })).toBeInTheDocument();
  });

  it("renders a null value as 'value not recorded', never zero", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(true, 200, {
          result: { period: "2026-11", lines: [line(), line({ quoteRef: "q_002", orderValueMinor: null })] },
        }),
      ),
    );
    render(<VendorStatementsClient />);

    expect(await screen.findByText("q_001")).toBeInTheDocument();
    expect(screen.getByText("q_002")).toBeInTheDocument();
    expect(screen.getByText("value not recorded")).toBeInTheDocument();
    expect(screen.getAllByText("No fee")).toHaveLength(2);
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });

  it("renders the empty-month sentence", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(true, 200, { result: { period: "2026-11", lines: [] } })));
    render(<VendorStatementsClient />);

    expect(await screen.findByText("No buyer accepted a quote of yours in November 2026.")).toBeInTheDocument();
  });

  it("refuses a blank challenge before the network and caps the reason at 1,000 characters", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => jsonResponse(true, 200, { result: { period: "2026-11", lines: [line()] } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<VendorStatementsClient />);

    fireEvent.click(await screen.findByRole("button", { name: "Challenge" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit challenge" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Please say why this line is wrong.");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.every((call) => !String(call[0]).includes("/verdict"))).toBe(true);

    const textarea = screen.getByLabelText("Why is this line wrong?");
    fireEvent.change(textarea, { target: { value: "x".repeat(1001) } });
    expect((textarea as HTMLTextAreaElement).value).toHaveLength(1000);
  });

  it("ignores an empty or partial month so the heading stays and no extra GET fires", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(true, 200, { result: { period: "2026-11", lines: [line()] } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<VendorStatementsClient />);

    expect(await screen.findByText("Statement for November 2026")).toBeInTheDocument();
    const callsAfterLoad = fetchMock.mock.calls.length;
    const monthInput = screen.getByLabelText("Month");

    fireEvent.change(monthInput, { target: { value: "" } });
    fireEvent.change(monthInput, { target: { value: "2026-1" } });

    expect(screen.getByText("Statement for November 2026")).toBeInTheDocument();
    expect((monthInput as HTMLInputElement).value).toBe("2026-11");
    expect(fetchMock.mock.calls.length).toBe(callsAfterLoad);
  });

  it("posts a confirm and re-reads the period, showing the stored verdict", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/verdict")) {
        return jsonResponse(true, 200, { result: { quoteKind: "generic", quoteRef: "q_001", verdict: "confirmed", reason: null, decidedAt: "2026-12-04T12:00:00.000Z" } });
      }
      const calls = fetchMock.mock.calls.filter((call) => String(call[0]).includes("/api/v1/vendor/statements"));
      const first = calls.length <= 1;
      return jsonResponse(true, 200, {
        result: {
          period: "2026-11",
          lines: [line(first ? {} : { verdict: { verdict: "confirmed", reason: null, decidedAt: "2026-12-04T12:00:00.000Z" } })],
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<VendorStatementsClient />);

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));

    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    const post = fetchMock.mock.calls.find((call) => String(call[0]).includes("/verdict")) as unknown as [string, RequestInit];
    expect(post).toBeDefined();
    expect(JSON.parse(String(post[1].body))).toEqual({
      quoteKind: "generic",
      quoteRef: "q_001",
      verdict: "confirmed",
    });
  });
});

describe("VendorStatementsClient ledger", () => {
  it("renders the three signed rows, the net total and controls only on the order (case 2)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(true, 200, ledgerBody(
        [receiptEntry(), orderEntry(), creditEntry()],
        [AUD_TOTAL],
      ))),
    );
    render(<VendorStatementsClient />);

    expect(await screen.findByText("Engineering charge received")).toBeInTheDocument();
    expect(screen.getByText("q_001")).toBeInTheDocument();
    expect(screen.getByText("Engineering charge credit")).toBeInTheDocument();
    expect(screen.getByText("+$1,234.56")).toBeInTheDocument();
    expect(screen.getAllByText("+$5,500.00")).toHaveLength(2); // the order and the net total
    expect(screen.getByText("-$1,234.56")).toBeInTheDocument();
    expect(screen.getByText("Net total (AUD)")).toBeInTheDocument();
    expect(screen.getAllByText(STATEMENT_COPY.ledgerLede("November 2026"))).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Confirm" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Challenge" })).toHaveLength(1);
  });

  it("renders the shipped empty sentence for entries: [], and a charge-only ledger for one receipt (case 3)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(true, 200, ledgerBody([], []))));
    const first = render(<VendorStatementsClient />);
    expect(await screen.findByText("No buyer accepted a quote of yours in November 2026.")).toBeInTheDocument();
    first.unmount();

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(true, 200, ledgerBody([receiptEntry()], [AUD_TOTAL]))));
    render(<VendorStatementsClient />);
    expect(await screen.findByText("Engineering charge received")).toBeInTheDocument();
    expect(screen.queryByText("No buyer accepted a quote of yours in November 2026.")).not.toBeInTheDocument();
  });

  it("renders one net total per currency in currency order, never a combined figure (case 4)", async () => {
    const aud = orderEntry({ quoteRef: "q_aud", amountMinor: 100000 });
    const nzd = orderEntry({ quoteRef: "q_nzd", currency: "NZD", amountMinor: 200000 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(true, 200, ledgerBody(
        [aud, nzd],
        [{ currency: "AUD", netMinor: 100000 }, { currency: "NZD", netMinor: 200000 }],
      ))),
    );
    render(<VendorStatementsClient />);

    expect(await screen.findByText("Net total (AUD)")).toBeInTheDocument();
    expect(screen.getByText("Net total (NZD)")).toBeInTheDocument();
    const labels = screen.getAllByText(/Net total \(/).map((node) => node.textContent);
    expect(labels).toEqual(["Net total (AUD)", "Net total (NZD)"]);
    expect(screen.queryByText("+$3,000.00")).not.toBeInTheDocument();
  });

  it("posts a ledger order's confirm and reserves a reason for a challenge (case 5)", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("/verdict")) {
        return jsonResponse(true, 200, { result: { quoteKind: "generic", quoteRef: "q_001", verdict: "confirmed", reason: null, decidedAt: "2026-12-04T12:00:00.000Z" } });
      }
      const reads = fetchMock.mock.calls.filter((call) => String(call[0]).includes("/api/v1/vendor/statements"));
      const first = reads.length <= 1;
      const verdict: StatementLineVerdictView | null = first
        ? null
        : { verdict: "confirmed", reason: null, decidedAt: "2026-12-04T12:00:00.000Z" };
      return jsonResponse(true, 200, ledgerBody([receiptEntry(), orderEntry({ verdict }), creditEntry()], [AUD_TOTAL]));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<VendorStatementsClient />);

    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    const post = fetchMock.mock.calls.find((call) => String(call[0]).includes("/verdict")) as unknown as [string, RequestInit];
    expect(JSON.parse(String(post[1].body))).toEqual({
      quoteKind: "generic",
      quoteRef: "q_001",
      verdict: "confirmed",
    });

    fireEvent.click(screen.getByRole("button", { name: "Challenge" }));
    fireEvent.click(screen.getByRole("button", { name: "Submit challenge" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please say why this line is wrong.");
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes("/verdict"))).toHaveLength(1);
  });
});

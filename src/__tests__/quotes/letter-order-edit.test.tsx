// @vitest-environment jsdom
/**
 * EBATT-870 Sprint 6 — the Letter of Intent order controls, address/phone choices and the
 * displayed-hash authorise path.
 *
 * The preview envelope echoes the posted choices and maps each posted document rank to its P07
 * label, renumbered by position exactly as the route does, so a reorder changes the visible list
 * and the hash. `bodySha256` is derived from the posted choices, never hard-coded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const pushMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock }) }));

import LetterOfIntentClient from "@/components/quotes/LetterOfIntentClient";
import { TYPICAL_ORDER_OF_DOCUMENTS } from "@/lib/legal/order-of-documents";
import { defaultOrder } from "@/lib/quotes/letter-of-intent";

const QUOTE_ID = "q_11111111-1111-1111-1111-111111111111";
const ORDER = defaultOrder();
const SWAPPED = [1, 3, 2, 4, 5, 6, 7, 8, 9, 10];

function fakeHash(seed: string): string {
  const hex = "0123456789abcdef";
  let out = "";
  for (let index = 0; index < 64; index += 1) {
    out += hex[(seed.charCodeAt(index % Math.max(seed.length, 1)) + index) % 16];
  }
  return out;
}

interface Body {
  order?: number[];
  signatoryName?: string;
  signatoryTitle?: string;
  endDate?: string;
  buyerAddress?: string;
  buyerPhone?: string;
}

function previewEnvelope(raw: Record<string, unknown>): unknown {
  const body = raw as Body;
  const name = String(body.signatoryName ?? "").trim() || "Ada Buyer";
  const title = String(body.signatoryTitle ?? "").trim();
  const endDate = String(body.endDate ?? "2027-01-02");
  const order = Array.isArray(body.order) ? body.order : ORDER;
  const address = String(body.buyerAddress ?? "").trim();
  const phone = String(body.buyerPhone ?? "").trim();
  const entries = order.map((rank, index) => ({
    rank: index + 1,
    label: TYPICAL_ORDER_OF_DOCUMENTS.ranks[rank - 1].label,
  }));
  const bodyText = `LETTER OF INTENT\n${entries.map((entry) => `${entry.rank}. ${entry.label}`).join("\n")}`;
  return {
    success: true,
    result: {
      letter: {
        templateVersion: "loi@1",
        bodyText,
        bodySha256: fakeHash(JSON.stringify({ name, title, endDate, order, address, phone })),
        letterDate: "2026-12-03",
        endDate,
        order: entries,
        signatoryName: name,
        signatoryTitle: title,
        signatoryNameDefault: "Ada Buyer",
        supplier: { company: "EverExceed" },
        buyer: { company: "Buyer Co", email: "buyer@example.test", address: address || null, phone: phone || null },
      },
    },
  };
}

const jsonResponse = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

interface Call { url: string; method: string; body: Record<string, unknown> | null }
let calls: Call[] = [];
let previewGate: Promise<void> | null = null;

function installFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, method, body });
      if (url.endsWith("/letter/authorise") && method === "POST") {
        return jsonResponse({ success: true, result: { letterId: "letter-1" } });
      }
      if (url.endsWith("/letter") && method === "POST") {
        if (previewGate !== null) await previewGate;
        return jsonResponse(previewEnvelope(body ?? {}));
      }
      throw new Error(`unexpected fetch ${method} ${url}`);
    }),
  );
}

function previewCalls(): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.endsWith("/letter"));
}
function authoriseCalls(): Call[] {
  return calls.filter((call) => call.method === "POST" && call.url.endsWith("/letter/authorise"));
}
function lastPreview(): Call {
  const list = previewCalls();
  return list[list.length - 1];
}
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function renderAndSettle(): Promise<void> {
  render(<LetterOfIntentClient quoteId={QUOTE_ID} responseId={null} />);
  await screen.findByTestId("letter-body");
  await waitFor(() => expect(previewCalls()).toHaveLength(1));
}

async function typeTitleAndTick(): Promise<void> {
  fireEvent.change(screen.getByLabelText("Signatory title"), { target: { value: "Buyer" } });
  await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByRole("checkbox")).toBeChecked();
}

beforeEach(() => {
  calls = [];
  previewGate = null;
  pushMock.mockReset();
  installFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("EBATT-870 Sprint 6 — letter order and choices", () => {
  it("1: loads once with the default P07 order and empty optional inputs", async () => {
    await renderAndSettle();

    expect(previewCalls()).toHaveLength(1);
    expect(lastPreview().url).toBe(`/api/v1/quotes/${QUOTE_ID}/letter`);
    expect(lastPreview().body).toMatchObject({ order: ORDER });
    expect(screen.getByTestId("letter-order").querySelectorAll("li")).toHaveLength(10);
    expect(screen.getByLabelText("Address")).toHaveValue("");
    expect(screen.getByLabelText("Phone")).toHaveValue("");
    expect(screen.getByTestId("vendor-panel").textContent).toContain(
      "It will not receive your address or phone.",
    );
  });

  it("2: moving document 3 up posts the swapped order, reorders the list and changes the hash", async () => {
    await renderAndSettle();
    await typeTitleAndTick();
    const beforeBody = screen.getByTestId("letter-body").textContent;

    const gate = deferred();
    previewGate = gate.promise;
    fireEvent.click(screen.getByRole("button", { name: "Move document 3 up" }));

    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("checkbox")).toBeDisabled();

    gate.resolve();
    await waitFor(() => {
      const items = screen.getByTestId("letter-order").querySelectorAll("li");
      expect(items[1].textContent).toContain(TYPICAL_ORDER_OF_DOCUMENTS.ranks[2].label);
    });
    expect(lastPreview().body).toMatchObject({ order: SWAPPED });
    expect(screen.getByTestId("letter-body").textContent).not.toBe(beforeBody);
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  });

  it("3: the first up and last down buttons are disabled and make no request", async () => {
    await renderAndSettle();
    const count = previewCalls().length;

    expect(screen.getByRole("button", { name: "Move document 1 up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move document 10 down" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Move document 1 up" }));
    fireEvent.click(screen.getByRole("button", { name: "Move document 10 down" }));
    expect(previewCalls()).toHaveLength(count);
  });

  it("4: address and phone are choices that clear the tick and extend the vendor panel", async () => {
    await renderAndSettle();
    await typeTitleAndTick();
    const base = previewCalls().length;

    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test St" } });
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    await waitFor(() => expect(previewCalls()).toHaveLength(base + 1));
    expect(lastPreview().body).toMatchObject({ buyerAddress: "1 Test St" });
    await waitFor(() =>
      expect(screen.getByTestId("vendor-panel").textContent).toContain(
        "email and address. It will not receive your phone.",
      ),
    );

    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+61 2 1234 5678" } });
    await waitFor(() => expect(previewCalls()).toHaveLength(base + 2));
    expect(lastPreview().body).toMatchObject({ buyerPhone: "+61 2 1234 5678" });
    await waitFor(() =>
      expect(screen.getByTestId("vendor-panel").textContent).toContain(
        "email, address and phone.",
      ),
    );
  });

  it("5: authorise posts the displayed hash, order and address without a new preview", async () => {
    await renderAndSettle();
    await typeTitleAndTick();
    const base = previewCalls().length;

    const gate = deferred();
    previewGate = gate.promise;
    fireEvent.click(screen.getByRole("button", { name: "Move document 3 up" }));
    gate.resolve();
    await waitFor(() => expect(previewCalls()).toHaveLength(base + 1));

    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test St" } });
    await waitFor(() => expect(previewCalls()).toHaveLength(base + 2));
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    fireEvent.click(screen.getByRole("checkbox"));

    const displayedHash = fakeHash(JSON.stringify({
      name: "Ada Buyer", title: "Buyer", endDate: "2027-01-02", order: SWAPPED,
      address: "1 Test St", phone: "",
    }));
    const previewsBefore = previewCalls().length;
    fireEvent.click(screen.getByRole("button", { name: /authorise/i }));

    await waitFor(() => expect(authoriseCalls()).toHaveLength(1));
    expect(previewCalls()).toHaveLength(previewsBefore);
    expect(authoriseCalls()[0].body).toMatchObject({
      bodySha256: displayedHash,
      order: SWAPPED,
      buyerAddress: "1 Test St",
      buyerPhone: "",
      endDate: "2027-01-02",
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/quotes/${QUOTE_ID}`));
  });

  it("6: a typed trailing space survives the settled preview and the tick enables on the trim", async () => {
    await renderAndSettle();
    const base = previewCalls().length;

    fireEvent.change(screen.getByLabelText("Signatory title"), { target: { value: "Head " } });
    await waitFor(() => expect(previewCalls()).toHaveLength(base + 1));
    expect(lastPreview().body).toMatchObject({ signatoryTitle: "Head " });
    expect(screen.getByLabelText("Signatory title")).toHaveValue("Head ");
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
  });

  it("7: clearing the signatory name leaves it empty and keeps the tick disabled", async () => {
    await renderAndSettle();
    fireEvent.change(screen.getByLabelText("Signatory title"), { target: { value: "Buyer" } });
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());

    const base = previewCalls().length;
    fireEvent.change(screen.getByLabelText("Signatory name"), { target: { value: "" } });
    await waitFor(() => expect(previewCalls()).toHaveLength(base + 1));
    expect(lastPreview().body).not.toHaveProperty("signatoryName");
    expect(screen.getByLabelText("Signatory name")).toHaveValue("");
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeDisabled());
  });
});

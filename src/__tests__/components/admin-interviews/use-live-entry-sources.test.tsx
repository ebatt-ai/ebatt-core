// @vitest-environment jsdom
/**
 * EBATT-731 Sprint 3 — the live-entry form's two reads (spec §4.5, plan S3.6 cases 1-7, amendments
 * A2, A7, A8).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module (the
 * cohort-detail.test.tsx:14-25 shape), so every asserted request is the shipped builder's output.
 * Each call returns a hand-resolved promise, so a test resolves them in the order it chooses; no
 * timers and no clock. Fixtures are full objects with fixed values.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useLiveEntrySources } from "@/components/admin-interviews/useLiveEntrySources";
import {
  gateRequest,
  liveEntryBankRequest,
  type GateView,
  type LiveEntryBank,
  type LiveEntryGuideId,
  type OperatorCall,
} from "@/lib/interviews/operator-api";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

const BANK_A4: LiveEntryBank = {
  view: "respondent",
  guideId: "A4",
  version: "A4@2",
  artefacts: null,
  contentStatus: "draft",
  questions: [
    { id: "A4.01", order: 1, rev: 1, text: "Which brands do you stock?", core: true },
    { id: "A4.02", order: 2, rev: 1, text: "How many installs a year?", core: false },
  ],
};
const BANK_A3: LiveEntryBank = {
  view: "respondent",
  guideId: "A3",
  version: "A3@1",
  artefacts: null,
  contentStatus: "draft",
  questions: [
    { id: "A3.01", order: 1, rev: 1, text: "What do you build?", core: true },
    { id: "A3.02", order: 2, rev: 1, text: "Which markets do you serve?", core: false },
  ],
};
const GATE: GateView = {
  cohort: { id: "icoh_1", kind: "invited", guideId: "A4", name: "Installers 1", status: "open" },
  checklist: { guideId: "A4", version: "A4-gate@1", contentStatus: "draft", items: [] },
  consentText: { version: "consent@1", legalStatus: "draft" },
  gate: {
    confirmed: false,
    reason: "never_confirmed",
    checklistVersion: "A4-gate@1",
    consentTextVersion: "consent@1",
    confirmation: null,
  },
  confirmations: [],
};

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const pending: Deferred<OperatorCall<unknown>>[] = [];

function ok<T>(result: T): OperatorCall<T> {
  return { ok: true, status: 200, result };
}

function refused(message: string): OperatorCall<never> {
  return { ok: false, status: 404, code: "unknown", message, details: {} };
}

async function settle<T>(index: number, call: OperatorCall<T>): Promise<void> {
  const entry = pending[index];
  await act(async () => {
    entry.resolve(call as OperatorCall<unknown>);
  });
}

function renderSources(guideId: LiveEntryGuideId = "A4") {
  return renderHook(
    ({ cohortId, guide }: { cohortId: string; guide: LiveEntryGuideId }) =>
      useLiveEntrySources(cohortId, guide),
    { initialProps: { cohortId: "icoh_1", guide: guideId } },
  );
}

beforeEach(() => {
  pending.length = 0;
  api.send.mockReset();
  api.send.mockImplementation(() => {
    const next = deferred<OperatorCall<unknown>>();
    pending.push(next);
    return next.promise;
  });
});

afterEach(() => {
  cleanup();
});

describe("EBATT-731 Sprint 3 — the two reads", () => {
  it("case 1: mount sends exactly the bank GET and the gate GET, and both start unread", () => {
    const { result } = renderSources();

    expect(api.send).toHaveBeenCalledTimes(2);
    const sent = api.send.mock.calls.map((call) => call[0]);
    expect(sent).toContainEqual(liveEntryBankRequest("A4"));
    expect(sent).toContainEqual(gateRequest("icoh_1"));
    for (const request of sent) expect(request.init.method).toBe("GET");
    expect(result.current.bank).toBeNull();
    expect(result.current.consentText).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("case 2: the two results land in bank and consentText", async () => {
    const { result } = renderSources();

    await settle(0, ok(BANK_A4));
    await settle(1, ok(GATE));

    expect(result.current.bank).toEqual(BANK_A4);
    expect(result.current.consentText).toEqual({ version: "consent@1", legalStatus: "draft" });
    expect(result.current.error).toBeNull();
  });

  it("case 3: a refusal is the server's message, and a refused bank is not still reading", async () => {
    const bankFirst = renderSources();
    await settle(0, refused("No such guide"));

    expect(bankFirst.result.current.error).toBe("No such guide");
    expect(bankFirst.result.current.bank).toBeNull();
    cleanup();

    pending.length = 0;
    const gateFirst = renderSources();
    await settle(0, ok(BANK_A4));
    await settle(1, refused("Gate not found"));

    expect(gateFirst.result.current.error).toBe("Gate not found");
    expect(gateFirst.result.current.bank).toEqual(BANK_A4);
  });

  it("case 4: a guide change sends a new set of reads and a stale answer is dropped", async () => {
    const { result, rerender } = renderSources();
    await act(async () => {
      rerender({ cohortId: "icoh_1", guide: "A3" });
    });

    expect(api.send.mock.calls.slice(2).map((call) => call[0])).toContainEqual(liveEntryBankRequest("A3"));
    await settle(2, ok(BANK_A3));
    await settle(0, ok(BANK_A4));

    expect(result.current.bank).toEqual(BANK_A3);
  });

  it("case 5: reloadGate re-reads the gate only and keeps the bank", async () => {
    const { result } = renderSources();
    await settle(0, ok(BANK_A4));
    await settle(1, ok(GATE));

    await act(async () => {
      result.current.reloadGate();
    });

    expect(api.send).toHaveBeenCalledTimes(3);
    expect(api.send.mock.calls[2][0]).toEqual(gateRequest("icoh_1"));
    expect(result.current.consentText).toBeNull();
    expect(result.current.bank).toEqual(BANK_A4);

    await settle(2, ok({ ...GATE, consentText: { version: "consent@2", legalStatus: "owner_approved" } }));

    expect(result.current.consentText).toEqual({ version: "consent@2", legalStatus: "owner_approved" });
  });

  it("case 6: reloadGate while a bank read is pending does not drop it", async () => {
    const { result, rerender } = renderSources();
    await act(async () => {
      rerender({ cohortId: "icoh_1", guide: "A3" });
    });
    await act(async () => {
      result.current.reloadGate();
    });

    await settle(2, ok(BANK_A3));

    expect(result.current.bank).toEqual(BANK_A3);
  });

  it("case 7: a cohort change re-reads the gate and not the bank", async () => {
    const { rerender } = renderSources();
    await act(async () => {
      rerender({ cohortId: "icoh_2", guide: "A4" });
    });

    expect(api.send).toHaveBeenCalledTimes(3);
    expect(api.send.mock.calls[2][0]).toEqual(gateRequest("icoh_2"));
  });
});

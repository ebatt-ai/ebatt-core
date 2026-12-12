// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 5 — the read-only launch-gate panel (spec §3 step 4, §4.3, §5 Sprint 5 tests 1-10,
 * amendments A6, A12, A13; plan §17.4 5a). Sprint 6: the panel mounts the real GateActions.
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the cohort-detail.test.tsx:16-21 shape). Fixtures are
 * built from the real A4 and NS content, with fixed timestamps. A pending call is a hand-resolved
 * promise; no timers.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import GateChecklist, {
  CHECKLIST_DRAFT_BANNER, CONSENT_DRAFT_ITEM_NOTE, actorText, consentDraftBanner,
} from "@/components/admin-interviews/GateChecklist";
import {
  GATE_REASON_TEXT, confirmGateRequest, gateConfirmBody, gateRequest, revokeGateRequest,
} from "@/lib/interviews/operator-api";
import type { GateView } from "@/lib/interviews/operator-api";
import { gateChecklistItems } from "@/lib/interviews/gate-rules";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import { INTERVIEW_GATE_CHECKLISTS } from "@/lib/interviews/content/gate-checklists";
import type { InterviewGateContentStatus } from "@/lib/interviews/content/gate-checklists";
import type { InterviewConsentLegalStatus } from "@/lib/interviews/content/consent-texts";
import type { InterviewGateConfirmation } from "@/lib/interviews/types";
import { localDateTimeText } from "@/lib/interviews/local-time";

const CONFIRMED_AT = "2026-11-01T10:00:00Z";
const REVOKED_AT = "2026-11-02T08:00:00Z";

/**
 * EBATT-838: the timestamp is nested in a <time>, so `getByText(full sentence)` no longer matches
 * the <p>. Match its leading words, then assert the whole sentence and the <time> exactly.
 */
async function expectTimeSentence(leading: RegExp, sentence: string, stored: string): Promise<void> {
  const p = await screen.findByText(leading);
  expect(p.textContent).toBe(sentence);
  const time = p.querySelector("time");
  expect(time).not.toBeNull();
  expect(time).toHaveAttribute("datetime", stored);
  expect(time).toHaveTextContent(localDateTimeText(stored));
}

const ROW: InterviewGateConfirmation = {
  id: "conf-1",
  cohortId: "cohort-x",
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  itemIds: ["G-1", "G-2", "G-3", "G-4"],
  confirmedBy: "user-1",
  confirmedAt: "2026-11-01T10:00:00Z",
  revokedAt: null,
  revokedBy: null,
  revokeReason: null,
};
const ROW_REVOKED: InterviewGateConfirmation = {
  ...ROW,
  revokedAt: "2026-11-02T08:00:00Z",
  revokedBy: "user-2",
  revokeReason: "Wording changed",
};

const NEVER: InterviewGateState = {
  confirmed: false,
  reason: "never_confirmed",
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: null,
};
const CONFIRMED: InterviewGateState = {
  confirmed: true,
  reason: null,
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: ROW,
};
const REVOKED: InterviewGateState = {
  confirmed: false,
  reason: "revoked",
  checklistVersion: "A4-gate@1",
  consentTextVersion: "consent@1",
  confirmation: ROW_REVOKED,
};

function a4View(
  gate: InterviewGateState,
  contentStatus: InterviewGateContentStatus = "draft",
  legalStatus: InterviewConsentLegalStatus = "draft",
): GateView {
  const checklist = INTERVIEW_GATE_CHECKLISTS.A4;
  return {
    cohort: { id: "cohort-x", kind: "invited", guideId: "A4", name: "Installers 1", status: "open" },
    checklist: {
      guideId: "A4",
      version: checklist.version,
      contentStatus,
      items: gateChecklistItems("A4"),
    },
    consentText: { version: "consent@1", legalStatus },
    gate,
    confirmations: gate.confirmation === null ? [] : [gate.confirmation],
  };
}

function nsView(): GateView {
  const checklist = INTERVIEW_GATE_CHECKLISTS.NS;
  return {
    cohort: { id: "cohort-y", kind: "registration_users", guideId: "NS", name: "Sign-ups 1", status: "open" },
    checklist: { guideId: "NS", version: checklist.version, contentStatus: "draft", items: gateChecklistItems("NS") },
    consentText: { version: "consent@1", legalStatus: "draft" },
    gate: { ...NEVER, checklistVersion: checklist.version },
    confirmations: [],
  };
}

function ok(result: GateView) {
  return { ok: true as const, status: 200, result };
}

function fail(status: number, code: string, message: string) {
  return { ok: false as const, status, code, message, details: {} };
}

/** A hand-resolved promise, so a test controls the order the answers land in. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** The panel with its Sprint 6 and 7 props; `onGateChanged` defaults to a fresh mock and is returned. */
function renderPanel(
  cohortId = "cohort-x",
  props: {
    canWriteGate?: boolean;
    viewerUserId?: string;
    onGateChanged?: (gate: InterviewGateState) => void;
  } = {},
) {
  const onGateChanged = props.onGateChanged ?? vi.fn();
  const result = render(
    <GateChecklist
      cohortId={cohortId}
      canWriteGate={props.canWriteGate ?? true}
      viewerUserId={props.viewerUserId ?? "viewer-9"}
      onGateChanged={onGateChanged}
    />,
  );
  return { ...result, onGateChanged };
}

const ITEM_IDS = ["G-1", "G-2", "G-3", "G-4"] as const;

async function tickAll(): Promise<void> {
  for (const id of ITEM_IDS) await userEvent.click(screen.getByRole("checkbox", { name: `${id} is met` }));
}

afterEach(() => {
  cleanup();
  api.send.mockReset();
});

describe("EBATT-728 Sprint 5 — the launch-gate panel", () => {
  it("case 1: mount sends gateRequest once; while pending it reads the placeholder and lists nothing", () => {
    api.send.mockReturnValue(new Promise(() => undefined));
    renderPanel();
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0]?.[0]).toEqual(gateRequest("cohort-x"));
    expect(screen.getByText("Reading the launch gate…")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("case 2: the A4 view lists G-1 to G-4 in order with each precondition and reason", async () => {
    api.send.mockResolvedValue(ok(a4View(NEVER)));
    renderPanel();
    const items = await screen.findAllByRole("listitem");
    const view = a4View(NEVER);
    expect(items).toHaveLength(4);
    items.forEach((item, index) => {
      const expected = view.checklist.items[index];
      expect(item).toHaveTextContent(`${expected.id}: ${expected.precondition}`);
      expect(item).toHaveTextContent(expected.reason);
    });
    expect(items.map((item) => item.textContent?.slice(0, 3))).toEqual(["G-1", "G-2", "G-3", "G-4"]);
  });

  it("case 3: both draft banners render in every gate state, and neither for approved content", async () => {
    for (const gate of [NEVER, CONFIRMED, REVOKED]) {
      api.send.mockResolvedValue(ok(a4View(gate)));
      const { unmount } = renderPanel();
      expect(await screen.findByText(CHECKLIST_DRAFT_BANNER)).toBeInTheDocument();
      expect(screen.getByText(consentDraftBanner("consent@1"))).toBeInTheDocument();
      unmount();
    }
    api.send.mockResolvedValue(ok(a4View(NEVER, "owner_approved", "approved")));
    renderPanel();
    await screen.findAllByRole("listitem");
    expect(screen.queryByText(CHECKLIST_DRAFT_BANNER)).toBeNull();
    expect(screen.queryByText(consentDraftBanner("consent@1"))).toBeNull();
  });

  it("case 4: the G-2 note renders once inside G-2 while draft, and not when approved", async () => {
    api.send.mockResolvedValue(ok(a4View(NEVER)));
    const { unmount } = renderPanel();
    const notes = await screen.findAllByText(CONSENT_DRAFT_ITEM_NOTE);
    expect(notes).toHaveLength(1);
    const g2 = screen.getAllByRole("listitem")[1];
    expect(g2).toHaveTextContent(CONSENT_DRAFT_ITEM_NOTE);
    unmount();
    api.send.mockResolvedValue(ok(a4View(NEVER, "draft", "approved")));
    renderPanel();
    await screen.findAllByRole("listitem");
    expect(screen.queryByText(CONSENT_DRAFT_ITEM_NOTE)).toBeNull();
  });

  it("case 5: a confirmed gate shows the confirmation record and no revocation", async () => {
    api.send.mockResolvedValue(ok(a4View(CONFIRMED)));
    renderPanel();
    await expectTimeSentence(
      /^Confirmed by another operator/,
      `Confirmed by another operator (user id user-1) at ${localDateTimeText(CONFIRMED_AT)}, against checklist A4-gate@1 and consent text consent@1.`,
      CONFIRMED_AT,
    );
    expect(screen.queryByText(/Revoked by/)).toBeNull();
  });

  it("case 6: a revoked gate reads 'Last confirmed by' and the stored revocation; the detail owns the sentence", async () => {
    api.send.mockResolvedValue(ok(a4View(REVOKED)));
    const { container } = renderPanel();
    await expectTimeSentence(
      /^Last confirmed by another operator/,
      `Last confirmed by another operator (user id user-1) at ${localDateTimeText(CONFIRMED_AT)}, against checklist A4-gate@1 and consent text consent@1.`,
      CONFIRMED_AT,
    );
    await expectTimeSentence(
      /^Revoked by another operator/,
      `Revoked by another operator (user id user-2) at ${localDateTimeText(REVOKED_AT)}. Reason: Wording changed`,
      REVOKED_AT,
    );
    expect(container.textContent).not.toContain(GATE_REASON_TEXT.revoked);
  });

  it("case 7: a never-confirmed gate shows no confirmation text at all", async () => {
    api.send.mockResolvedValue(ok(a4View(NEVER)));
    const { container } = renderPanel();
    await screen.findAllByRole("listitem");
    expect(container.textContent).not.toMatch(/Confirmed by|Last confirmed by/);
  });

  it("case 8: the actions mount below the record in every gate state", async () => {
    for (const gate of [NEVER, CONFIRMED, REVOKED]) {
      api.send.mockResolvedValue(ok(a4View(gate)));
      const { onGateChanged } = renderPanel();
      await screen.findAllByRole("listitem");

      if (gate.confirmed) {
        expect(screen.queryAllByRole("checkbox")).toEqual([]);
        expect(screen.queryByRole("button", { name: "Confirm gate" })).toBeNull();
        expect(screen.getByRole("button", { name: "Revoke gate" })).toBeInTheDocument();
      } else {
        expect(screen.getAllByRole("checkbox")).toHaveLength(4);
        expect(screen.getByRole("button", { name: "Confirm gate" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Revoke gate" })).toBeNull();
      }

      if (gate.confirmation !== null) {
        const record = screen.getByText(gate.confirmed ? /^Confirmed by/ : /^Last confirmed by/);
        const control = screen.getByRole("button", { name: gate.confirmed ? "Revoke gate" : "Confirm gate" });
        expect(record.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      expect(onGateChanged).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("case 9: a 404 shows only the server's message in an alert, with no list", async () => {
    api.send.mockResolvedValue(fail(404, "cohort_not_found", "Cohort not found"));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("Cohort not found");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("case 10: an answer for the previous cohort is dropped once the cohort changes", async () => {
    const first = deferred<ReturnType<typeof ok>>();
    const second = deferred<ReturnType<typeof ok>>();
    api.send.mockImplementationOnce(() => first.promise).mockImplementationOnce(() => second.promise);
    const { rerender } = renderPanel();
    rerender(<GateChecklist cohortId="cohort-y" canWriteGate viewerUserId="viewer-9" onGateChanged={vi.fn()} />);
    await act(async () => {
      second.resolve(ok(nsView()));
    });
    expect(await screen.findByText("G-1: Privacy policy and terms pages are live (#240)")).toBeInTheDocument();
    await act(async () => {
      first.resolve(ok(a4View(NEVER)));
    });
    expect(screen.queryByText("G-3: #1987 is fixed: the Calculation Record no longer throws")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("case 11: Confirm end to end with the real GateActions hands the stored gate up once", async () => {
    api.send
      .mockResolvedValueOnce(ok(a4View(NEVER)))
      .mockResolvedValueOnce(ok(a4View(CONFIRMED)));
    const { onGateChanged } = renderPanel();
    await screen.findAllByRole("listitem");
    await tickAll();
    await userEvent.click(screen.getByRole("button", { name: "Confirm gate" }));

    expect(api.send.mock.calls[1]?.[0]).toEqual(confirmGateRequest(
      "cohort-x", gateConfirmBody(a4View(NEVER), new Set(["G-1", "G-2", "G-3", "G-4"])),
    ));
    await expectTimeSentence(
      /^Confirmed by another operator/,
      `Confirmed by another operator (user id user-1) at ${localDateTimeText(CONFIRMED_AT)}, against checklist A4-gate@1 and consent text consent@1.`,
      CONFIRMED_AT,
    );
    expect(screen.getByRole("button", { name: "Revoke gate" })).toBeInTheDocument();
    expect(onGateChanged).toHaveBeenCalledTimes(1);
    expect(onGateChanged).toHaveBeenCalledWith(CONFIRMED);
  });

  it("case 12: Revoke end to end stores the reason, restores the boxes and hands the gate up once", async () => {
    api.send
      .mockResolvedValueOnce(ok(a4View(CONFIRMED)))
      .mockResolvedValueOnce(ok({ revokedCount: 1, ...a4View(REVOKED) } as unknown as GateView));
    const { onGateChanged } = renderPanel();
    await screen.findByRole("button", { name: "Revoke gate" });
    await userEvent.type(screen.getByRole("textbox"), "Wording changed");
    await userEvent.click(screen.getByRole("button", { name: "Revoke gate" }));

    expect(api.send.mock.calls[1]?.[0]).toEqual(revokeGateRequest("cohort-x", "Wording changed"));
    await expectTimeSentence(
      /^Last confirmed by another operator/,
      `Last confirmed by another operator (user id user-1) at ${localDateTimeText(CONFIRMED_AT)}, against checklist A4-gate@1 and consent text consent@1.`,
      CONFIRMED_AT,
    );
    await expectTimeSentence(
      /^Revoked by another operator/,
      `Revoked by another operator (user id user-2) at ${localDateTimeText(REVOKED_AT)}. Reason: Wording changed`,
      REVOKED_AT,
    );
    const boxes = screen.getAllByRole("checkbox");
    expect(boxes).toHaveLength(4);
    for (const box of boxes) expect(box).not.toBeChecked();
    expect(onGateChanged).toHaveBeenCalledTimes(1);
    expect(onGateChanged).toHaveBeenCalledWith(REVOKED);
  });

  it("case 13: a stale-view 409 re-reads once, keeps the panel and hands the fresh gate up", async () => {
    const message = "The checklist or consent text changed since it was shown; reload";
    api.send
      .mockResolvedValueOnce(ok(a4View(NEVER)))
      .mockResolvedValueOnce(fail(409, "gate_version_changed", message))
      .mockResolvedValueOnce(ok(a4View(CONFIRMED)));
    const { onGateChanged } = renderPanel();
    await screen.findAllByRole("listitem");
    await tickAll();
    await userEvent.click(screen.getByRole("button", { name: "Confirm gate" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    await expectTimeSentence(
      /^Confirmed by another operator/,
      `Confirmed by another operator (user id user-1) at ${localDateTimeText(CONFIRMED_AT)}, against checklist A4-gate@1 and consent text consent@1.`,
      CONFIRMED_AT,
    );
    expect(onGateChanged).toHaveBeenCalledTimes(1);
    expect(onGateChanged).toHaveBeenCalledWith(CONFIRMED);
    expect(api.send).toHaveBeenCalledTimes(3);
    expect(api.send.mock.calls.map(([request]) => request)).toEqual([
      gateRequest("cohort-x"),
      confirmGateRequest("cohort-x", gateConfirmBody(a4View(NEVER), new Set(["G-1", "G-2", "G-3", "G-4"]))),
      gateRequest("cohort-x"),
    ]);
  });

  it("case 14: the confirming viewer reads 'you' beside the stored user id (A10)", async () => {
    api.send.mockResolvedValue(ok(a4View(CONFIRMED)));
    renderPanel("cohort-x", { viewerUserId: "user-1" });
    await expectTimeSentence(
      /^Confirmed by you/,
      `Confirmed by you (user id user-1) at ${localDateTimeText(CONFIRMED_AT)}, against checklist A4-gate@1 and consent text consent@1.`,
      CONFIRMED_AT,
    );
  });

  it("case 15: the revoking viewer reads 'you' while the confirmation names another operator (A10)", async () => {
    api.send.mockResolvedValue(ok(a4View(REVOKED)));
    renderPanel("cohort-x", { viewerUserId: "user-2" });
    await expectTimeSentence(
      /^Last confirmed by another operator/,
      `Last confirmed by another operator (user id user-1) at ${localDateTimeText(CONFIRMED_AT)}, against checklist A4-gate@1 and consent text consent@1.`,
      CONFIRMED_AT,
    );
    await expectTimeSentence(
      /^Revoked by you/,
      `Revoked by you (user id user-2) at ${localDateTimeText(REVOKED_AT)}. Reason: Wording changed`,
      REVOKED_AT,
    );
  });

  it("case 16: actorText names the viewer or another operator (A10)", () => {
    expect(actorText("u", "u")).toBe("you (user id u)");
    expect(actorText("u", "v")).toBe("another operator (user id u)");
  });
});

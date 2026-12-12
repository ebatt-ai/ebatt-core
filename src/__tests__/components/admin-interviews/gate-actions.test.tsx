// @vitest-environment jsdom
/**
 * EBATT-728 Sprint 6 — the launch gate's write controls (spec §3 step 4, §4.5, §5 Sprint 4 tests 2-6,
 * amendments A6, A12, A13; plan §18.4 5a).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module, so every asserted
 * request is the shipped builder's output (the gate-checklist.test.tsx:16-20 shape). Fixtures are the
 * A4 view built from the real content, with fixed timestamps. A pending call is a hand-resolved
 * promise; no timers.
 */
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

import GateActions, {
  GATE_WRITE_ROLE_REASON, REVOKE_REASON_REQUIRED, TICK_EVERY_ITEM,
} from "@/components/admin-interviews/GateActions";
import {
  confirmGateRequest, gateConfirmBody, gateRequest, revokeGateRequest,
} from "@/lib/interviews/operator-api";
import type { GateView } from "@/lib/interviews/operator-api";
import { gateChecklistItems } from "@/lib/interviews/gate-rules";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import { INTERVIEW_GATE_CHECKLISTS } from "@/lib/interviews/content/gate-checklists";
import type { InterviewGateContentStatus } from "@/lib/interviews/content/gate-checklists";
import type { InterviewConsentLegalStatus } from "@/lib/interviews/content/consent-texts";
import type { InterviewGateConfirmation } from "@/lib/interviews/types";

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

function ok(result: GateView) {
  return { ok: true as const, status: 200, result };
}

function fail(status: number, code: string | null, message: string) {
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

const ITEM_IDS = ["G-1", "G-2", "G-3", "G-4"] as const;

/** The rendered box labels, in DOM order (case 1 expects "G-1 is met" to "G-4 is met"). */
function boxNames(): string[] {
  return screen.getAllByRole("checkbox").map((box) => box.closest("label")?.textContent?.trim() ?? "");
}

async function tick(id: string): Promise<void> {
  await userEvent.click(screen.getByRole("checkbox", { name: `${id} is met` }));
}

async function tickAll(): Promise<void> {
  for (const id of ITEM_IDS) await tick(id);
}

const CONFIRM = "Confirm gate";
const REVOKE = "Revoke gate";
const VERSION_TEXT = `A confirmation cites checklist ${INTERVIEW_GATE_CHECKLISTS.A4.version} and consent text consent@1.`;

afterEach(() => {
  cleanup();
  api.send.mockReset();
});

describe("EBATT-728 Sprint 6 — GateActions", () => {
  it("case 1: four unchecked boxes, the cited versions, and Confirm needs every box", async () => {
    render(<GateActions cohortId="cohort-x" view={a4View(NEVER)} canWriteGate onView={vi.fn()} />);

    expect(boxNames()).toEqual(["G-1 is met", "G-2 is met", "G-3 is met", "G-4 is met"]);
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    expect(screen.getByText(VERSION_TEXT)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: CONFIRM })).toBeDisabled();
    expect(screen.getByText(TICK_EVERY_ITEM)).toBeInTheDocument();

    await tick("G-1");
    await tick("G-2");
    await tick("G-3");
    expect(screen.getByRole("button", { name: CONFIRM })).toBeDisabled();

    await tick("G-4");
    expect(screen.getByRole("button", { name: CONFIRM })).toBeEnabled();
    expect(screen.queryByText(TICK_EVERY_ITEM)).toBeNull();

    await tick("G-2");
    expect(screen.getByRole("button", { name: CONFIRM })).toBeDisabled();
  });

  it("case 2: without the role Confirm stays disabled and the role sentence shows", async () => {
    const view = a4View(NEVER);
    render(<GateActions cohortId="cohort-x" view={view} canWriteGate={false} onView={vi.fn()} />);
    await tickAll();
    expect(screen.getByRole("button", { name: CONFIRM })).toBeDisabled();
    expect(screen.getByText(GATE_WRITE_ROLE_REASON)).toBeInTheDocument();
    cleanup();

    render(<GateActions cohortId="cohort-x" view={view} canWriteGate onView={vi.fn()} />);
    await tickAll();
    expect(screen.queryByText(GATE_WRITE_ROLE_REASON)).toBeNull();
  });

  it("case 3: a confirm sends the shown view's body and hands the 200 view up", async () => {
    const view = a4View(NEVER);
    const onView = vi.fn();
    render(<GateActions cohortId="cohort-x" view={view} canWriteGate onView={onView} />);

    await tick("G-3");
    await tick("G-1");
    await tick("G-4");
    await tick("G-2");
    const pending = deferred<unknown>();
    api.send.mockReturnValueOnce(pending.promise);
    await userEvent.click(screen.getByRole("button", { name: CONFIRM }));

    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0]?.[0]).toEqual(confirmGateRequest(
      "cohort-x", gateConfirmBody(view, new Set(["G-1", "G-2", "G-3", "G-4"])),
    ));
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
    expect(screen.getByRole("button", { name: CONFIRM })).toBeDisabled();

    await act(async () => {
      pending.resolve(ok(a4View(CONFIRMED)));
    });
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenCalledWith(a4View(CONFIRMED));
  });

  it("case 4: a stale-view 409 sends one re-read and hands only that view up", async () => {
    const fresh = a4View(CONFIRMED);
    const message = "The checklist or consent text changed since it was shown; reload";
    const onView = vi.fn();
    api.send
      .mockResolvedValueOnce(fail(409, "gate_version_changed", message))
      .mockResolvedValueOnce(ok(fresh));
    render(<GateActions cohortId="cohort-x" view={a4View(NEVER)} canWriteGate onView={onView} />);

    await tickAll();
    await userEvent.click(screen.getByRole("button", { name: CONFIRM }));

    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1]?.[0]).toEqual(gateRequest("cohort-x"));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onView).toHaveBeenCalledWith(fresh);
  });

  it("case 5: the other two 409s re-read as well, and a failed re-read hands nothing up", async () => {
    const message = "This cohort's gate is already confirmed";
    api.send
      .mockResolvedValueOnce(fail(409, "gate_already_confirmed", message))
      .mockResolvedValueOnce(ok(a4View(CONFIRMED)));
    render(<GateActions cohortId="cohort-x" view={a4View(NEVER)} canWriteGate onView={vi.fn()} />);
    await tickAll();
    await userEvent.click(screen.getByRole("button", { name: CONFIRM }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1]?.[0]).toEqual(gateRequest("cohort-x"));
    cleanup();
    api.send.mockReset();

    api.send
      .mockResolvedValueOnce(fail(409, "gate_not_confirmed", "This cohort's gate is not confirmed"))
      .mockResolvedValueOnce(ok(a4View(REVOKED)));
    render(<GateActions cohortId="cohort-x" view={a4View(CONFIRMED)} canWriteGate onView={vi.fn()} />);
    await userEvent.type(screen.getByRole("textbox"), "Wording changed");
    await userEvent.click(screen.getByRole("button", { name: REVOKE }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(api.send.mock.calls[1]?.[0]).toEqual(gateRequest("cohort-x"));
    cleanup();
    api.send.mockReset();

    const onView = vi.fn();
    api.send
      .mockResolvedValueOnce(fail(409, "gate_version_changed", message))
      .mockResolvedValueOnce(fail(404, "cohort_not_found", "Cohort not found"));
    render(<GateActions cohortId="cohort-x" view={a4View(NEVER)} canWriteGate onView={onView} />);
    await tickAll();
    await userEvent.click(screen.getByRole("button", { name: CONFIRM }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(onView).not.toHaveBeenCalled();
  });

  it("case 6: a non-409 refusal shows its message and sends nothing more", async () => {
    const onView = vi.fn();
    api.send.mockResolvedValueOnce(fail(403, null, "Insufficient permissions"));
    render(<GateActions cohortId="cohort-x" view={a4View(NEVER)} canWriteGate onView={onView} />);
    await tickAll();
    await userEvent.click(screen.getByRole("button", { name: CONFIRM }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Insufficient permissions");
    expect(api.send).toHaveBeenCalledTimes(1);
    expect(onView).not.toHaveBeenCalled();
  });

  it("case 7: a confirmed gate revokes with a trimmed, required reason and hands the 200 view up", async () => {
    const onView = vi.fn();
    render(<GateActions cohortId="cohort-x" view={a4View(CONFIRMED)} canWriteGate onView={onView} />);

    expect(screen.queryAllByRole("checkbox")).toEqual([]);
    expect(screen.queryByRole("button", { name: CONFIRM })).toBeNull();
    const revoke = screen.getByRole("button", { name: REVOKE });
    expect(revoke).toBeDisabled();
    expect(screen.getByText(REVOKE_REASON_REQUIRED)).toBeInTheDocument();
    const field = screen.getByRole("textbox");
    expect(field).toHaveAttribute("maxlength", "500");

    await userEvent.type(field, "   ");
    expect(screen.getByRole("button", { name: REVOKE })).toBeDisabled();

    await userEvent.clear(field);
    await userEvent.type(field, "  Wording changed  ");
    expect(screen.getByRole("button", { name: REVOKE })).toBeEnabled();

    const result = { revokedCount: 1, ...a4View(REVOKED) };
    api.send.mockResolvedValueOnce(ok(result as unknown as GateView));
    await userEvent.click(screen.getByRole("button", { name: REVOKE }));

    expect(api.send).toHaveBeenCalledTimes(1);
    expect(api.send.mock.calls[0]?.[0]).toEqual(revokeGateRequest("cohort-x", "Wording changed"));
    await waitFor(() => expect(onView).toHaveBeenCalledTimes(1));
    expect(onView).toHaveBeenCalledWith(result);
  });

  it("case 8: without the role Revoke stays disabled even with a reason typed", async () => {
    render(<GateActions cohortId="cohort-x" view={a4View(CONFIRMED)} canWriteGate={false} onView={vi.fn()} />);
    await userEvent.type(screen.getByRole("textbox"), "Wording changed");
    expect(screen.getByRole("button", { name: REVOKE })).toBeDisabled();
    expect(screen.getByText(GATE_WRITE_ROLE_REASON)).toBeInTheDocument();
  });

  it("case 9: A6 — the draft banners warn but never disable Confirm", async () => {
    render(
      <GateActions cohortId="cohort-x" view={a4View(NEVER, "draft", "draft")} canWriteGate onView={vi.fn()} />,
    );
    await tickAll();
    expect(screen.getByRole("button", { name: CONFIRM })).toBeEnabled();
  });

  it("case 10: a new checklist version clears the ticks", async () => {
    const view = a4View(NEVER);
    const { rerender } = render(<GateActions cohortId="cohort-x" view={view} canWriteGate onView={vi.fn()} />);
    await tickAll();
    expect(screen.getByRole("button", { name: CONFIRM })).toBeEnabled();

    rerender(
      <GateActions
        cohortId="cohort-x"
        view={{ ...view, checklist: { ...view.checklist, version: "A4-gate@2" } }}
        canWriteGate
        onView={vi.fn()}
      />,
    );
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    expect(screen.getByRole("button", { name: CONFIRM })).toBeDisabled();
  });

  it("case 11: the class contract — choice rows, primary Confirm, danger Revoke and the error strip", async () => {
    const first = render(<GateActions cohortId="cohort-x" view={a4View(NEVER)} canWriteGate onView={vi.fn()} />);
    for (const box of screen.getAllByRole("checkbox")) expect(box.closest("label")).toHaveClass("min-h-11");
    expect(screen.getByRole("button", { name: CONFIRM })).toHaveClass("ui-button", "bg-rim", "min-h-[44px]");
    first.unmount();

    render(<GateActions cohortId="cohort-x" view={a4View(CONFIRMED)} canWriteGate onView={vi.fn()} />);
    expect(screen.getByRole("button", { name: REVOKE })).toHaveClass("ui-button", "bg-fault");
    expect(screen.getByRole("textbox")).toHaveClass("bg-surface", "min-h-[44px]");
    cleanup();

    api.send.mockResolvedValueOnce(fail(403, null, "Insufficient permissions"));
    render(<GateActions cohortId="cohort-x" view={a4View(NEVER)} canWriteGate onView={vi.fn()} />);
    await tickAll();
    await userEvent.click(screen.getByRole("button", { name: CONFIRM }));
    expect(await screen.findByRole("alert")).toHaveClass("text-fault", "bg-surface");
  });
});

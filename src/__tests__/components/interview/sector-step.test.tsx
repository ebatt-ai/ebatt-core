// @vitest-environment jsdom
/**
 * EBATT-716 Sprint 4, SPEC §5 S4 cases 5-9 (plan §45.2): the sector step's labels, its disabled
 * rule, the exact `POST /me` body it hands to `onStart`, its pending and refusal states, and the
 * renewal pre-fill.
 *
 * The seven expected labels are SPEC §5 S4's literal strings, not values derived from the
 * component, so a reworded label fails here rather than reaching a respondent. Amendment A9: every
 * checkbox label carries `min-h-11` (`choiceClassName`), both action buttons carry `min-h-[44px]`
 * (`buttonClassName`, the same 44 px), the Other field carries `text-base`, and each sector is
 * found with `getByLabelText`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import { startBody, startRequest } from "@/lib/interviews/interview-api";
import type { StartCall, StartInput } from "@/lib/interviews/interview-api";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

import SectorStep from "@/components/interview/SectorStep";

/** SPEC §5 S4's literal label list, in the owner's S-5 order. */
const LABELS = [
  "Telecom standby",
  "Utility and substation",
  "Data centre and UPS",
  "Industrial and mining",
  "Solar and hybrid",
  "Off-grid and rural",
  "Grid-scale storage",
];
const START_LABEL = "Agree and start the interview";
/** The route's own 400 sentence (me/route.ts); the step must show it verbatim. */
const REFUSAL = "Choose a sector or describe the other one.";
const OK_START: StartCall = { ok: true, status: 201, result: { stage: "answering", guides: [] } };
const SECTOR_REQUIRED: StartCall = {
  ok: false, status: 400, code: "sector_required", message: REFUSAL, details: {},
};

/** The step's props with nothing picked, blank Other and a 201-resolving `onStart`. */
function sectorProps(over: Partial<ComponentProps<typeof SectorStep>> = {}):
ComponentProps<typeof SectorStep> {
  return {
    options: INTERVIEW_SECTORS,
    picked: [],
    other: null,
    consent: { consentTextVersion: activeConsentText().version, modes: ["form"] },
    onStart: vi.fn<(input: StartInput) => Promise<StartCall>>().mockResolvedValue(OK_START),
    onBack: vi.fn(),
    ...over,
  };
}

afterEach(cleanup);

describe("EBATT-716 Sprint 4 — SectorStep sectors", () => {
  it("renders the seven S-5 checkboxes and sends two picks in offer order", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn<(input: StartInput) => Promise<StartCall>>()
      .mockResolvedValue(OK_START);
    render(<SectorStep {...sectorProps({ onStart })} />);
    for (const label of LABELS) {
      const box = screen.getByLabelText(label);
      expect(box).not.toBeChecked();
      expect(box.closest("label")).toHaveClass("min-h-11");
    }
    await user.click(screen.getByLabelText("Telecom standby"));
    await user.click(screen.getByLabelText("Solar and hybrid"));
    await user.click(screen.getByRole("button", { name: START_LABEL }));
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(onStart.mock.calls[0][0].sectors).toEqual(["telecom_standby", "solar_hybrid"]);
  });

  it("keeps the start control disabled until a sector or Other text would be sent", async () => {
    const user = userEvent.setup();
    render(<SectorStep {...sectorProps()} />);
    const start = screen.getByRole("button", { name: START_LABEL });
    expect(start).toBeDisabled();
    expect(start).toHaveClass("min-h-[44px]");
    const other = screen.getByLabelText("Other");
    expect(other).toHaveClass("text-base");
    await user.type(other, "Marine systems");
    expect(start).toBeEnabled();
    cleanup();

    render(<SectorStep {...sectorProps({ picked: ["solar_hybrid"] })} />);
    expect(screen.getByRole("button", { name: START_LABEL })).toBeEnabled();
  });

  it("hands onStart exactly the input startBody and startRequest serialise", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn<(input: StartInput) => Promise<StartCall>>()
      .mockResolvedValue(OK_START);
    render(<SectorStep {...sectorProps({ onStart })} />);
    await user.click(screen.getByLabelText("Grid-scale storage"));
    await user.click(screen.getByRole("button", { name: START_LABEL }));
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    const input = onStart.mock.calls[0][0];
    expect(input.consentTextVersion).toBe(activeConsentText().version);
    expect(input.modes).toEqual(["form"]);
    const body = startBody(input);
    expect(body).toEqual({
      consentTextVersion: activeConsentText().version,
      modes: ["form"],
      sectors: ["grid_scale_storage"],
    });
    expect(JSON.parse(String(startRequest(body).init.body))).toEqual(body);
  });
});

describe("EBATT-716 Sprint 4 — SectorStep write states", () => {
  it("disables the control while pending, claims nothing, then shows the server's refusal", async () => {
    let resolveCall: (call: StartCall) => void = () => undefined;
    const inFlight = new Promise<StartCall>((resolve) => {
      resolveCall = resolve;
    });
    const onStart = vi.fn<(input: StartInput) => Promise<StartCall>>(() => inFlight);
    const user = userEvent.setup();
    render(<SectorStep {...sectorProps({ onStart, picked: ["solar_hybrid"] })} />);
    await user.click(screen.getByRole("button", { name: START_LABEL }));
    expect(screen.getByRole("button", { name: START_LABEL })).toBeDisabled();
    expect(screen.queryByText(/started/i)).toBeNull();

    await act(async () => {
      resolveCall(SECTOR_REQUIRED);
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(REFUSAL);
    expect(screen.getByRole("button", { name: START_LABEL })).toBeEnabled();
    expect(screen.getByLabelText("Solar and hybrid")).toBeChecked();
  });

  it("pre-fills a returning respondent's sectors and Other text", () => {
    render(<SectorStep {...sectorProps({ picked: ["solar_hybrid"], other: "Marine systems" })} />);
    expect(screen.getByLabelText("Solar and hybrid")).toBeChecked();
    expect(screen.getByLabelText("Other")).toHaveValue("Marine systems");
    expect(screen.getByRole("button", { name: START_LABEL })).toBeEnabled();
  });

  it("Back calls onBack and carries the 44 px target", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    render(<SectorStep {...sectorProps({ onBack })} />);
    const back = screen.getByRole("button", { name: "Back" });
    expect(back).toHaveClass("min-h-[44px]");
    await user.click(back);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

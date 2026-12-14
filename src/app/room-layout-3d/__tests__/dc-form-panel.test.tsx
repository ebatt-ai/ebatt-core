// @vitest-environment jsdom
/**
 * EBATT-306 Sprint 5 — DC-mode form panel (spec §5-Sprint-5 cases 6–7, plan
 * §7/D3–D7). Split from useLayoutGeneration-dc.test.tsx per plan F-B — the
 * rack-form.test.tsx naming precedent, whose stateful Harness this clones.
 * Case 7 scope (plan D7, disclosed): the panel fires onClearDcSystem; the
 * client handler's 4-line body (drop payload + designMode "cabinet") is
 * tsc + review-verified — no RoomLayout3DClient render harness exists for
 * any mode.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import DesignFormPanel, { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";
import type { DcRecommendedSystemPayload } from "@/lib/dc-systems/types";
import { chooseStudioModeIn, studioModeControlIn } from "../../../../e2e/fixtures/studio-mode";

/** Summary-surface fields only (cast — the panel reads nothing else); values
 *  from the Sprint-2 row-12956 fixture. dataVintage ASCII hyphen (encoding pin). */
const rec = {
  system: {
    id: 12956, batteryVoltage: 108,
    chargerEnclosureHeightMm: 2100, chargerEnclosureWidthMm: 1800, chargerEnclosureDepthMm: 600,
    batteryEnclosureHeightMm: 2100, batteryEnclosureWidthMm: 1200, batteryEnclosureDepthMm: 600,
    vendorDescription: "Eaton",
  },
  genericSystemId: "GEN-108V-750AH",
  estimatedLandedCost: 40425,
  landedCostCurrency: "AUD",
  typicalHeatLoadW: 1234,
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  priceIndicative: true,
} as unknown as DcRecommendedSystemPayload;

/** The 207-row "No battery cabinet" case: 0×0×0 battery enclosure. */
const recNoBattery = {
  ...rec,
  system: {
    ...rec.system,
    batteryEnclosureHeightMm: 0, batteryEnclosureWidthMm: 0, batteryEnclosureDepthMm: 0,
  },
} as DcRecommendedSystemPayload;

/** An unpriced stored pick (price-on-request variant: no price key at either
 *  level) — cast as the panel's prop type until sprint 5 widens it. */
const recUnpriced = {
  system: rec.system,
  genericSystemId: rec.genericSystemId,
  typicalHeatLoadW: rec.typicalHeatLoadW,
  reviewStatus: rec.reviewStatus,
  dataVintage: rec.dataVintage,
  priceOnRequest: true,
} as unknown as DcRecommendedSystemPayload;

/** A current-vintage twin of the stored pick ("2026" under the A8 clock). */
const recFresh = { ...rec, dataVintage: "2026" } as DcRecommendedSystemPayload;

const SEND: DcSendToStudioPayload = { version: 1, savedAt: 0, choice: "cheapest", recommendation: rec };
const SEND_NO_BATTERY: DcSendToStudioPayload = { ...SEND, recommendation: recNoBattery };
const SEND_FRESH: DcSendToStudioPayload = { ...SEND, recommendation: recFresh };
const SEND_UNPRICED: DcSendToStudioPayload = { ...SEND, recommendation: recUnpriced };
const DC_FORM: FormState = { ...INITIAL_FORM, designMode: "dc" };

interface HarnessProps {
  initialForm?: FormState;
  dcSend?: DcSendToStudioPayload | null;
  onClearDcSystem?: () => void;
}

/** Stateful wrapper so segment clicks re-render (rack-form.test.tsx pattern). */
function Harness({ initialForm, dcSend, onClearDcSystem }: HarnessProps): React.ReactElement {
  const [form, setForm] = useState<FormState>(initialForm ?? INITIAL_FORM);
  return (
    <DesignFormPanel
      form={form}
      updateField={(field, value) => setForm((prev) => ({ ...prev, [field]: value }))}
      setForm={setForm}
      cabinets={[]}
      getSelectedCabinet={() => null}
      effectiveCabinet={null}
      batteryDims={null}
      currentClearances={DEFAULT_CLEARANCES}
      computedSystemVoltage={110}
      loading={false}
      handleGenerate={vi.fn(async () => {})}
      workflowPrePopulated={false}
      dcSend={dcSend}
      onClearDcSystem={onClearDcSystem}
    />
  );
}

// A8: the clock only (never the timers — a bare vi.useFakeTimers stalls the React
// scheduler in jsdom); the repo's own precedent, dc-system-tools.test.ts:307.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-14T00:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("DesignFormPanel dc mode (EBATT-306 Sprint 5)", () => {
  it("P6a: payload held + designMode dc — third segment + summary render, DC gating hides strictly more than rack mode; leaving via a segment keeps the payload held", async () => {
    const { getByRole, getByText, queryByRole, queryByText, findByText } = render(
      <Harness initialForm={DC_FORM} dcSend={SEND} onClearDcSystem={vi.fn()} />,
    );
    // Third segment present and the summary renders the payload verbatim.
    expect(studioModeControlIn(screen, "dc")).toBeInTheDocument();
    expect(getByText("Eaton")).toBeInTheDocument();
    expect(getByText("GEN-108V-750AH")).toBeInTheDocument();
    // EBATT-709: the stored pick is 2019-2020, so its price is withheld at read time.
    // EBATT-989 Sprint 2: the price line is a lazy chunk, so it is awaited.
    await findByText("Price on request · 2019-2020");
    expect(queryByText("40,425")).toBeNull();
    expect(queryByText("AUD")).toBeNull();
    expect(queryByText("INDICATIVE · 2019-2020")).toBeNull();
    expect(getByText("2100 × 1800 × 600 mm")).toBeInTheDocument(); // charger H×W×D
    expect(getByText("2100 × 1200 × 600 mm")).toBeInTheDocument(); // battery H×W×D
    expect(getByText("unreviewed")).toBeInTheDocument();
    expect(getByText("1,234 W")).toBeInTheDocument();
    expect(getByRole("button", { name: "Remove DC system" })).toBeInTheDocument();
    // D3 gating: cabinet selection, battery dims/count, charger toggle, and
    // preview/compare hidden; room dims, sector preset, Generate remain.
    expect(queryByRole("button", { name: "Library" })).toBeNull();
    expect(queryByText("Battery Dimensions")).toBeNull();
    expect(queryByText("Battery Count")).toBeNull();
    expect(queryByText("Include charger cabinet")).toBeNull();
    expect(queryByText("Layout Preview")).toBeNull();
    expect(getByText("Room Dimensions")).toBeInTheDocument();
    expect(getByText("Sector Preset")).toBeInTheDocument();
    expect(getByRole("button", { name: "Generate Layout" })).toBeInTheDocument();

    // D5 widening: leaving "dc" via the cabinet segment works; the payload
    // stays held (segment remains) while the summary hides (§3 step 7).
    chooseStudioModeIn(screen, "cabinet", fireEvent);
    expect(studioModeControlIn(screen, "dc")).toBeInTheDocument();
    expect(queryByRole("button", { name: "Remove DC system" })).toBeNull();
    expect(getByRole("button", { name: "Library" })).toBeInTheDocument();
  });

  it("P6b: a 0×0×0 battery enclosure renders the 'No battery cabinet' variant, never '0 × 0 × 0 mm'", () => {
    const { getByText, queryByText } = render(
      <Harness initialForm={DC_FORM} dcSend={SEND_NO_BATTERY} onClearDcSystem={vi.fn()} />,
    );
    expect(getByText("No battery cabinet")).toBeInTheDocument();
    expect(queryByText("0 × 0 × 0 mm")).toBeNull();
    expect(getByText("2100 × 1800 × 600 mm")).toBeInTheDocument(); // charger intact
  });

  it("P6c: payload absent — no DC segment, no summary, cabinet sections present even on a stale designMode 'dc' (both-conditions rule)", () => {
    const { getByRole, getByText, queryByRole, queryByText } = render(
      <Harness initialForm={DC_FORM} />,
    );
    expect(studioModeControlIn(screen, "dc")).toBeNull();
    expect(queryByText("INDICATIVE · 2019-2020")).toBeNull();
    expect(queryByRole("button", { name: "Remove DC system" })).toBeNull();
    // Cabinet sections present — the stale "dc" value cannot leak UI.
    expect(getByRole("button", { name: "Library" })).toBeInTheDocument();
    expect(getByText("Battery Dimensions")).toBeInTheDocument();
    expect(getByText("Battery Count")).toBeInTheDocument();
    expect(getByText("Include charger cabinet")).toBeInTheDocument();
    expect(getByText("Layout Preview")).toBeInTheDocument();
  });

  it("P6d: a current-vintage stored pick keeps its amount, currency and INDICATIVE pill (EBATT-709 A2)", async () => {
    const { getByText, findByText } = render(
      <Harness initialForm={DC_FORM} dcSend={SEND_FRESH} onClearDcSystem={vi.fn()} />,
    );
    // EBATT-989 Sprint 2: the price line loads lazily.
    await findByText("40,425");
    expect(getByText("40,425")).toBeInTheDocument();
    expect(getByText("AUD")).toBeInTheDocument();
    expect(getByText("INDICATIVE · 2026")).toBeInTheDocument();
  });

  it("P6e: an unpriced stored pick renders price on request with no number and the review-status row (EBATT-709 case 6)", async () => {
    const { container, getByRole, getByText, findByText } = render(
      <Harness initialForm={DC_FORM} dcSend={SEND_UNPRICED} onClearDcSystem={vi.fn()} />,
    );
    // EBATT-989 Sprint 2: the price line loads lazily.
    await findByText("Price on request · 2019-2020");
    expect(getByText("unreviewed")).toBeInTheDocument();
    expect(getByRole("button", { name: "Remove DC system" })).toBeInTheDocument();
    // No amount and no derived price figure; the vintage is the only digit run.
    expect(container.textContent).not.toContain("40,425");
    expect(container.textContent).not.toContain("AUD");
    expect(container.textContent).not.toContain("INDICATIVE");
    const digitRuns = (container.textContent ?? "").match(/\d+/g) ?? [];
    expect(digitRuns).toEqual(
      expect.arrayContaining(["2019", "2020"]),
    );
  });

  it("P7: clicking Remove DC system fires onClearDcSystem exactly once", () => {
    const onClear = vi.fn();
    const { getByRole } = render(
      <Harness initialForm={DC_FORM} dcSend={SEND} onClearDcSystem={onClear} />,
    );
    fireEvent.click(getByRole("button", { name: "Remove DC system" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

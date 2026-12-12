// @vitest-environment jsdom
/**
 * EBATT-939 Sprint 3 — the LFP-2 AI result card renders the engine's
 * `voltageNote` under `lfp2-bus-voltage-check`, below the racks line and above
 * the provisional block, and renders no line (and no `undefined`/`null` text)
 * when the block carries none — a result saved before LFP-2. Every value comes
 * from the prop object; the card never recomputes anything.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { LithiumResultCard } from "../lithium-result-card";
import type { LithiumResultCardData } from "../lithium-result-card";
import { LFP_METHOD_VERSION } from "@/lib/calculations/shared/lithium-sizing-types";

afterEach(cleanup);

const CHECKED =
  "Current check at 43.50 V bus (44.00 V minimum operating voltage less 0.50 V cable drop); 2.93 V per cell.";
const NOT_CHECKED = "Bus voltage under the last load: not checked.";

const base: LithiumResultCardData = {
  requiredCapacityAh: 483,
  lithiumSizing: { methodVersion: LFP_METHOD_VERSION },
};

describe("EBATT-939 — LithiumResultCard bus-voltage line", () => {
  it("renders the engine's voltageNote under lfp2-bus-voltage-check", () => {
    render(
      <LithiumResultCard
        data={{ ...base, lithiumSizing: { methodVersion: LFP_METHOD_VERSION, voltageNote: CHECKED } }}
      />,
    );

    expect(screen.getByTestId("lfp2-bus-voltage-check").textContent).toBe(CHECKED);
  });

  it("renders the 'not checked' disclosure verbatim when no voltage was supplied", () => {
    render(
      <LithiumResultCard
        data={{
          ...base,
          lithiumSizing: { methodVersion: LFP_METHOD_VERSION, voltageNote: NOT_CHECKED },
        }}
      />,
    );

    expect(screen.getByTestId("lfp2-bus-voltage-check").textContent).toBe(NOT_CHECKED);
  });

  it("omits the line for a block with no voltageNote and shows no undefined/null text", () => {
    const { container } = render(<LithiumResultCard data={base} />);

    expect(screen.queryByTestId("lfp2-bus-voltage-check")).toBeNull();
    expect(container.textContent).not.toContain("undefined");
    expect(container.textContent).not.toContain("null");
  });

  it("places the line below racks and above the provisional block", () => {
    const { container } = render(
      <LithiumResultCard
        data={{
          ...base,
          racks: { required: 5, installed: 6, cRateOnRequiredRacks: 0.08 },
          provisional: "current rating not derated for temperature",
          lithiumSizing: { methodVersion: LFP_METHOD_VERSION, voltageNote: CHECKED },
        }}
      />,
    );

    const markup = container.innerHTML;
    const racksIndex = markup.indexOf('data-testid="lfp1-racks"');
    const noteIndex = markup.indexOf('data-testid="lfp2-bus-voltage-check"');
    const provisionalIndex = markup.indexOf('data-testid="lfp1-provisional"');
    expect(racksIndex).toBeGreaterThan(-1);
    expect(noteIndex).toBeGreaterThan(racksIndex);
    expect(provisionalIndex).toBeGreaterThan(noteIndex);
  });
});

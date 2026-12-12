// @vitest-environment jsdom
/**
 * EBATT-914 Sprint 3 — the LFP-1 result summary is a pure projection of the
 * engine's `lithiumSizing` block: the governing label, the racks, the C-rate,
 * the rated capacity and the provisional stamp, with no recomputation and no
 * IEEE 485 wording (spec §4.5, §5 Sprint 3 cases 1–4).
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";
import type {
  LithiumGoverningCheck,
  LfpStringCheck,
  LfpStringCheckId,
  LfpStringCheckStatus,
  LfpStringDesign,
} from "@/lib/calculations/shared/lithium-sizing-types";
import { LithiumSizingSummary } from "@/components/tools/LithiumSizingSummary";
import type { LithiumCatalogueField } from "@/lib/batteries/lithium-catalogue-fill";
import { EMPTY_LITHIUM_FIELDS } from "@/hooks/useLithiumSizingInputs";

afterEach(cleanup);

/** Only the fields the component reads; the engine fills the rest. */
function fixture(overrides: Partial<IEEE485LithiumSizing> = {}): IEEE485LithiumSizing {
  return {
    methodVersion: "LFP-1",
    governedBy: "ampere-hours",
    racks: { rackAh: 100, racksRequired: 4, racksInstalled: 5, cRateOnRequiredRacks: 0.75 },
    ratedAhOneDecimal: 330,
    provisional: null,
    factors: {
      continuousC: { value: 1, source: "default" },
      startingCharge: { value: 1, source: "default" },
      maxDischargeTemperature: { value: 55, source: "default" },
    },
    ...overrides,
  } as unknown as IEEE485LithiumSizing;
}

describe("LithiumSizingSummary — the governing label", () => {
  const CASES: Array<[LithiumGoverningCheck, string]> = [
    ["ampere-hours", "Sized by: the ampere-hour limit"],
    ["current", "Sized by: the current limit"],
    ["low-charge", "Sized by: the low-charge limit"],
  ];

  it.each(CASES)("maps %s to its exact sentence", (governedBy, sentence) => {
    render(<LithiumSizingSummary lithiumSizing={fixture({ governedBy })} />);
    expect(screen.getByTestId("lithium-sizing-summary")).toHaveTextContent(sentence);
  });
});

describe("LithiumSizingSummary — racks, C-rate and capacity", () => {
  it("renders 4 required / 5 installed, 0.75 C and 330.0 Ah", () => {
    render(<LithiumSizingSummary lithiumSizing={fixture()} />);
    expect(screen.getByTestId("lithium-racks")).toHaveTextContent("Racks: 4 required / 5 installed");
    expect(screen.getByTestId("lithium-crate")).toHaveTextContent("Largest load on 4 racks: 0.75 C");
    expect(screen.getByTestId("lithium-rated-ah")).toHaveTextContent("Rated capacity: 330.0 Ah");
  });

  it("rounds a non-terminating C-rate to two decimals", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          racks: {
            rackAh: 100,
            racksRequired: 4,
            racksInstalled: 5,
            cRateOnRequiredRacks: 0.6818181818181818,
          },
        })}
      />,
    );
    const crate = screen.getByTestId("lithium-crate");
    expect(crate).toHaveTextContent("Largest load on 4 racks: 0.68 C");
    expect(crate.textContent ?? "").not.toContain("0.6818181818181818");
  });

  it("names the result's method version in the kicker", () => {
    render(<LithiumSizingSummary lithiumSizing={fixture({ methodVersion: "LFP-2" })} />);
    expect(screen.getByTestId("lithium-sizing-summary")).toHaveTextContent("LFP-2");
  });
});

describe("LithiumSizingSummary — the provisional stamp", () => {
  it("renders the engine's line as a sentence when provisional is set", () => {
    render(
      <LithiumSizingSummary lithiumSizing={fixture({ provisional: "no cold derate applied" })} />,
    );
    const block = screen.getByTestId("lithium-provisional");
    expect(block).toHaveTextContent("no cold derate applied.");
  });

  it("splits the joined 0 °C stamp into one sentence per engine stamp", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          provisional:
            "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed",
        })}
      />,
    );
    const sentences = Array.from(
      screen.getByTestId("lithium-provisional").querySelectorAll("p"),
    ).map((node) => node.textContent);
    expect(sentences).toEqual([
      "no cold derate applied.",
      "current rating not derated for temperature.",
      "continuous current rating not entered.",
      "1 C assumed.",
    ]);
  });

  it("renders no stamp when provisional is null", () => {
    render(<LithiumSizingSummary lithiumSizing={fixture({ provisional: null })} />);
    expect(screen.queryByTestId("lithium-provisional")).toBeNull();
    expect(screen.getByTestId("lithium-sizing-summary")).not.toHaveTextContent(
      "no cold derate applied",
    );
  });
});

describe("LithiumSizingSummary — the LFP-2 factor lines", () => {
  it("renders the default current rating with its source", () => {
    render(<LithiumSizingSummary lithiumSizing={fixture()} />);
    expect(screen.getByTestId("lithium-current-rating")).toHaveTextContent(
      "Current rating: 1 C (default)",
    );
    expect(screen.getByTestId("lithium-starting-charge")).toHaveTextContent(
      "Starting charge: 100.0 % (default)",
    );
    expect(screen.getByTestId("lithium-max-discharge-temperature")).toHaveTextContent(
      "Maximum discharge temperature: 55 °C (default)",
    );
  });

  it("renders an entered table rating with the applied row temperature", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: {
            continuousC: { value: 0.5, source: "entered" },
            currentRatingAppliedAtC: { value: 0, source: "entered" },
            startingCharge: { value: 0.8, source: "entered" },
            maxDischargeTemperature: { value: 45, source: "entered" },
          },
        } as unknown as Partial<IEEE485LithiumSizing>)}
      />,
    );
    expect(screen.getByTestId("lithium-current-rating")).toHaveTextContent(
      "Current rating: 0.5 C (entered, table row 0 °C)",
    );
    expect(screen.getByTestId("lithium-starting-charge")).toHaveTextContent(
      "Starting charge: 80.0 % (entered)",
    );
    expect(screen.getByTestId("lithium-max-discharge-temperature")).toHaveTextContent(
      "Maximum discharge temperature: 45 °C (entered)",
    );
  });

  it("omits the starting-charge and ceiling lines when those factors are absent", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: { continuousC: { value: 1, source: "default" } },
        } as unknown as Partial<IEEE485LithiumSizing>)}
      />,
    );
    expect(screen.queryByTestId("lithium-starting-charge")).toBeNull();
    expect(screen.queryByTestId("lithium-max-discharge-temperature")).toBeNull();
    expect(screen.getByTestId("lithium-current-rating")).toHaveTextContent(
      "Current rating: 1 C (default)",
    );
  });
});

describe("LithiumSizingSummary — no lead-acid wording", () => {
  it("renders none of the IEEE 485 factor names", () => {
    const { container } = render(<LithiumSizingSummary lithiumSizing={fixture()} />);
    const text = container.textContent ?? "";
    for (const word of ["Peukert", "efficiency", "Max DoD", "Kt", "IEEE 485"]) {
      expect(text).not.toContain(word);
    }
  });
});

/** One engine-shaped check; the component prints `message` verbatim. */
function stringCheck(
  id: LfpStringCheckId,
  status: LfpStringCheckStatus,
  message: string,
): LfpStringCheck {
  return { id, status, busVoltageV: null, minVpc: null, maxVpc: null, actualVpc: null, message };
}

const RA_CHECKS: LfpStringCheck[] = [
  stringCheck(
    "float",
    "high",
    "Float voltage: 54.00 V over 15 cells is 3.60 V/cell, above the entered window 3.30-3.45 V/cell.",
  ),
  stringCheck(
    "charge-max",
    "not-checked",
    "Charge maximum: not checked — enter the bus maximum charge voltage and the charge maximum per cell.",
  ),
  stringCheck(
    "cutoff",
    "not-checked",
    "Cut-off: not checked — enter the minimum load operating voltage and the cut-off per cell.",
  ),
];

function stringDesign(overrides: Partial<LfpStringDesign> = {}): LfpStringDesign {
  return {
    cellsInSeries: 15,
    options: { minCells: 16, maxCells: 16 },
    recommendedCells: 16,
    checks: RA_CHECKS,
    warnings: [],
    ...overrides,
  };
}

describe("EBATT-942 — the string-design checks and advisory", () => {
  it("renders one check node per engine message and the feasible advisory", () => {
    const { container } = render(
      <LithiumSizingSummary lithiumSizing={fixture({ stringDesign: stringDesign() })} />,
    );

    for (const check of RA_CHECKS) {
      expect(screen.getByTestId(`lithium-string-check-${check.id}`)).toHaveTextContent(
        check.message,
      );
    }
    expect(screen.getByTestId("lithium-string-advisory")).toHaveTextContent(
      "Advisory: 16 cells in series fits every entered limit; the rated Ah is unchanged.",
    );
    const text = container.textContent ?? "";
    expect(text).not.toContain("IEEE 485");
    expect(text).not.toContain("6.2.2");
  });

  it("renders the no-limits advisory when every check is not-checked", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          stringDesign: stringDesign({
            options: null,
            recommendedCells: null,
            checks: [
              stringCheck("float", "not-checked", "Float voltage: not checked."),
              stringCheck("charge-max", "not-checked", "Charge maximum: not checked."),
              stringCheck("cutoff", "not-checked", "Cut-off: not checked."),
            ],
          }),
        })}
      />,
    );

    expect(screen.getByTestId("lithium-string-advisory")).toHaveTextContent(
      "Advisory: no cell limits entered; the string check is not checked.",
    );
  });

  it("renders the no-feasible-count advisory when a check ran but no count fits", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          stringDesign: stringDesign({
            options: null,
            recommendedCells: null,
            checks: [stringCheck("float", "high", "Float voltage: 54.00 V over 15 cells is 3.60 V/cell.")],
          }),
        })}
      />,
    );

    expect(screen.getByTestId("lithium-string-advisory")).toHaveTextContent(
      "Advisory: no cell count fits every entered limit; the rated Ah is unchanged.",
    );
  });

  it("renders no string-design block for a result without one", () => {
    render(<LithiumSizingSummary lithiumSizing={fixture()} />);
    expect(screen.queryByTestId("lithium-string-design")).toBeNull();
  });
});

describe("EBATT-945 — the recharge block", () => {
  const MESSAGES = [
    "Charger current 31.2 A = continuous load 10.4 A + recharge current 20.8 A at 4 h; within the entered charge current limit 300.0 A (100.0 A per module x 3 installed modules).",
    "Charge efficiency factor not entered: 1.00 used, so the recharge current restores only the Ah removed, with no allowance for charge losses.",
  ];
  const RECHARGE = {
    status: "sized",
    requiredRechargeCurrentA: 20.8,
    ahToRestore: 83.2,
    messages: MESSAGES,
    chargeTemperature: {
      message:
        "Charge temperature: not checked — charge temperature limit not entered.",
    },
  };

  it("prints every message and the charge-temperature sentence", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({ recharge: RECHARGE } as unknown as Partial<IEEE485LithiumSizing>)}
      />,
    );
    const block = screen.getByTestId("lithium-recharge");
    const rendered = Array.from(block.querySelectorAll("p")).map((node) => node.textContent);
    expect(rendered).toEqual([
      ...MESSAGES,
      "Charge temperature: not checked — charge temperature limit not entered.",
    ]);
    expect(screen.getByTestId("lithium-charge-temperature")).toHaveTextContent(
      "Charge temperature: not checked — charge temperature limit not entered.",
    );
  });

  it("renders neither test id for a block without recharge", () => {
    render(<LithiumSizingSummary lithiumSizing={fixture()} />);
    expect(screen.queryByTestId("lithium-recharge")).toBeNull();
    expect(screen.queryByTestId("lithium-charge-temperature")).toBeNull();
  });
});

describe("EBATT-953 — catalogue attribution", () => {
  const FIELDS = {
    ...EMPTY_LITHIUM_FIELDS,
    continuousC: 0.43,
    rackAh: 230,
    maxDischargeTemperature: 45,
    cellChargeMaxV: 3.65,
  };
  function catalogue(
    marks: LithiumCatalogueField[],
    fields: Partial<typeof FIELDS> = {},
  ) {
    return { marks: new Set<LithiumCatalogueField>(marks), fields: { ...FIELDS, ...fields } };
  }

  it("attributes the current rating to the catalogue only when the result agrees", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: { continuousC: { value: 0.43, source: "entered" } },
        } as unknown as Partial<IEEE485LithiumSizing>)}
        catalogue={catalogue(["rackAh", "continuousC", "cellChargeMaxV"])}
      />,
    );
    expect(screen.getByTestId("lithium-current-rating")).toHaveTextContent(
      "Current rating: 0.43 C (catalogue)",
    );
    expect(screen.getByTestId("lithium-catalogue-fill")).toHaveTextContent(
      "Catalogue fill in the form: rack capacity, continuous rating, cell charge maximum.",
    );
  });

  it("never relabels a default-sourced result as catalogue from an equal mark", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: { continuousC: { value: 1, source: "default" } },
          provisional: "continuous current rating not entered; 1 C assumed",
        } as unknown as Partial<IEEE485LithiumSizing>)}
        catalogue={catalogue(["continuousC"], { continuousC: 1 })}
      />,
    );
    const line = screen.getByTestId("lithium-current-rating");
    expect(line).toHaveTextContent("Current rating: 1 C (default)");
    expect(line).not.toHaveTextContent("catalogue");
    expect(screen.getByTestId("lithium-catalogue-fill")).toHaveTextContent(
      "Catalogue fill in the form: continuous rating.",
    );
  });

  it("never relabels a table-row result as catalogue from an equal mark", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: {
            continuousC: { value: 0.43, source: "entered" },
            currentRatingAppliedAtC: { value: 0, source: "entered" },
          },
        } as unknown as Partial<IEEE485LithiumSizing>)}
        catalogue={catalogue(["continuousC"])}
      />,
    );
    const line = screen.getByTestId("lithium-current-rating");
    expect(line).toHaveTextContent("Current rating: 0.43 C (entered, table row 0 °C)");
    expect(line).not.toHaveTextContent("catalogue");
  });

  it("keeps a stale result entered and still describes the form", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: { continuousC: { value: 0.5, source: "entered" } },
        } as unknown as Partial<IEEE485LithiumSizing>)}
        catalogue={catalogue(["continuousC"])}
      />,
    );
    expect(screen.getByTestId("lithium-current-rating")).toHaveTextContent(
      "Current rating: 0.5 C (entered)",
    );
    expect(screen.getByTestId("lithium-catalogue-fill")).toBeInTheDocument();
  });

  it("renders the engine's own source and no fill line without the catalogue prop", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: { continuousC: { value: 0.43, source: "entered" } },
        } as unknown as Partial<IEEE485LithiumSizing>)}
      />,
    );
    expect(screen.getByTestId("lithium-current-rating")).toHaveTextContent(
      "Current rating: 0.43 C (entered)",
    );
    expect(screen.queryByTestId("lithium-catalogue-fill")).toBeNull();
  });

  it("attributes the maximum discharge temperature only with an entered equal value", () => {
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: {
            continuousC: { value: 0.43, source: "entered" },
            maxDischargeTemperature: { value: 45, source: "entered" },
          },
        } as unknown as Partial<IEEE485LithiumSizing>)}
        catalogue={catalogue(["maxDischargeTemperature"])}
      />,
    );
    expect(screen.getByTestId("lithium-max-discharge-temperature")).toHaveTextContent(
      "Maximum discharge temperature: 45 °C (catalogue)",
    );

    cleanup();
    render(
      <LithiumSizingSummary
        lithiumSizing={fixture({
          factors: {
            continuousC: { value: 0.43, source: "entered" },
            maxDischargeTemperature: { value: 45, source: "default" },
          },
        } as unknown as Partial<IEEE485LithiumSizing>)}
        catalogue={catalogue(["maxDischargeTemperature"])}
      />,
    );
    expect(screen.getByTestId("lithium-max-discharge-temperature")).toHaveTextContent(
      "Maximum discharge temperature: 45 °C (default)",
    );
    expect(screen.getByTestId("lithium-max-discharge-temperature")).not.toHaveTextContent(
      "catalogue",
    );
  });

  it("prints the fill line for an unrelated mark without relabelling either factor", () => {
    render(
      <LithiumSizingSummary lithiumSizing={fixture()} catalogue={catalogue(["rackAh"])} />,
    );
    expect(screen.getByTestId("lithium-catalogue-fill")).toHaveTextContent(
      "Catalogue fill in the form: rack capacity.",
    );
    expect(screen.getByTestId("lithium-current-rating")).not.toHaveTextContent("catalogue");
    expect(screen.getByTestId("lithium-max-discharge-temperature")).not.toHaveTextContent(
      "catalogue",
    );
  });
});

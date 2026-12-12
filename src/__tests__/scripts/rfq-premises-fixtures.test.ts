/**
 * EBATT-766 Sprint 3: the probe premise fixtures (scripts/lib/rfq-premises.ts) must pass the
 * premise schema the route gate uses from Sprint 4, so a bad fixture fails here rather than as
 * five red RA legs once POST /api/v1/quotes refuses premise-less sizing RFQs.
 */
import { describe, expect, it } from "vitest";
import { checkSizingPremises } from "@/lib/quotes/sizing-premises";
import { sourceDataSchema } from "@/lib/quotes/schemas";
import {
  DCSC_RFQ_PREMISES,
  DCSC_RFQ_SOURCE,
  IEEE485_RFQ_SOURCE,
} from "../../../scripts/lib/rfq-premises";

const PROBE_DCSC_VOLTAGE = 48;

describe("EBATT-766 probe premise fixtures", () => {
  it("should pass the ieee485_calculator premise check with IEEE485_RFQ_SOURCE", () => {
    expect(checkSizingPremises("ieee485_calculator", IEEE485_RFQ_SOURCE)).toEqual({ ok: true });
  });

  it("should pass the dcsc_configurator premise check with DCSC_RFQ_SOURCE", () => {
    expect(checkSizingPremises("dcsc_configurator", DCSC_RFQ_SOURCE)).toEqual({ ok: true });
  });

  it("should pass the dcsc_configurator premise check when DCSC_RFQ_PREMISES is spread into a payload", () => {
    const payload = {
      calculationType: "dcsc_configurator",
      nominalBatteryVoltage: PROBE_DCSC_VOLTAGE,
      ...DCSC_RFQ_PREMISES,
    };
    expect(checkSizingPremises("dcsc_configurator", payload)).toEqual({ ok: true });
  });

  it("should be accepted by the AI tool's sourceDataSchema for the IEEE 485 fixture", () => {
    expect(sourceDataSchema.safeParse(IEEE485_RFQ_SOURCE).success).toBe(true);
  });

  it("should survive the JSON round trip the probes send as sourceDataJson", () => {
    const wire = JSON.parse(JSON.stringify(DCSC_RFQ_SOURCE)) as unknown;
    expect(checkSizingPremises("dcsc_configurator", wire)).toEqual({ ok: true });
  });
});

/**
 * EBATT-912 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview the public IEEE 485 route sizes
 * lithium through LFP-1 (ADR-077) and resolves the per-chemistry margin itself:
 *
 *   RA-912a  row 6 lithium (10 A 60 min, then 300 A 1 min, 115.2 V, 36 cells)
 *            with NO designMargin sent → 200, requiredCellCapacity 330,
 *            designMargin 1.10, governedBy "current", racks 4 / 5, C-rate 0.75,
 *            the margin factor sourced "default", working.sizedBy
 *            "the current limit".
 *   RA-912b  the same loads as VRLA with no margin → 200,
 *            requiredCellCapacity 82, designMargin 1.15 and no lithiumSizing key.
 *   RA-912c  row 2 at 5 °C with no cold figure → 200, requiredCellCapacity 235,
 *            ratedAhOneDecimal 234.5, provisional "no cold derate applied; current
 *            rating not derated for temperature".
 *
 * Each POST is cookie-free, so it mints its own anonymous id and spends 1 of a
 * fresh id's 3 free uses. `retries` stays 0: the route is metered per identity.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-sizing-engine.ts
 * Exit 0 only when all three legs PASS; a throw or zero legs exits 1.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;

interface CalcLoad {
  id: number;
  type: "dc";
  power: number;
  current: number;
  startTime: number;
  endTime: number;
  duration: number;
  powerFactor: number;
  inverterEfficiency: number;
  description: string;
}

interface LithiumOptions {
  cellsInSeries: number;
}

interface CalcBody {
  loads: CalcLoad[];
  batteryType: "lithium" | "vrla";
  systemVoltage: number;
  temperature: number;
  lithium?: LithiumOptions;
}

interface LithiumResult {
  governedBy?: string;
  ratedAhOneDecimal?: number;
  provisional?: string | null;
  racks?: {
    racksRequired?: number;
    racksInstalled?: number;
    cRateOnRequiredRacks?: number;
  };
  factors?: { designMargin?: { value?: number; source?: string } };
  working?: { sizedBy?: string };
}

interface CalcResult {
  requiredCellCapacity?: number;
  designMargin?: number;
  lithiumSizing?: LithiumResult;
}

interface Envelope {
  success?: boolean;
  result?: CalcResult;
  error?: { message?: string };
}

/** Full wire shape: the schema's #769 unit check skips `current: 0`, as the UI sends. */
function dcLoad(
  id: number,
  powerKw: number,
  startTime: number,
  endTime: number,
): CalcLoad {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `RA-912 load ${id}`,
  };
}

const ROW6: CalcLoad[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];
const ROW2: CalcLoad[] = [dcLoad(1, 2.304, 0, 480), dcLoad(2, 13.824, 480, 481)];

const LITHIUM_ROW6: CalcBody = {
  loads: ROW6,
  batteryType: "lithium",
  systemVoltage: 115.2,
  temperature: 25,
  lithium: { cellsInSeries: 36 },
};
const VRLA_ROW6: CalcBody = {
  loads: ROW6,
  batteryType: "vrla",
  systemVoltage: 115.2,
  temperature: 25,
};
const LITHIUM_ROW2_COLD: CalcBody = {
  loads: ROW2,
  batteryType: "lithium",
  systemVoltage: 115.2,
  temperature: 5,
  lithium: { cellsInSeries: 36 },
};

interface Reply {
  status: number;
  body: Envelope | null;
}

const probe = createProbe("EBATT-912 §8.A LFP sizing engine");

async function post(body: CalcBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-912 POST calculate/ieee485" },
  );
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed };
}

/** The 200 envelope's result, or a FAIL reason naming only status/scalars. */
function resultOf(reply: Reply): CalcResult | string {
  if (reply.status !== 200) return `status ${reply.status}`;
  if (reply.body === null) return "body is not JSON";
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  return reply.body.result ?? "body has no result";
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-912 LFP sizing engine against ${BASE_URL}`);

  await probe.leg("912a", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(LITHIUM_ROW6));
    if (typeof result === "string") return result;
    if (result.requiredCellCapacity !== 330) {
      return `requiredCellCapacity ${String(result.requiredCellCapacity)} (want 330)`;
    }
    if (result.designMargin !== 1.1) {
      return `designMargin ${String(result.designMargin)} (want 1.10)`;
    }
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    if (block.governedBy !== "current") {
      return `governedBy ${String(block.governedBy)} (want current)`;
    }
    if (block.racks?.racksRequired !== 4) {
      return `racksRequired ${String(block.racks?.racksRequired)} (want 4)`;
    }
    if (block.racks?.racksInstalled !== 5) {
      return `racksInstalled ${String(block.racks?.racksInstalled)} (want 5)`;
    }
    if (block.racks?.cRateOnRequiredRacks !== 0.75) {
      return `cRateOnRequiredRacks ${String(block.racks?.cRateOnRequiredRacks)} (want 0.75)`;
    }
    const factor = block.factors?.designMargin;
    if (factor?.value !== 0.1 || factor.source !== "default") {
      return `designMargin factor ${JSON.stringify(factor)} (want {value:0.1,source:default})`;
    }
    return block.working?.sizedBy === "the current limit"
      ? null
      : `working.sizedBy ${String(block.working?.sizedBy)} (want "the current limit")`;
  });

  await probe.leg("912b", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(VRLA_ROW6));
    if (typeof result === "string") return result;
    if (result.requiredCellCapacity !== 82) {
      return `requiredCellCapacity ${String(result.requiredCellCapacity)} (want 82)`;
    }
    if (result.designMargin !== 1.15) {
      return `designMargin ${String(result.designMargin)} (want 1.15)`;
    }
    return "lithiumSizing" in result ? "VRLA result carried a lithiumSizing key" : null;
  });

  await probe.leg("912c", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(LITHIUM_ROW2_COLD));
    if (typeof result === "string") return result;
    if (result.requiredCellCapacity !== 235) {
      return `requiredCellCapacity ${String(result.requiredCellCapacity)} (want 235)`;
    }
    const block = result.lithiumSizing;
    if (block === undefined) return "result has no lithiumSizing block";
    if (block.ratedAhOneDecimal !== 234.5) {
      return `ratedAhOneDecimal ${String(block.ratedAhOneDecimal)} (want 234.5)`;
    }
    const want =
      "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed";
    return block.provisional === want
      ? null
      : `provisional ${String(block.provisional)} (want ${JSON.stringify(want)})`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-912 probe crashed: ${errorText(err)}`);
  probe.finish();
});

/**
 * EBATT-BUGFIX-3049 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview the public IEEE 485 route sizes
 * lithium through LFP-2 (ADR-077) and discloses the OD-52 a current-derate
 * provisional below 20 °C without moving the sized number:
 *
 *   RA-3049a  row 6 at 0 °C with default ratings → 200, requiredCellCapacity 330,
 *             governedBy "current", ratedAhOneDecimal 330, and
 *             provisional "no cold derate applied; current rating not derated
 *             for temperature; continuous current rating not entered; 1 C assumed".
 *   RA-3049b  the identical body at 25 °C → 200, requiredCellCapacity 330 (the
 *             same number the unchanged path gives) and the default-current stamp.
 *   RA-3049c  the 0 °C body with an entered continuous rating (1 C) → 200,
 *             requiredCellCapacity 330 and provisional "no cold derate applied".
 *   RA-3049d  the 0 °C body with a cold figure entered (1.00) → 200,
 *             requiredCellCapacity 330 and provisional "current rating not
 *             derated for temperature; continuous current rating not entered;
 *             1 C assumed".
 *
 * Each POST is cookie-free, so it mints its own anonymous id and spends 1 of a
 * fresh id's 3 free uses. `retries` stays 0: the route is metered per identity.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-current-temp-provisional.ts
 * Exit 0 only when all four legs PASS; a throw or zero legs exits 1.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;
const JOINED =
  "no cold derate applied; current rating not derated for temperature; continuous current rating not entered; 1 C assumed";
const CURRENT_ONLY =
  "current rating not derated for temperature; continuous current rating not entered; 1 C assumed";
const DEFAULT_CURRENT = "continuous current rating not entered; 1 C assumed";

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
  continuousC?: number;
  coldCapacityFraction?: number;
}

interface CalcBody {
  loads: CalcLoad[];
  batteryType: "lithium";
  systemVoltage: number;
  temperature: number;
  lithium: LithiumOptions;
}

interface LithiumResult {
  governedBy?: string;
  ratedAhOneDecimal?: number;
  provisional?: string | null;
}

interface CalcResult {
  requiredCellCapacity?: number;
  lithiumSizing?: LithiumResult;
}

interface Envelope {
  success?: boolean;
  result?: CalcResult;
  error?: { message?: string };
}

/** Full wire shape: the schema's #769 unit check skips `current: 0`, as the UI sends. */
function dcLoad(id: number, powerKw: number, startTime: number, endTime: number): CalcLoad {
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
    description: `RA-3049 load ${id}`,
  };
}

const ROW6: CalcLoad[] = [dcLoad(1, 1.152, 0, 60), dcLoad(2, 34.56, 60, 61)];

const AT_0C: CalcBody = {
  loads: ROW6,
  batteryType: "lithium",
  systemVoltage: 115.2,
  temperature: 0,
  lithium: { cellsInSeries: 36 },
};
const AT_25C: CalcBody = { ...AT_0C, temperature: 25 };
const ENTERED_RATING: CalcBody = { ...AT_0C, lithium: { cellsInSeries: 36, continuousC: 1 } };
const COLD_ENTERED: CalcBody = { ...AT_0C, lithium: { cellsInSeries: 36, coldCapacityFraction: 1 } };

interface Reply {
  status: number;
  body: Envelope | null;
}

const probe = createProbe("EBATT-BUGFIX-3049 §8.A LFP current temperature provisional");

async function post(body: CalcBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-BUGFIX-3049 POST calculate/ieee485" },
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

/** Shared assertions: 330 Ah and an explicit expected provisional value. */
function assertResult(result: CalcResult, want: string | null): LegVerdict {
  if (result.requiredCellCapacity !== 330) {
    return `requiredCellCapacity ${String(result.requiredCellCapacity)} (want 330)`;
  }
  const block = result.lithiumSizing;
  if (block === undefined) return "result has no lithiumSizing block";
  if (block.provisional !== want) {
    return `provisional ${JSON.stringify(block.provisional)} (want ${JSON.stringify(want)})`;
  }
  return null;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-BUGFIX-3049 LFP current temperature against ${BASE_URL}`);

  await probe.leg("3049a", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(AT_0C));
    if (typeof result === "string") return result;
    const verdict = assertResult(result, JOINED);
    if (verdict !== null) return verdict;
    const block = result.lithiumSizing!;
    if (block.governedBy !== "current") {
      return `governedBy ${String(block.governedBy)} (want current)`;
    }
    return block.ratedAhOneDecimal === 330
      ? null
      : `ratedAhOneDecimal ${String(block.ratedAhOneDecimal)} (want 330)`;
  });

  await probe.leg("3049b", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(AT_25C));
    if (typeof result === "string") return result;
    return assertResult(result, DEFAULT_CURRENT);
  });

  await probe.leg("3049c", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(ENTERED_RATING));
    if (typeof result === "string") return result;
    return assertResult(result, "no cold derate applied");
  });

  await probe.leg("3049d", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(COLD_ENTERED));
    if (typeof result === "string") return result;
    return assertResult(result, CURRENT_ONLY);
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-BUGFIX-3049 probe crashed: ${errorText(err)}`);
  probe.finish();
});

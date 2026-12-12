/**
 * EBATT-BUGFIX-3021 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview, the public IEEE 485 route sizes
 * lithium through LFP-1 (ADR-077), replacing the deleted G0 guard:
 *
 *   RA-3021a  lithium row 6 (10 A 60 min, then 300 A 1 min, 115.2 V) → 200,
 *             result.requiredCellCapacity === 345 and stringCapacity === 345.
 *   RA-3021b  result.lithiumSizing.governedBy === "current", and no warning
 *             starts with the retired G0 prefix ("Raised to carry the largest
 *             load"). A low-charge warning may still be present; only the
 *             guard prefix is asserted absent.
 *   RA-3021c  the same body as vrla → 200, requiredCellCapacity === 82, the
 *             generic peak-to-average warning is present and the guard sentence
 *             is absent.
 *   RA-3021d  lithium row 3 (30 A 240 min, 48 V) → 200, requiredCellCapacity
 *             === 182 (was 153 under G0), governedBy === "ampere-hours" and no
 *             guard sentence.
 *
 * Each POST is cookie-free, so it mints its own anonymous id and spends 1 of a
 * fresh id's 3 free uses — it cannot starve a sibling probe. `retries` stays 0:
 * the route is metered per identity.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-3021-lithium-current-guard.ts
 * Exit 0 only when all four legs PASS; a throw or zero legs exits 1.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/ieee485`;

/** The retired G0 sentence's prefix; LFP-1 never emits it. */
const GUARD_PREFIX = "Raised to carry the largest load";
const GENERIC_RATIO_PREFIX = "High peak-to-average ratio (20.33)";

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

interface CalcBody {
  loads: CalcLoad[];
  batteryType: "lithium" | "vrla";
  systemVoltage: number;
  temperature: number;
  designMargin: number;
}

interface CalcResult {
  requiredCellCapacity?: number;
  stringCapacity?: number;
  warnings?: string[];
  lithiumSizing?: { methodVersion?: string; governedBy?: string };
}

interface Envelope {
  success?: boolean;
  result?: CalcResult;
  error?: { message?: string };
}

/** Full wire shape so the schema's #769 unit check sees `current` and `power` agree. */
function dcLoad(
  id: number,
  powerKw: number,
  currentA: number,
  startTime: number,
  endTime: number,
): CalcLoad {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: currentA,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `RA-3021 load ${id}`,
  };
}

const HIGH_LOADS: CalcLoad[] = [
  dcLoad(1, 1.152, 10, 0, 60),
  dcLoad(2, 34.56, 300, 60, 61),
];
const LOW_LOADS: CalcLoad[] = [dcLoad(1, 1.44, 30, 0, 240)];

const LITHIUM_HIGH: CalcBody = {
  loads: HIGH_LOADS,
  batteryType: "lithium",
  systemVoltage: 115.2,
  temperature: 25,
  designMargin: 1.15,
};
const VRLA_CONTROL: CalcBody = { ...LITHIUM_HIGH, batteryType: "vrla" };
const LITHIUM_LOW: CalcBody = {
  loads: LOW_LOADS,
  batteryType: "lithium",
  systemVoltage: 48,
  temperature: 25,
  designMargin: 1.15,
};

interface Reply {
  status: number;
  body: Envelope | null;
}

const probe = createProbe("EBATT-BUGFIX-3021 §8.A lithium LFP-1 current check");

async function post(body: CalcBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-BUGFIX-3021 POST calculate/ieee485" },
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

const hasGuardWarning = (warnings: string[]): boolean =>
  warnings.some((w) => w.startsWith(GUARD_PREFIX));

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-BUGFIX-3021 lithium current guard against ${BASE_URL}`);

  await probe.leg("3021a", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(LITHIUM_HIGH));
    if (typeof result === "string") return result;
    if (result.requiredCellCapacity !== 345) {
      return `requiredCellCapacity ${String(result.requiredCellCapacity)} (want 345)`;
    }
    return result.stringCapacity === 345
      ? null
      : `stringCapacity ${String(result.stringCapacity)} (want 345)`;
  });

  await probe.leg("3021b", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(LITHIUM_HIGH));
    if (typeof result === "string") return result;
    const governedBy = result.lithiumSizing?.governedBy;
    if (governedBy !== "current") {
      return `lithiumSizing.governedBy ${String(governedBy)} (want current)`;
    }
    return hasGuardWarning(result.warnings ?? [])
      ? "the retired G0 guard sentence is still emitted"
      : null;
  });

  await probe.leg("3021c", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(VRLA_CONTROL));
    if (typeof result === "string") return result;
    if (result.requiredCellCapacity !== 82) {
      return `requiredCellCapacity ${String(result.requiredCellCapacity)} (want 82)`;
    }
    const warnings = result.warnings ?? [];
    if (!warnings.some((w) => w.startsWith(GENERIC_RATIO_PREFIX))) {
      return "generic peak-to-average warning is missing";
    }
    return hasGuardWarning(warnings) ? "vrla carried the lithium guard warning" : null;
  });

  await probe.leg("3021d", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(LITHIUM_LOW));
    if (typeof result === "string") return result;
    if (result.requiredCellCapacity !== 182) {
      return `requiredCellCapacity ${String(result.requiredCellCapacity)} (want 182)`;
    }
    const governedBy = result.lithiumSizing?.governedBy;
    if (governedBy !== "ampere-hours") {
      return `lithiumSizing.governedBy ${String(governedBy)} (want ampere-hours)`;
    }
    return hasGuardWarning(result.warnings ?? [])
      ? "the retired G0 guard sentence is still emitted"
      : null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-BUGFIX-3021 probe crashed: ${errorText(err)}`);
  probe.finish();
});

/**
 * EBATT-941 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview the public CYC-1 route sizes
 * cycling-duty (RAPS) systems (ADR-078) and:
 *
 *   RA-941a  a lead-acid body with no 100-hour figure → 400 validation_error
 *            whose message is exactly "no 100-hour capacity: cycling duty
 *            cannot be sized", and no result.
 *   RA-941b  an LFP body (500 W / 24 h, 3 d, daily-depth 0.4, 10 °C) → 200,
 *            methodVersion CYC-1, governedBy energy-storage, the energy-storage
 *            clauses 3.4.7.3/3.4.7.6, headline 1,172 Ah, both provisional
 *            stamps and the default no-margin working line.
 *   RA-941c  an LFP body with no cycleLife → cycleLife.status not-checked and
 *            detail "cycle life: not checked".
 *   RA-941d  the fictional lead-acid vector (18,000 Wh, 1,785.714 / 2,083.333
 *            Ah, 6 strings, 2,400 Ah installed/headline, daily-depth, exceeded)
 *            and the default no-margin working line.
 *   RA-941e  cellChemistry "NMC" → 400 naming LFP only; "LFP" → 200.
 *
 * Every request is an un-cookied anonymous POST, so each mints a fresh anon id
 * and the 3-use `raps` quota is never exhausted. No server-only import, no SQL,
 * no git call; the probe-kit adoption guard requires `./lib/probe-kit` and
 * `probe.finish()`.
 *
 * Usage:
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-raps-method.ts
 *   BASE_URL=https://ebatt.ai npx tsx scripts/verify-raps-method.ts
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROUTE = `${BASE_URL}/api/v1/calculate/raps`;
const DESIGN_MARGIN_NOTE =
  "No design margin applied (ADR-078: none by default; enter designMargin to add one).";

interface DailyStep {
  startMinute: number;
  endMinute: number;
  watts: number;
}

interface RapsBody {
  chemistry: "vrla" | "vla" | "lithium";
  systemVoltage: number;
  temperature: number;
  dailyLoad: DailyStep[];
  daysOfAutonomy?: number;
  maxDepthOfDischarge?: number;
  dailyDepthOfDischargeLimit: number;
  temperatureDerate?: number;
  surgeDemand?: { watts: number; seconds: number };
  leadAcidShortTimeRating?: { amps: number; seconds: number };
  ratedAh100h?: number;
  lithium?: { cellChemistry?: string };
  cycleLife?: {
    cycles: number;
    rateC: number;
    temperatureC: number;
    depthOfDischarge: number;
    endOfHealthFraction: number;
  };
  designLifeYears?: number;
}

interface CheckResult {
  clauses?: string[];
  requiredAh?: number;
  detail?: string;
}

interface RapsResult {
  methodVersion?: string;
  standard?: string;
  governedBy?: string;
  dailyEnergyWh?: number;
  headlineAh?: number;
  installedAh?: number;
  parallelStrings?: number | null;
  provisional?: string | null;
  checks?: { energyStorage?: CheckResult; dailyDepth?: CheckResult };
  cycleLife?: { status?: string; detail?: string };
  working?: { designMarginNote?: string };
}

interface Envelope {
  success?: boolean;
  result?: RapsResult;
  error?: { type?: string; message?: string };
}

interface Reply {
  status: number;
  body: Envelope | null;
}

const probe = createProbe("EBATT-941 §8.A CYC-1 cycling method");

async function post(rapsBody: RapsBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(rapsBody),
    },
    { retries: 0, label: "EBATT-941 POST calculate/raps" },
  );
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed };
}

/** A 200 envelope's result, or a FAIL reason naming only status/scalars. */
function resultOf(reply: Reply): RapsResult | string {
  if (reply.status !== 200) return `status ${reply.status}`;
  if (reply.body === null) return "body is not JSON";
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  return reply.body.result ?? "body has no result";
}

function fullDay(watts: number): DailyStep[] {
  return [{ startMinute: 0, endMinute: 1440, watts }];
}

function leadAcid(overrides: Partial<RapsBody> = {}): RapsBody {
  return {
    chemistry: "vrla",
    systemVoltage: 48,
    temperature: 25,
    dailyLoad: fullDay(1000),
    daysOfAutonomy: 3,
    maxDepthOfDischarge: 0.7,
    dailyDepthOfDischargeLimit: 0.2,
    ...overrides,
  };
}

function fictionalLeadAcid(overrides: Partial<RapsBody> = {}): RapsBody {
  return leadAcid({
    dailyLoad: [
      { startMinute: 0, endMinute: 720, watts: 1000 },
      { startMinute: 720, endMinute: 1440, watts: 500 },
    ],
    temperatureDerate: 0.9,
    surgeDemand: { watts: 6000, seconds: 5 },
    leadAcidShortTimeRating: { amps: 200, seconds: 10 },
    cycleLife: {
      cycles: 1500,
      rateC: 0.5,
      temperatureC: 25,
      depthOfDischarge: 0.5,
      endOfHealthFraction: 0.8,
    },
    designLifeYears: 10,
    ...overrides,
  });
}

function lfp(overrides: Partial<RapsBody> = {}): RapsBody {
  return {
    chemistry: "lithium",
    systemVoltage: 48,
    temperature: 10,
    dailyLoad: fullDay(500),
    daysOfAutonomy: 3,
    dailyDepthOfDischargeLimit: 0.4,
    ...overrides,
  };
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-941 CYC-1 cycling method against ${BASE_URL}`);

  await probe.leg("941a", async (): Promise<LegVerdict> => {
    const reply = await post(leadAcid());
    if (reply.status !== 400) return `status ${reply.status} (want 400)`;
    if (reply.body === null) return "body is not JSON";
    if (reply.body.error?.type !== "validation_error") {
      return `error.type ${JSON.stringify(reply.body.error?.type)} (want validation_error)`;
    }
    const message = reply.body.error.message ?? "";
    if (message !== "no 100-hour capacity: cycling duty cannot be sized") {
      return `error.message ${JSON.stringify(message)} (want the exact 100-hour refusal)`;
    }
    if (reply.body.result !== undefined) return "the 400 envelope carried a result";
    return null;
  });

  await probe.leg("941b", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(lfp()));
    if (typeof result === "string") return result;
    if (result.methodVersion !== "CYC-1") {
      return `methodVersion ${JSON.stringify(result.methodVersion)} (want CYC-1)`;
    }
    if (result.governedBy !== "energy-storage") {
      return `governedBy ${JSON.stringify(result.governedBy)} (want energy-storage)`;
    }
    const clauses = result.checks?.energyStorage?.clauses ?? [];
    for (const clause of ["3.4.7.3", "3.4.7.6"]) {
      if (!clauses.includes(clause)) return `energy-storage clauses missing ${clause}`;
    }
    if (result.headlineAh !== 1172) {
      return `headlineAh ${String(result.headlineAh)} (want 1172)`;
    }
    const provisional = result.provisional ?? "";
    for (const stamp of [
      "no cold derate applied",
      "continuous current rating not entered; 1 C assumed",
    ]) {
      if (!provisional.includes(stamp)) return `provisional missing ${JSON.stringify(stamp)}`;
    }
    if (result.working?.designMarginNote !== DESIGN_MARGIN_NOTE) {
      return `working.designMarginNote ${JSON.stringify(result.working?.designMarginNote)} (want the no-margin sentence)`;
    }
    return null;
  });

  await probe.leg("941c", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(lfp()));
    if (typeof result === "string") return result;
    if (result.cycleLife?.status !== "not-checked") {
      return `cycleLife.status ${JSON.stringify(result.cycleLife?.status)} (want not-checked)`;
    }
    if (result.cycleLife.detail !== "cycle life: not checked") {
      return `cycleLife.detail ${JSON.stringify(result.cycleLife.detail)} (want "cycle life: not checked")`;
    }
    return null;
  });

  await probe.leg("941d", async (): Promise<LegVerdict> => {
    const result = resultOf(await post(fictionalLeadAcid({ ratedAh100h: 400 })));
    if (typeof result === "string") return result;
    if (result.dailyEnergyWh !== 18000) {
      return `dailyEnergyWh ${String(result.dailyEnergyWh)} (want 18000)`;
    }
    const energy = (result.checks?.energyStorage?.requiredAh ?? NaN).toFixed(3);
    if (energy !== "1785.714") {
      return `energyStorage.requiredAh ${energy} (want 1785.714)`;
    }
    const daily = (result.checks?.dailyDepth?.requiredAh ?? NaN).toFixed(3);
    if (daily !== "2083.333") {
      return `dailyDepth.requiredAh ${daily} (want 2083.333)`;
    }
    if (result.parallelStrings !== 6) {
      return `parallelStrings ${String(result.parallelStrings)} (want 6)`;
    }
    if (result.installedAh !== 2400 || result.headlineAh !== 2400) {
      return `installedAh/headlineAh ${String(result.installedAh)}/${String(result.headlineAh)} (want 2400/2400)`;
    }
    if (result.governedBy !== "daily-depth") {
      return `governedBy ${JSON.stringify(result.governedBy)} (want daily-depth)`;
    }
    if (result.cycleLife?.status !== "exceeded") {
      return `cycleLife.status ${JSON.stringify(result.cycleLife?.status)} (want exceeded)`;
    }
    if (result.working?.designMarginNote !== DESIGN_MARGIN_NOTE) {
      return `working.designMarginNote ${JSON.stringify(result.working?.designMarginNote)} (want the no-margin sentence)`;
    }
    return null;
  });

  await probe.leg("941e", async (): Promise<LegVerdict> => {
    const refused = await post(lfp({ lithium: { cellChemistry: "NMC" } }));
    if (refused.status !== 400) return `NMC status ${refused.status} (want 400)`;
    if (refused.body?.error?.type !== "validation_error") {
      return `NMC error.type ${JSON.stringify(refused.body?.error?.type)} (want validation_error)`;
    }
    if (!/LFP only/.test(refused.body?.error?.message ?? "")) {
      return `NMC message ${JSON.stringify(refused.body?.error?.message)} does not name LFP only`;
    }
    const accepted = resultOf(await post(lfp({ lithium: { cellChemistry: "LFP" } })));
    if (typeof accepted === "string") return `LFP body: ${accepted}`;
    return null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-941 probe crashed: ${errorText(err)}`);
  probe.finish();
});

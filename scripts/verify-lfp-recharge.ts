/**
 * EBATT-945 §8.A runtime acceptance, browser-free and same-origin.
 *
 * WHAT IT PROVES. On a real Workers preview the public IEEE 485 route returns
 * the engine's lithium recharge block for the #3076 case (48 V, 15 cells,
 * 0.4992 kW over 480 min → 83.2 Ah removed, 3 installed racks, 10.4 A continuous
 * load):
 *
 *   RA-945a  rechargeTimeHours 4 and chargeCurrentLimitA 100 → 200, status
 *            "sized", required recharge 20.8 A, total limit 300 A, charger
 *            31.2 A, the "within the entered charge current limit 300.0 A"
 *            sentence, and no "C/10" anywhere in the serialized body.
 *   RA-945b  rechargeTimeHours 1 and chargeCurrentLimitA 5 → status "refused",
 *            chargerCurrentA null, and a sentence naming 83.2 A and 15.0 A.
 *   RA-945c  only rechargeTimeHours 4 → status "sized", charger 31.2 A, the
 *            "charge current limit not entered" stamp.
 *   RA-945d  only chargeCurrentLimitA 100 → status "not-sized", charger null,
 *            the "Recharge: not sized" sentence.
 *   RA-945e  temperature -5 °C with the window 0/45 °C → chargeTemperature
 *            "blocked", the "below the entered minimum charge temperature 0 °C"
 *            sentence naming -5 °C.
 *   RA-945f  no window at 25 °C → chargeTemperature "not-checked", the "charge
 *            temperature limit not entered" sentence.
 *   RA-945g  a sized recharge with no factor → the second message "Charge
 *            efficiency factor not entered: 1.00 used" (amendment 4).
 *
 * Each POST is cookie-free, so it mints its own anonymous id and spends 1 of a
 * fresh id's free uses. `retries` stays 0: the route is metered per identity.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-recharge.ts
 * Exit 0 only when all seven legs PASS; a throw or zero legs exits 1.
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
  rechargeTimeHours?: number;
  chargeCurrentLimitA?: number;
  chargeTemperatureMinC?: number;
  chargeTemperatureMaxC?: number;
  chargeEfficiencyFactor?: number;
}

interface CalcBody {
  loads: CalcLoad[];
  batteryType: "lithium" | "vrla";
  systemVoltage: number;
  temperature: number;
  designMargin?: number;
  lithium?: LithiumOptions;
}

interface RechargeBlock {
  status?: string;
  requiredRechargeCurrentA?: number | null;
  chargeCurrentLimitTotalA?: number | null;
  chargerCurrentA?: number | null;
  messages?: string[];
  chargeTemperature?: { status?: string; message?: string };
}

interface LithiumResult {
  recharge?: RechargeBlock;
}

interface CalcResult {
  lithiumSizing?: LithiumResult;
}

interface Envelope {
  success?: boolean;
  result?: CalcResult;
  error?: { message?: string };
}

/** The #3076 case: one 0.4992 kW DC load over 0-480 min at 48 V, 15 cells. */
const BASE_LOAD: CalcLoad = {
  id: 1,
  type: "dc",
  power: 0.4992,
  current: 10.4,
  startTime: 0,
  endTime: 480,
  duration: 480,
  powerFactor: 1,
  inverterEfficiency: 1,
  description: "RA-945",
};

const BODY: CalcBody = {
  loads: [BASE_LOAD],
  batteryType: "lithium",
  systemVoltage: 48,
  temperature: 25,
  designMargin: 1.1,
};

interface Reply {
  status: number;
  body: Envelope | null;
  text: string;
}

const probe = createProbe("EBATT-945 §8.A lithium recharge");

async function post(body: CalcBody): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-945 POST calculate/ieee485" },
  );
  let parsed: Envelope | null = null;
  try {
    parsed = JSON.parse(res.text) as Envelope;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, text: res.text };
}

/** The 200 envelope's result, or a FAIL reason naming only status/scalars. */
function resultOf(reply: Reply): CalcResult | string {
  if (reply.status !== 200) return `status ${reply.status}`;
  if (reply.body === null) return "body is not JSON";
  if (reply.body.success !== true) return `success ${String(reply.body.success)}`;
  return reply.body.result ?? "body has no result";
}

function hasMessage(messages: readonly string[] | undefined, needle: string): boolean {
  return messages?.some((message) => message.includes(needle)) ?? false;
}

function within(actual: number | null | undefined, want: number, tolerance: number): boolean {
  return typeof actual === "number" && Math.abs(actual - want) <= tolerance;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-945 lithium recharge against ${BASE_URL}`);

  await probe.leg("945a", async (): Promise<LegVerdict> => {
    const reply = await post({
      ...BODY,
      lithium: { cellsInSeries: 15, rechargeTimeHours: 4, chargeCurrentLimitA: 100 },
    });
    const result = resultOf(reply);
    if (typeof result === "string") return result;
    const recharge = result.lithiumSizing?.recharge;
    if (recharge === undefined) return "result has no lithiumSizing.recharge block";
    if (recharge.status !== "sized") return `status ${String(recharge.status)} (want sized)`;
    if (!within(recharge.requiredRechargeCurrentA, 20.8, 0.01)) {
      return `requiredRechargeCurrentA ${String(recharge.requiredRechargeCurrentA)} (want 20.8)`;
    }
    if (recharge.chargeCurrentLimitTotalA !== 300) {
      return `chargeCurrentLimitTotalA ${String(recharge.chargeCurrentLimitTotalA)} (want 300)`;
    }
    if (!within(recharge.chargerCurrentA, 31.2, 0.01)) {
      return `chargerCurrentA ${String(recharge.chargerCurrentA)} (want 31.2)`;
    }
    if (!hasMessage(recharge.messages, "within the entered charge current limit 300.0 A")) {
      return `messages ${JSON.stringify(recharge.messages)} (want the 300.0 A limit sentence)`;
    }
    return reply.text.includes("C/10") ? "response body contains C/10" : null;
  });

  await probe.leg("945b", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await post({
        ...BODY,
        lithium: { cellsInSeries: 15, rechargeTimeHours: 1, chargeCurrentLimitA: 5 },
      }),
    );
    if (typeof result === "string") return result;
    const recharge = result.lithiumSizing?.recharge;
    if (recharge === undefined) return "result has no lithiumSizing.recharge block";
    if (recharge.status !== "refused") return `status ${String(recharge.status)} (want refused)`;
    if (recharge.chargerCurrentA !== null) {
      return `chargerCurrentA ${String(recharge.chargerCurrentA)} (want null)`;
    }
    if (!hasMessage(recharge.messages, "cannot be met")) {
      return `messages ${JSON.stringify(recharge.messages)} (want cannot be met)`;
    }
    return hasMessage(recharge.messages, "15.0 A")
      ? null
      : `messages ${JSON.stringify(recharge.messages)} (want 15.0 A)`;
  });

  await probe.leg("945c", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await post({ ...BODY, lithium: { cellsInSeries: 15, rechargeTimeHours: 4 } }),
    );
    if (typeof result === "string") return result;
    const recharge = result.lithiumSizing?.recharge;
    if (recharge === undefined) return "result has no lithiumSizing.recharge block";
    if (recharge.status !== "sized") return `status ${String(recharge.status)} (want sized)`;
    if (!within(recharge.chargerCurrentA, 31.2, 0.01)) {
      return `chargerCurrentA ${String(recharge.chargerCurrentA)} (want 31.2)`;
    }
    return hasMessage(recharge.messages, "charge current limit not entered")
      ? null
      : `messages ${JSON.stringify(recharge.messages)} (want the not-entered stamp)`;
  });

  await probe.leg("945d", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await post({ ...BODY, lithium: { cellsInSeries: 15, chargeCurrentLimitA: 100 } }),
    );
    if (typeof result === "string") return result;
    const recharge = result.lithiumSizing?.recharge;
    if (recharge === undefined) return "result has no lithiumSizing.recharge block";
    if (recharge.status !== "not-sized") {
      return `status ${String(recharge.status)} (want not-sized)`;
    }
    if (recharge.chargerCurrentA !== null) {
      return `chargerCurrentA ${String(recharge.chargerCurrentA)} (want null)`;
    }
    return hasMessage(recharge.messages, "Recharge: not sized")
      ? null
      : `messages ${JSON.stringify(recharge.messages)} (want the not-sized sentence)`;
  });

  await probe.leg("945e", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await post({
        ...BODY,
        temperature: -5,
        lithium: { cellsInSeries: 15, chargeTemperatureMinC: 0, chargeTemperatureMaxC: 45 },
      }),
    );
    if (typeof result === "string") return result;
    const chargeTemperature = result.lithiumSizing?.recharge?.chargeTemperature;
    if (chargeTemperature === undefined) {
      return "result has no lithiumSizing.recharge.chargeTemperature block";
    }
    if (chargeTemperature.status !== "blocked") {
      return `chargeTemperature.status ${String(chargeTemperature.status)} (want blocked)`;
    }
    if (!chargeTemperature.message?.includes("Charging is blocked at the design temperature -5 °C")) {
      return `chargeTemperature.message ${String(chargeTemperature.message)} (want -5 °C blocked)`;
    }
    return chargeTemperature.message.includes("below the entered minimum charge temperature 0 °C")
      ? null
      : `chargeTemperature.message ${String(chargeTemperature.message)} (want 0 °C minimum)`;
  });

  await probe.leg("945f", async (): Promise<LegVerdict> => {
    const result = resultOf(await post({ ...BODY, lithium: { cellsInSeries: 15 } }));
    if (typeof result === "string") return result;
    const chargeTemperature = result.lithiumSizing?.recharge?.chargeTemperature;
    if (chargeTemperature === undefined) {
      return "result has no lithiumSizing.recharge.chargeTemperature block";
    }
    if (chargeTemperature.status !== "not-checked") {
      return `chargeTemperature.status ${String(chargeTemperature.status)} (want not-checked)`;
    }
    return chargeTemperature.message?.includes("charge temperature limit not entered")
      ? null
      : `chargeTemperature.message ${String(chargeTemperature.message)} (want the not-entered sentence)`;
  });

  await probe.leg("945g", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await post({
        ...BODY,
        lithium: { cellsInSeries: 15, rechargeTimeHours: 4, chargeCurrentLimitA: 100 },
      }),
    );
    if (typeof result === "string") return result;
    const recharge = result.lithiumSizing?.recharge;
    if (recharge === undefined) return "result has no lithiumSizing.recharge block";
    if (recharge.status !== "sized") return `status ${String(recharge.status)} (want sized)`;
    return hasMessage(recharge.messages, "Charge efficiency factor not entered: 1.00 used")
      ? null
      : `messages ${JSON.stringify(recharge.messages)} (want the 1.00 not-entered factor sentence)`;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`EBATT-945 probe crashed: ${errorText(err)}`);
  probe.finish();
});

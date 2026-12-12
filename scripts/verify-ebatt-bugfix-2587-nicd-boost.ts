/**
 * EBATT-BUGFIX-2587 §8.A runtime acceptance, browser-free: NiCad/Boost venting is
 * sized from 50 mA/Ah (EN 50272-2:2001 Table 1: I_boost 10 × f_g 1 × f_s 5), not the
 * pre-fix 20, and the served compliance notes cite Table 1.
 *
 *   RA-2587a  POST /api/v1/calculate/h2-venting {NiCad,Boost,92,200} → 2xx, success true,
 *             result.gasEvolutionCurrent === 50.
 *   RA-2587b  Same response → result.ventilationFlow ≈ 46.0 (±0.01).
 *   RA-2587c  Same response → result.apertureAreaStandard ≈ 1288 (±0.1).
 *   RA-2587d  Same response → result.hydrogenProduction ≈ 0.3864 (±0.0001) and differs
 *             from ventilationFlow (no double-dilution).
 *   RA-2587e  Regression VLA/Boost {VLA,Boost,104,1360} → Q 141.44 ±0.01, A 3960.32 ±0.1.
 *   RA-2587f  Regression VRLA/Boost {VRLA,Boost,240,500} → Q 48.0 ±0.01, A 1344 ±0.1.
 *   RA-2587g  NiCad/Boost complianceNotes contains "EN 50272-2 Table 1" and no entry
 *             contains "Table 2".
 *
 * The route allows anonymous access (EBATT-478); this probe sends no cookie, so each
 * request mints its own anon identity and the three-per-identity quota is never reached.
 * Read-only: writes nothing, seeds nothing, needs no shared session.
 *
 * All expected values are hand-worked literals (no src/ import), so the probe cannot
 * agree with the code by construction:
 *   Q   = 0.05 * n * Igas * C10 / 1000
 *   A   = 28 * Q (floor 100)
 *   Qh2 = 0.42e-3 * n * Igas * C10 / 1000
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-bugfix-2587-nicd-boost.ts
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROUTE = `${BASE_URL}/api/v1/calculate/h2-venting`;

const NICAD_BOOST = {
  batteryType: "NiCad",
  chargingMethod: "Boost",
  numCells: 92,
  capacityC10: 200,
} as const;

interface Reply {
  status: number;
  text: string;
}

interface H2Result {
  gasEvolutionCurrent?: number;
  ventilationFlow?: number;
  apertureAreaStandard?: number;
  hydrogenProduction?: number;
  complianceNotes?: string[];
}

/** One anonymous POST of the calculation body; no retries (the request spends quota). */
async function postH2(body: unknown): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-BUGFIX-2587 POST calculate/h2-venting" },
  );
  return { status: res.status, text: res.text };
}

/** The envelope's `result`, or the reason it cannot be read (never a body dump). */
function resultOf(r: Reply): H2Result | string {
  if (r.status < 200 || r.status >= 300) return `status ${r.status}`;
  let env: { success?: boolean; result?: H2Result };
  try {
    env = JSON.parse(r.text) as typeof env;
  } catch {
    return "body is not JSON";
  }
  if (env.success !== true) return "success is not true";
  return env.result ?? "body has no result";
}

/** `near(target, value, tolerance)` → verdict (null passes). */
function near(label: string, value: unknown, target: number, tolerance: number): LegVerdict {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return `${label} ${String(value)} (want ${target} ±${tolerance})`;
  }
  return Math.abs(value - target) > tolerance
    ? `${label} ${value} (want ${target} ±${tolerance})`
    : null;
}

const probe = createProbe("EBATT-BUGFIX-2587 §8.A NiCad boost gas evolution current");

async function main(): Promise<void> {
  // a-d describe one response: the repro request is sent once and reused.
  let niCadReply: H2Result | string | undefined;
  const niCad = async (): Promise<H2Result | string> => {
    if (niCadReply === undefined) niCadReply = resultOf(await postH2(NICAD_BOOST));
    return niCadReply;
  };

  await probe.leg("2587a", async (): Promise<LegVerdict> => {
    const result = await niCad();
    if (typeof result === "string") return result;
    return result.gasEvolutionCurrent === 50
      ? null
      : `gasEvolutionCurrent ${String(result.gasEvolutionCurrent)} (want 50)`;
  });

  await probe.leg("2587b", async (): Promise<LegVerdict> => {
    const result = await niCad();
    if (typeof result === "string") return result;
    return near("ventilationFlow", result.ventilationFlow, 46.0, 0.01);
  });

  await probe.leg("2587c", async (): Promise<LegVerdict> => {
    const result = await niCad();
    if (typeof result === "string") return result;
    return near("apertureAreaStandard", result.apertureAreaStandard, 1288, 0.1);
  });

  await probe.leg("2587d", async (): Promise<LegVerdict> => {
    const result = await niCad();
    if (typeof result === "string") return result;
    const verdict = near("hydrogenProduction", result.hydrogenProduction, 0.3864, 0.0001);
    if (verdict) return verdict;
    return result.hydrogenProduction === result.ventilationFlow
      ? "hydrogenProduction equals ventilationFlow (double-dilution)"
      : null;
  });

  await probe.leg("2587e", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await postH2({ batteryType: "VLA", chargingMethod: "Boost", numCells: 104, capacityC10: 1360 }),
    );
    if (typeof result === "string") return result;
    return (
      near("ventilationFlow", result.ventilationFlow, 141.44, 0.01) ??
      near("apertureAreaStandard", result.apertureAreaStandard, 3960.32, 0.1)
    );
  });

  await probe.leg("2587f", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await postH2({ batteryType: "VRLA", chargingMethod: "Boost", numCells: 240, capacityC10: 500 }),
    );
    if (typeof result === "string") return result;
    return (
      near("ventilationFlow", result.ventilationFlow, 48.0, 0.01) ??
      near("apertureAreaStandard", result.apertureAreaStandard, 1344, 0.1)
    );
  });

  await probe.leg("2587g", async (): Promise<LegVerdict> => {
    const result = await niCad();
    if (typeof result === "string") return result;
    const notes = result.complianceNotes ?? [];
    if (!notes.some((n) => n.includes("EN 50272-2 Table 1"))) {
      return `no compliance note cites "EN 50272-2 Table 1" (${notes.length} notes)`;
    }
    return notes.some((n) => n.includes("Table 2"))
      ? "a compliance note still cites Table 2"
      : null;
  });

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("2587-main", err instanceof Error ? err.message : String(err));
  probe.finish();
});

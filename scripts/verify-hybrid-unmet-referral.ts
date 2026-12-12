/**
 * EBATT-694 §8.A Runtime Acceptance — the hybrid engine's unmet energy is
 * referred to AC exactly once, proven on a REAL Workers preview.
 *
 * WHAT THESE LEGS PROVE. RA-694a: a PV-battery run pinned at the SoC floor
 * (effPv 0 keeps P_pv at 0, soc0 0.1 < socMin 0.3 keeps every hour on the floor
 * branch) returns unsuppliedPercent 100 within 1e-6, energyUnsupplied <=
 * totalEnergyDemand and lossOfLoadHours 8760 with AC-coupled PV. RA-694b: the
 * same body DC-coupled. Before #1939 the same bodies return 105.263 % and
 * 110.803 %. RA-694c (local, no HTTP): the floor predicate rejects synthetic
 * summaries at 100/0.95 and 100/0.95² and accepts 100, so a/b cannot pass
 * vacuously.
 *
 * The probe never imports engine code: it compares the preview's own JSON
 * against the arithmetic predicate.
 *
 * WRITES. Seeds the 'anonymous' users row (INSERT OR IGNORE), then 2
 * `hybrid_simulations` rows + 2 R2 objects in the ephemeral local D1/R2. Makes 2
 * anonymous POSTs against the in-memory 10/hour bucket. NEVER run against
 * production.
 *
 * Every leg prints `PASS  RA-694<x>` / `FAIL  RA-694<x>` with exactly two
 * spaces, because `scripts/ra-floor-guard.sh` counts them with
 * `grep -cE 'PASS  RA-'`.
 *
 * Usage:
 *   BASE_URL=http://localhost:8788 npm run verify -- hybrid-unmet-referral
 */
import { probeFetch } from './lib/probe-fetch';
import { runSqlite } from './lib/local-d1-sqlite';

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:8788';
const PCT_TOL = 1e-6;
const POST_TIMEOUT_MS = 60_000;
const HOURS_PER_YEAR = 8760;

// §8.A floor body: load 5 kW summer / 4 kW winter, PV effPv 0 (P_pv = 0 every
// hour), battery pinned at soc0 0.1 < socMin 0.3 so every hour takes the SoC-floor
// branch. The battery currents are the G5 KiBaM-converged curve.
const FLOOR_BODY = {
  topology: 3,
  controlMode: 1,
  latitude: -26.2,
  seed: 6940,
  load: {
    summerLoad: Array<number>(24).fill(5),
    winterLoad: Array<number>(24).fill(4),
    summerSigma: 0,
    winterSigma: 0,
    hemisphere: 'south',
  },
  pv: {
    pStc: 5000,
    pInv: 5000,
    kE: 0.9,
    kM: 0.95,
    gamma: -0.004,
    effPv: 0,
    pvCoupling: 'AC',
    tilt: 25,
    azimuth: 0,
    albedo: 0.2,
    monthlyKtm: Array<number>(12).fill(0.5),
    ambientTemp: Array<number>(12).fill(20),
  },
  battery: {
    nBatt: 4,
    vDc: 48,
    currents: [20.573844, 12.351031, 6.966682],
    times: [5, 10, 20],
    socMin: 0.3,
    socCyc: 0.8,
    soc0: 0.1,
    effConv: 0.95,
    pSet: 0,
    tSet: [0, 0],
  },
};
const DC_BODY = { ...FLOOR_BODY, pv: { ...FLOOR_BODY.pv, pvCoupling: 'DC' } };

interface ProbeResult {
  status: number;
  text: string;
  json: Record<string, unknown> | undefined;
}

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** First 300 chars of a body — enough to see an error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Same as scripts/verify-mt-bf3-hybrid-ownership.ts: the anonymous POST's FK target. */
function seedAnonymousUser(): void {
  try {
    runSqlite(`
INSERT OR IGNORE INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('anonymous', 'anonymous@ebatt.ai', 1, 'ebatt.ai', 'business',
   'Anonymous', NULL, 'active', 'ebatt', 'user');`);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`FAIL  RA-694-seed — could not seed the 'anonymous' users row: ${message}`);
    process.exit(1);
  }
}

async function post(body: unknown, label: string): Promise<ProbeResult> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/hybrid/simulations`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    { label, retries: 0, timeoutMs: POST_TIMEOUT_MS },
  );
  let json: Record<string, unknown> | undefined;
  try {
    json = asRecord(JSON.parse(res.text));
  } catch {
    // Not JSON — a Worker crash page. `json` stays undefined and the leg fails with the body slice.
  }
  return { status: res.status, text: res.text, json };
}

/**
 * Empty string when the summary satisfies the floor predicate, else the reason.
 * AC-referred once means unsuppliedPercent is exactly 100: 105.263 (= 1/0.95)
 * and 110.803 (= 1/0.95²) are rejected.
 */
function floorProblem(s: Record<string, unknown>): string {
  const pct = s.unsuppliedPercent;
  const uns = s.energyUnsupplied;
  const demand = s.totalEnergyDemand;
  if (typeof pct !== 'number' || Math.abs(pct - 100) > PCT_TOL) {
    return `unsuppliedPercent=${String(pct)} (need 100 ± ${PCT_TOL})`;
  }
  if (typeof demand !== 'number' || typeof uns !== 'number' || uns > demand * (1 + 1e-9)) {
    return `energyUnsupplied=${String(uns)} totalEnergyDemand=${String(demand)}`;
  }
  if (s.lossOfLoadHours !== HOURS_PER_YEAR) {
    return `lossOfLoadHours=${String(s.lossOfLoadHours)} (need ${HOURS_PER_YEAR})`;
  }
  return '';
}

function floorLeg(name: string, res: ProbeResult): void {
  const result = asRecord(res.json?.result);
  const summary = asRecord(result?.summary);
  if (res.status !== 200 || result?.status !== 'completed' || !summary) {
    check(name, false, `status=${res.status} body=${slice(res.text)}`);
    return;
  }
  const problem = floorProblem(summary);
  check(
    name,
    problem === '',
    `${problem} unsuppliedPercent=${String(summary.unsuppliedPercent)}`
      + ` energyUnsupplied=${String(summary.energyUnsupplied)}`
      + ` totalEnergyDemand=${String(summary.totalEnergyDemand)}`
      + ` lossOfLoadHours=${String(summary.lossOfLoadHours)}`,
  );
}

async function main(): Promise<void> {
  seedAnonymousUser();

  floorLeg('RA-694a', await post(FLOOR_BODY, 'RA-694a floor AC'));
  floorLeg('RA-694b', await post(DC_BODY, 'RA-694b floor DC'));

  // RA-694c: the body's exact demand — 4344 summer hours × 5 kW + 4416 winter hours × 4 kW.
  const demand = 39_384;
  const fake = (pct: number) => ({
    unsuppliedPercent: pct,
    energyUnsupplied: (demand * pct) / 100,
    totalEnergyDemand: demand,
    lossOfLoadHours: HOURS_PER_YEAR,
  });
  const rejectsAc = floorProblem(fake(100 / 0.95)) !== '';
  const rejectsDc = floorProblem(fake(100 / (0.95 * 0.95))) !== '';
  const acceptsFixed = floorProblem(fake(100)) === '';
  check(
    'RA-694c',
    rejectsAc && rejectsDc && acceptsFixed,
    `rejects 100/0.95=${rejectsAc} rejects 100/0.95²=${rejectsDc} accepts 100=${acceptsFixed}`,
  );

  if (failures.length > 0) {
    console.error(`\n${failures.length} leg(s) failed: ${failures.join(', ')}`);
    process.exit(1);
  }
  console.log('\nAll EBATT-694 §8.A legs passed.');
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-694-run — ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

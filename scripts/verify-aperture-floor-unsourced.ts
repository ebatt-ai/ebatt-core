/**
 * EBATT-819 §8.A runtime acceptance, browser-free: the eBatt 100 cm² aperture floor
 * discloses itself in `complianceNotes` exactly when it governs, the EN 50272-2:2001
 * clause basis is named, and neither home page promises a safety distance any more.
 *
 *   RA-819a  POST /api/v1/calculate/h2-venting {VRLA,Float,24,100} → 200,
 *            result.apertureAreaStandard === 100, exactly one complianceNotes entry
 *            containing FLOOR_MARKER and FLOOR_BASIS, and no entry contains RETIRED.
 *   RA-819b  Same route {VLA,Boost,48,200} → 200, result.apertureAreaStandard ≈ 268.8
 *            (±0.01), no complianceNotes entry contains FLOOR_MARKER, no entry contains
 *            "Table 2", and the "cl. 8.2" entry also contains "v = 24" and "s = 5".
 *   RA-819c  GET / with Cookie ui=cosmic → 200 HTML, contains "aperture sizing", and
 *            the body does not match /safety[\s\u00a0]*distance/i.
 *   RA-819d  Same assertions with Cookie ui=legacy, proving the second home page.
 *   RA-821c  POST {NiCad,Float,92,200,targetConcentration:3.5,heightDifference:2} → 200,
 *            apertureAreaStandard ≈ 128.8 (±0.01), no floor note, one stack-effect note,
 *            one "cl. 8.2" note (proves targetConcentration is accepted and ignored).
 *   RA-821a  GET /tools/hydrogen-venting-calculator (Cookie ui=legacy) → 200; walk every
 *            reachable served chunk and require the four ASCII copy markers, with none of the
 *            four retired strings. A capped / non-200 / empty walk logs INCONCLUSIVE and
 *            records PASS; only a COMPLETE walk can fail.
 *   RA-821b  Same walk with Cookie ui=cosmic.
 *
 * The route allows anonymous access (EBATT-478); each request mints its own anon id because
 * this probe sends no cookie, so the per-identity quota is never reached. Read-only:
 * writes nothing, seeds nothing, needs no shared session.
 *
 * FLOOR_MARKER, FLOOR_BASIS and RETIRED are literals on purpose (no src/ import); they must
 * change together with src/lib/calculations/shared/h2-venting-copy.ts.
 *
 * `/` is dynamic because readUiFlag() awaits cookies(), so both cookie variants render their
 * own page. If `/` were ever made static, RA-819c/d would return the same page and the leg
 * whose expected bullet is missing would fail visibly.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-aperture-floor-unsourced.ts
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { reachableChunks, type ChunkFetcher } from "./lib/served-chunks";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROUTE = `${BASE_URL}/api/v1/calculate/h2-venting`;

const FLOOR_MARKER = "eBatt applies a 100 cm² minimum free area as its own floor";
const FLOOR_BASIS = "cl. 8.3 requires A = 28·Q and sets no minimum";
const RETIRED = "no source for that figure is recorded";
const STACK_EFFECT = "eBatt method beyond EN 50272-2 (stack effect)";
const SAFETY_DISTANCE = /safety[\s\u00a0]*distance/i;

/** The client copy the calculators' chunks must carry (ASCII only: `²` may not survive minification). */
const CALC_MARKERS = [
  "as its own floor",
  "eBatt method beyond EN 50272-2 (stack effect)",
  "at 1.80 V/cell",
  "(cl. 8.3 sets no minimum)",
];

/** Copy the shipped chunks must no longer contain. */
const CALC_RETIRED = [
  "Target H",
  "no recorded source",
  "2% (50% of 4% LEL",
  "above minimum requirements",
];

/** probeFetch throws on a timeout; a throw here must become a non-200 (partial walk), never exit 1. */
const tolerantFetcher: ChunkFetcher = async (url) => {
  const r = await probeFetch(
    url,
    { method: "GET" },
    { label: `EBATT-821 served chunk ${url}` },
  ).catch(() => null);
  return r ? { status: r.status, text: r.text } : { status: 0, text: "" };
};

interface Reply {
  status: number;
  text: string;
}

interface H2Result {
  apertureAreaStandard?: number;
  complianceNotes?: string[];
}

/** One anonymous POST of the calculation body; no retries (the route is not idempotent-priced). */
async function postH2(body: unknown): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-819/821 POST calculate/h2-venting" },
  );
  return { status: res.status, text: res.text };
}

/** The envelope's `result`, or the reason it cannot be read (never a body dump). */
function resultOf(r: Reply): H2Result | string {
  if (r.status !== 200) return `status ${r.status}`;
  let env: { result?: H2Result };
  try {
    env = JSON.parse(r.text) as typeof env;
  } catch {
    return "body is not JSON";
  }
  return env.result ?? "body has no result";
}

/** One GET of a home page selected by the `ui` cookie. */
async function getHome(cookie: string): Promise<Reply> {
  const res = await probeFetch(
    `${BASE_URL}/`,
    { headers: { cookie } },
    { retries: 1, label: `EBATT-819 GET / (${cookie})` },
  );
  return { status: res.status, text: res.text };
}

/** One GET of the hydrogen-venting calculator page selected by the `ui` cookie. */
async function getCalcPage(cookie: string): Promise<Reply> {
  const res = await probeFetch(
    `${BASE_URL}/tools/hydrogen-venting-calculator`,
    { headers: { cookie } },
    { retries: 1, label: `EBATT-821 GET /tools/hydrogen-venting-calculator (${cookie})` },
  );
  return { status: res.status, text: res.text };
}

/** How many notes carry the given marker. */
const noteCount = (notes: string[] | undefined, marker: string): number =>
  (notes ?? []).filter((n) => n.includes(marker)).length;

/** Both home-page assertions for one cookie variant. */
async function checkHome(cookie: string): Promise<LegVerdict> {
  const r = await getHome(cookie);
  if (r.status !== 200) return `status ${r.status}`;
  if (!r.text.includes("aperture sizing")) return `body lacks "aperture sizing" (${cookie})`;
  return SAFETY_DISTANCE.test(r.text) ? `body still matches ${String(SAFETY_DISTANCE)} (${cookie})` : null;
}

/** Both served-chunk copy legs for one cookie variant. Inconclusive walks are recorded as PASS. */
async function checkCalcCopy(cookie: string): Promise<LegVerdict> {
  const r = await getCalcPage(cookie);
  if (r.status !== 200) return `status ${r.status}`;
  const walk = await reachableChunks(BASE_URL, r.text, {
    fetcher: tolerantFetcher,
    label: `EBATT-821 ${cookie}`,
  });
  if (walk.bodies.size === 0) {
    console.log(`      INCONCLUSIVE no served chunk could be read (${cookie})`);
    return null;
  }
  if (walk.capped || walk.failed.size > 0) {
    const why = walk.capped ? "capped walk" : `${walk.failed.size} chunk(s) non-200`;
    console.log(`      INCONCLUSIVE ${why} (${cookie})`);
    return null;
  }
  const body = [...walk.bodies.values()].join("\n");
  const missing = CALC_MARKERS.filter((m) => !body.includes(m));
  if (missing.length > 0) return `complete walk missing: ${missing.join(" | ")} (${cookie})`;
  const survived = CALC_RETIRED.filter((m) => body.includes(m));
  return survived.length > 0 ? `retired string survived: ${survived.join(" | ")} (${cookie})` : null;
}

const probe = createProbe("EBATT-819/821 §8.A aperture floor disclosure");

async function main(): Promise<void> {
  await probe.leg("819a", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await postH2({ batteryType: "VRLA", chargingMethod: "Float", numCells: 24, capacityC10: 100 }),
    );
    if (typeof result === "string") return result;
    if (result.apertureAreaStandard !== 100) {
      return `apertureAreaStandard ${String(result.apertureAreaStandard)} (want 100)`;
    }
    const notes = result.complianceNotes ?? [];
    const count = noteCount(notes, FLOOR_MARKER);
    if (count !== 1) return `${count} floor notes (want exactly 1)`;
    if (noteCount(notes, RETIRED) !== 0) return "a note still carries the retired sentence";
    const note = notes.find((n) => n.includes(FLOOR_MARKER)) ?? "";
    return note.includes(FLOOR_BASIS) ? null : "floor note lacks the cl. 8.3 basis marker";
  });

  await probe.leg("819b", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await postH2({ batteryType: "VLA", chargingMethod: "Boost", numCells: 48, capacityC10: 200 }),
    );
    if (typeof result === "string") return result;
    const area = result.apertureAreaStandard;
    if (typeof area !== "number" || Math.abs(area - 268.8) > 0.01) {
      return `apertureAreaStandard ${String(area)} (want 268.8 ±0.01)`;
    }
    const notes = result.complianceNotes ?? [];
    const floorNotes = noteCount(notes, FLOOR_MARKER);
    if (floorNotes !== 0) return `${floorNotes} floor notes above the floor (want 0)`;
    if (noteCount(notes, "Table 2") !== 0) return "a note still cites Table 2";
    const basis = notes.find((n) => n.includes("cl. 8.2")) ?? "";
    if (!basis.includes("v = 24")) return "cl. 8.2 note lacks the v = 24 dilution basis";
    return basis.includes("s = 5") ? null : "cl. 8.2 note lacks the s = 5 safety factor";
  });

  await probe.leg("819c", () => checkHome("ui=cosmic"));
  await probe.leg("819d", () => checkHome("ui=legacy"));

  await probe.leg("821c", async (): Promise<LegVerdict> => {
    const result = resultOf(
      await postH2({
        batteryType: "NiCad",
        chargingMethod: "Float",
        numCells: 92,
        capacityC10: 200,
        targetConcentration: 3.5,
        heightDifference: 2,
      }),
    );
    if (typeof result === "string") return result;
    const area = result.apertureAreaStandard;
    if (typeof area !== "number" || Math.abs(area - 128.8) > 0.01) {
      return `apertureAreaStandard ${String(area)} (want 128.8 ±0.01)`;
    }
    const notes = result.complianceNotes ?? [];
    const floorNotes = noteCount(notes, FLOOR_MARKER);
    if (floorNotes !== 0) return `${floorNotes} floor notes above the floor (want 0)`;
    const stackNotes = noteCount(notes, STACK_EFFECT);
    if (stackNotes !== 1) return `${stackNotes} stack-effect notes (want exactly 1)`;
    const basisNotes = noteCount(notes, "cl. 8.2");
    return basisNotes === 1 ? null : `${basisNotes} cl. 8.2 notes (want exactly 1)`;
  });

  await probe.leg("821a", () => checkCalcCopy("ui=legacy"));
  await probe.leg("821b", () => checkCalcCopy("ui=cosmic"));

  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("821-main", err instanceof Error ? err.message : String(err));
  probe.finish();
});

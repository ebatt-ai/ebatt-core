/**
 * EBATT-729 §8.A Runtime Acceptance — matching on a common rating basis (OD-39, DV-3).
 * Browser-free, against a Workers preview whose local D1 is migrated through 0105:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql
 *   BASE_URL=http://localhost:8788 npm run verify -- rating-basis-matching
 *
 * Legs RA-729a–f. The five projects state a need at 60 V (no seeded row is at 60 V):
 *   PA IEEE 485 600 Ah, basis 8 h / 1.80 V / 25 °C, end voltage NOT applied to capacity
 *   PB the same with endVoltageAppliedToCapacity true
 *   PC the same with end cell voltage 1.85 (a different basis)
 *   PD IEEE 485 600 Ah with no capacityRatingBasis (saved before EBATT-724)
 *   PE DCSC 600 Ah / 50 A at 60 V, both picks null
 * Fixtures X 729001 (8 h, 1.80 V, 25 °C), Y 729002 (no basis), Z 729003 (10 h, 1.80 V, 20 °C):
 * 640 Ah, 55 A, published by org_kereru, unreviewed, current vintage, no market limit.
 *
 * Baselines are read before the fixtures are inserted (A5), so every total is baseline + delta:
 * PA/PB +1 match and +2 noCommonBasis; PC/PD/PE +0 and +3. A baseline too high to fit the
 * maxMatches cap (5) fails every leg rather than passing on another row's fixture.
 *
 * The fixture, seed and cleanup live in scripts/lib/ebatt-729-rating-basis-matching.ts. The probe
 * seeds its own user, org, membership, session, five projects and three rows, and deletes them
 * plus the quote request (recorded id) in `finally`. It never submits the quote:
 * submitQuoteRequest writes rfq_invitations, whose foreign key would block cleanup.
 * `--seed-only` seeds, reads the rows back, cleans up and records no leg.
 */
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { createProbe, errorText } from "./lib/probe-kit";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import type { DcSystemNumericOutputs } from "../src/lib/calculations/shared/dc-system-types";
import type { DcRecommendOptionPayload } from "../src/lib/dc-systems/types";
import {
  dcscPickSourceFields,
  dcscSizingPremises,
  serializeDcscSourceData,
} from "../src/lib/quotes/dcsc-source-data";
import { formatRatingBasis, RATING_BASIS_NOT_STATED } from "../src/lib/dc-systems/basis-match";
import {
  BASIS,
  MAX_MATCHES,
  P,
  FIXTURE_AH,
  FIXTURE_AMPS,
  PROJECT_IDS,
  RECOMMEND_BODY,
  SYSTEM_IDS,
  USER,
  VOLTAGE,
  X,
  Y,
  Z,
  cleanup,
  readBack,
  seedPeople,
  seedRows,
} from "./lib/ebatt-729-rating-basis-matching";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const MATCHES_PATH = "/api/v1/standard-systems/matches";
const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const QUOTES_PATH = "/api/v1/quotes";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const HTTP_OK = 200;
const HTTP_CREATED = 201;

const probe = createProbe("EBATT-729");
let seeded = false;
let quoteId: string | null = null;

interface Resp { status: number; text: string; json: Record<string, unknown> | null }
type Json = Record<string, unknown>;

async function request(
  path: string,
  init: { method?: string; body?: unknown; cookie?: string | null } = {},
): Promise<Resp> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-729-probe",
    "x-forwarded-for": "127.0.0.1",
  };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const cookie = init.cookie === undefined ? USER.session : init.cookie;
  if (cookie !== null) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${cookie}`;
  const method = init.method ?? "GET";
  const response = await probeFetch(
    `${BASE_URL}${path}`,
    { method, body: init.body === undefined ? undefined : JSON.stringify(init.body), headers },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-729 ${method} ${path}` },
  );
  let json: Json | null = null;
  try { json = JSON.parse(response.text) as Json; } catch { json = null; }
  return { status: response.status, text: response.text, json };
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
};
const asObject = (value: unknown): Json | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
const resultOf = (res: Resp): Json => asObject(res.json?.result) ?? {};
const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const idOf = (entry: Json | null): number | null => num(asObject(entry?.system)?.id);

/** The stored basis compared by its three numbers, never by key order. */
function sameBasis(value: unknown, want: typeof BASIS): boolean {
  const b = asObject(value);
  return b !== null && b.rateHours === want.rateHours && b.endCellVoltage === want.endCellVoltage &&
    b.refTempC === want.refTempC;
}

interface Matches {
  status: number;
  result: Json;
  total: number;
  other: number;
  matches: Json[];
  noCommonBasis: Json[];
}

async function matchesOf(projectId: string): Promise<Matches> {
  const res = await request(`${MATCHES_PATH}?projectId=${projectId}`);
  const result = resultOf(res);
  const matches = Array.isArray(result.matches) ? (result.matches as Json[]) : [];
  const noCommonBasis = Array.isArray(result.noCommonBasis) ? (result.noCommonBasis as Json[]) : [];
  return {
    status: res.status, result, matches, noCommonBasis,
    total: num(result.totalMatches) ?? -1, other: num(result.totalNoCommonBasis) ?? -1,
  };
}
const bySystem = (list: Json[], id: number): Json | undefined => list.find((m) => m.standardSystemId === id);

async function main(): Promise<void> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("729-setup", `refusing non-local target ${host}: this probe seeds the local D1`);
    probe.finish();
    return;
  }
  let baselineIssue: string | null = null;
  let recommendIssue: string | null = null;
  const baseline = new Map<string, { total: number; other: number }>();
  let requirement: Json | null = null;
  try {
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS, label: "EBATT-729 preview liveness",
    });
    cleanup(null);
    seedPeople();
    seeded = true;
    for (const projectId of PROJECT_IDS) {
      const m = await matchesOf(projectId);
      if (m.status !== HTTP_OK) throw new Error(`baseline matches for ${projectId} answered ${m.status}`);
      baseline.set(projectId, { total: m.total, other: m.other });
      if (m.total + 3 > MAX_MATCHES || m.other + 3 > MAX_MATCHES) {
        baselineIssue = `baseline too high: ${projectId} totalMatches=${m.total} totalNoCommonBasis=${m.other}`;
      }
    }
    const baseRes = await request(RECOMMEND_PATH, { method: "POST", body: RECOMMEND_BODY });
    const baseRec = asObject(resultOf(baseRes).recommendation);
    requirement = asObject(resultOf(baseRes).requirement);
    const candidateCount = num(baseRec?.candidateCount);
    const ah = num(requirement?.optimumBatteryCapacityAh);
    const amps = num(requirement?.optimumChargerContinuousRatingA);
    if (baseRes.status !== HTTP_OK || candidateCount === null || ah === null || amps === null) {
      recommendIssue = `baseline recommend answered ${baseRes.status}: ${clip(baseRes.text)}`;
    } else if (candidateCount + 3 > MAX_MATCHES) {
      recommendIssue = `baseline candidateCount=${candidateCount}; +3 exceeds ${MAX_MATCHES}`;
    } else if (ah > FIXTURE_AH || amps > FIXTURE_AMPS) {
      recommendIssue = `requirement ${ah} Ah / ${amps} A does not fit the ${FIXTURE_AH} Ah / ${FIXTURE_AMPS} A fixtures`;
    }
    seedRows();
    const runLeg = async (id: string, fn: () => Promise<string | null>): Promise<void> => {
      if (baselineIssue !== null) { probe.fail(id, baselineIssue); return; }
      await probe.leg(id, fn);
    };

    await runLeg("729a", async () => {
      const m = await matchesOf(P.a);
      const base = baseline.get(P.a)!;
      const x = bySystem(m.matches, X);
      const y = bySystem(m.noCommonBasis, Y);
      const z = bySystem(m.noCommonBasis, Z);
      const req = asObject(m.result.requirement);
      const ok = m.status === HTTP_OK && m.total === base.total + 1 && m.other === base.other + 2 &&
        x?.basisMatch === "same_basis" && sameBasis(x.ratingBasis, BASIS) &&
        y?.basisMatch === "not_stated" && z?.basisMatch === "different_basis" &&
        bySystem(m.noCommonBasis, X) === undefined && bySystem(m.matches, Y) === undefined &&
        bySystem(m.matches, Z) === undefined && sameBasis(req?.ratingBasis, BASIS) &&
        req?.capacityComputedAtEndVoltage === false;
      return ok ? null : `PA ${m.status}, totalMatches ${m.total}, totalNoCommonBasis ${m.other}, ` +
        `matches ${clip(m.matches.map((r) => [r.standardSystemId, r.basisMatch]))}, ` +
        `noCommonBasis ${clip(m.noCommonBasis.map((r) => [r.standardSystemId, r.basisMatch]))}, req ${clip(req)}`;
    });

    await runLeg("729b", async () => {
      const m = await matchesOf(P.b);
      const base = baseline.get(P.b)!;
      const req = asObject(m.result.requirement);
      const ok = m.status === HTTP_OK && m.total === base.total + 1 && m.other === base.other + 2 &&
        sameBasis(bySystem(m.matches, X)?.ratingBasis, BASIS) &&
        bySystem(m.noCommonBasis, Y)?.basisMatch === "not_stated" &&
        bySystem(m.noCommonBasis, Z)?.basisMatch === "different_basis" &&
        req?.capacityComputedAtEndVoltage === true;
      return ok ? null : `PB ${m.status}, totalMatches ${m.total}, totalNoCommonBasis ${m.other}, req ${clip(req)}`;
    });

    await runLeg("729c", async () => {
      const m = await matchesOf(P.c);
      const base = baseline.get(P.c)!;
      const ok = m.status === HTTP_OK && m.total === base.total && m.other === base.other + 3 &&
        bySystem(m.noCommonBasis, X)?.basisMatch === "different_basis";
      return ok ? null : `PC ${m.status}, totalMatches ${m.total}, totalNoCommonBasis ${m.other}, ` +
        `X ${clip(bySystem(m.noCommonBasis, X)?.basisMatch)}`;
    });

    await runLeg("729d", async () => {
      for (const projectId of [P.d, P.e]) {
        const m = await matchesOf(projectId);
        const base = baseline.get(projectId)!;
        const req = asObject(m.result.requirement);
        const all = SYSTEM_IDS.every((id) => bySystem(m.noCommonBasis, id)?.basisMatch === "not_stated");
        const ok = m.status === HTTP_OK && m.total === base.total && m.other === base.other + 3 &&
          req?.ratingBasis === null && all && (projectId !== P.e || req?.source === "dcsc");
        if (!ok) return `${projectId} ${m.status}, totalMatches ${m.total}, totalNoCommonBasis ${m.other}, ` +
          `req ${clip(req)}, noCommonBasis ${clip(m.noCommonBasis.map((r) => [r.standardSystemId, r.basisMatch]))}`;
      }
      return null;
    });

    let quotedEntry: Json | null = null;
    await runLeg("729e", async () => {
      if (recommendIssue !== null) return recommendIssue;
      const res = await request(RECOMMEND_PATH, { method: "POST", body: RECOMMEND_BODY });
      const rec = asObject(resultOf(res).recommendation);
      const entries: Json[] = [];
      for (const key of ["cheapest", "smallest"]) {
        const entry = asObject(rec?.[key]);
        if (entry !== null) entries.push(entry);
      }
      const options = rec !== null && Array.isArray(rec.options) ? (rec.options as Json[]) : [];
      for (const option of options) entries.push(option);
      const xEntry = entries.find((entry) => idOf(entry) === X);
      const yEntry = entries.find((entry) => idOf(entry) === Y);
      quotedEntry = xEntry ?? null;
      const ok = res.status === HTTP_OK && xEntry !== undefined && sameBasis(xEntry?.ratingBasis, BASIS) &&
        yEntry !== undefined && yEntry.ratingBasis === null &&
        formatRatingBasis(null) === RATING_BASIS_NOT_STATED;
      return ok ? null : `recommend ${res.status}, entries ${clip(entries.map((e) => [idOf(e), e.ratingBasis]))}`;
    });

    await runLeg("729f", async () => {
      if (recommendIssue !== null) return recommendIssue;
      if (quotedEntry === null || requirement === null) return "RA-729e returned no entry to quote";
      const r = requirement;
      const numeric = {
        batteryAgingFactor: num(r.batteryAgingFactor),
        capacityRatingFactor: num(r.capacityRatingFactor),
        batteryTemperatureCorrectionFactor: num(r.batteryTemperatureCorrectionFactor),
        totalLoadWatts: num(r.totalLoadWatts),
        totalEnergyDemandWh: num(r.totalEnergyDemandWh),
        designEnergyDemandWh: num(r.designEnergyDemandWh),
        optimumBatteryCapacityAh: num(r.optimumBatteryCapacityAh),
        continuousLoadCurrentA: num(r.continuousLoadCurrentA),
        optimumChargerContinuousRatingA: num(r.optimumChargerContinuousRatingA),
      };
      if (Object.values(numeric).some((value) => value === null)) return `requirement is not numeric: ${clip(r)}`;
      const sourceDataJson = serializeDcscSourceData({
        nominalBatteryVoltage: VOLTAGE,
        requirement: numeric as DcSystemNumericOutputs,
        premises: dcscSizingPremises(RECOMMEND_BODY.calculation), // EBATT-766
        choice: "option",
        ...dcscPickSourceFields(quotedEntry as unknown as DcRecommendOptionPayload),
      });
      const created = await request(QUOTES_PATH, {
        method: "POST",
        body: {
          title: "RA-729 rating basis", sourceType: "dcsc_configurator", systemVoltage: VOLTAGE,
          standardSystemId: X, quantity: 1, sourceDataJson,
        },
      });
      const id = resultOf(created).id;
      if (typeof id === "string") quoteId = id; // recorded before the assertions, so `finally` deletes it
      if (created.status !== HTTP_CREATED) return `POST ${QUOTES_PATH} → ${created.status} ${clip(created.text)}`;
      if (typeof id !== "string") return `POST result.id=${clip(id)}`;
      const detail = await request(`${QUOTES_PATH}/${id}`);
      if (detail.status !== HTTP_OK) return `GET ${QUOTES_PATH}/${id} → ${detail.status} ${clip(detail.text)}`;
      const stored = asObject(resultOf(detail).quote)?.sourceDataJson;
      if (typeof stored !== "string") return `stored sourceDataJson=${clip(stored)}`;
      const parsed = asObject(JSON.parse(stored));
      return sameBasis(parsed?.ratingBasis, BASIS) ? null : `stored ratingBasis=${clip(parsed?.ratingBasis)}`;
    });
  } catch (error) {
    probe.fail("729-setup", errorText(error));
  } finally {
    if (seeded) cleanup(quoteId);
  }
  probe.finish();
}

/** Seeds, reads the three rows and five projects back, cleans up; records no leg. */
function seedOnly(): number {
  try {
    cleanup(null);
    seedPeople();
    seedRows();
    const { rows, projects } = readBack();
    if (rows !== SYSTEM_IDS.length || projects !== PROJECT_IDS.length) {
      console.error(`seed-only failed: read back rows=${rows} projects=${projects}`);
      return 1;
    }
    console.log(`seed-only: fixture read back (rows=${rows} projects=${projects})`);
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    cleanup(quoteId);
  }
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-729 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}

/**
 * EBATT-768 §8.A Runtime Acceptance — the charger envelope follows the Send-to-Studio choice (#689),
 * proven on a REAL Workers preview.
 *
 * WHAT THESE LEGS PROVE. Each snapshot is read back through `GET /api/v1/projects/{id}` on the
 * preview (so it has passed `hydrate` and the EBATT-709 read-time withhold) and then run through the
 * real `resolveChargerEnvelope` → `applyChargerRole`/`applyChargerEnvelope` → `generateBom` chain.
 *   RA-768a  project A (both picks, choice "smallest"): the envelope is SMALL, chosen.
 *   RA-768b  project A's BOM: one dc-charger line at SMALL's model and dims, "sent to the studio".
 *   RA-768c  project B (the real `buildEscalatedSnapshot` output, origin 76802/1): SMALL, chosen.
 *   RA-768d  project C seeded like B, then a configurator save PATCH (real `buildDcSystemPatch`,
 *            both picks, no choice): origin cleared, envelope CHEAP, not chosen, "records no
 *            Send-to-Studio choice".
 *   RA-768e  GET /design-studio?projectId=<A> with the session → 200, non-empty. Shell class only
 *            (#304): the studio reads projectId client-side, so this request does not load A.
 *   RA-768f  local, no HTTP: the RA-768a predicate rejects the pre-fix envelope (76801) and null.
 * Not proven here: a cabinet-mode generate in a real browser for the chosen case (the rendered row
 * is covered by src/components/3d/__tests__/bom-panel-charger-pick.test.tsx in jsdom).
 *
 * Legs assert ids, dims and the pick only, never a price: the fixture vintage is aged, so the
 * EBATT-709 withhold strips the price keys on GET.
 *
 * WRITES. Seeds its own user, personal org, owner membership, session and three project_contexts
 * rows in the ephemeral local D1, makes one PATCH as that user, and deletes those rows in finally.
 * NEVER run against production.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- charger-envelope-choice
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { resolveChargerEnvelope, type ChargerEnvelope } from "../src/app/room-layout-3d/charger-envelope";
import { applyChargerEnvelope, applyChargerRole } from "../src/app/room-layout-3d/sector-wiring";
import { bridgeCandidateToScene } from "../src/lib/3d/spatial-bridge";
import { generateBom, type BomLineItem } from "../src/lib/3d/bom-generator";
import { buildEscalatedSnapshot, escalateRequestSchema } from "../src/lib/dc-systems/escalation";
import { buildDcSystemPatch, type DcSystemResultSnapshot } from "../src/lib/dc-systems/dc-persistence";
import type { CabinetTemplate } from "../src/lib/3d/cabinet-templates";
import type { LayoutCandidate } from "../src/lib/spatial/types";
import type { RoomAnalysis } from "../generated/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const USER = "ra768-chg";
const ORG = `org_u_${USER}`;
const SESSION = "ra768-chg-session";
const PROJECT = { A: "ra768-proj-a", B: "ra768-proj-b", C: "ra768-proj-c" } as const;
const AT = "2026-11-23T00:00:00.000Z";
const SMALL_ID = 76802;
const SMALL_VERSION = 1;
const BATTERY_COUNT = 40;
const HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-768-probe",
  "x-forwarded-for": "127.0.0.1",
  cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`,
};

const SENT = "sent to the studio"; // retyped from bom-lines.ts, never imported
const NO_CHOICE = "records no Send-to-Studio choice";

type Json = Record<string, unknown>;

/** A stored recommendation pick, the shape of verify-charger-envelope-runtime.ts's fixture. */
function pick(id: number, model: string, vendor: string, h: number, w: number, d: number): Json {
  return {
    genericSystemId: model,
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    estimatedLandedCost: 40425,
    landedCostCurrency: "AUD",
    system: {
      id,
      chargerEnclosureHeightMm: h,
      chargerEnclosureWidthMm: w,
      chargerEnclosureDepthMm: d,
      chargerEnclosureDescription: "Floor-standing - IP 42-44",
      vendorDescription: vendor,
    },
  };
}

const CHEAP = pick(76801, "GEN-768-CHEAP", "Eaton", 2000, 800, 600);
const SMALL = pick(SMALL_ID, "GEN-768-SMALL", "Benning", 1800, 600, 500);
const CHEAP_DIMS = "800 × 600 × 2000 mm";
const SMALL_DIMS = "600 × 500 × 1800 mm";

/** Project A: both picks AND a choice — the shape #689 names; no writer on main stores it. */
const BOTH_PICKS_CHOSEN: Json = {
  requirement: {}, cheapest: CHEAP, smallest: SMALL, candidateCount: 2, input: null,
  savedAt: AT, choice: "smallest", escalatedAt: AT,
};

/** Projects B and C: what the escalation route stores for "Send to Design Studio" on Smallest. */
const ESCALATED = buildEscalatedSnapshot(
  escalateRequestSchema.parse({
    standardSystemId: SMALL_ID,
    version: SMALL_VERSION,
    choice: "smallest",
    result: { requirement: {}, recommendation: { cheapest: CHEAP, smallest: SMALL, candidateCount: 2 } },
    input: null,
  }),
  AT,
);

/** Project C's later configurator save: both picks, no choice (dc-persistence.ts buildDcSystemResult). */
const SAVE: DcSystemResultSnapshot = {
  requirement: {} as unknown as DcSystemResultSnapshot["requirement"],
  cheapest: CHEAP as unknown as DcSystemResultSnapshot["cheapest"],
  smallest: SMALL as unknown as DcSystemResultSnapshot["smallest"],
  candidateCount: 2,
  input: {
    nominalBatteryVoltage: 110, depthOfDischargePercent: 80, futureGrowthContingencyPercent: "",
    designMarginPercent: "", rechargeRatePercent: "",
  },
  savedAt: AT,
};

/** Scene fixtures copied from verify-charger-envelope-runtime.ts:68-104 (cabinet 1000 wide, wider than CHEAP). */
const cabinetTemplate: CabinetTemplate = {
  name: "Floor Standing Test", type: "floor_standing", width: 1000, height: 2000, depth: 600, wall_thickness: 2,
};
const battery = { width: 200, height: 200, depth: 200 };
const room = { length: 8, width: 6, height: 3 };
const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 200,
};
const candidate: LayoutCandidate = {
  id: "layout-1",
  arrangement: "LINEAR",
  positions: [0, 1, 2, 3].map((i) => ({ x: 1.5 * (i + 1), y: 1.0, z: 0, rackId: `rack-${i}`, rackIndex: i, rowIndex: 0 })),
  rackCount: 4,
  requestedCount: 4,
  batteriesPerRow: 4,
  scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1.0, composite: 0.78 },
  effectiveRackWidth: 0.8,
  effectiveRackDepth: 0.6,
  violations: [],
  isValid: true,
};

interface Want { systemId: number; heightMm: number; widthMm: number; depthMm: number; slot: string; chosen: boolean }
const SMALL_CHOSEN: Want = { systemId: SMALL_ID, heightMm: 1800, widthMm: 600, depthMm: 500, slot: "smallest", chosen: true };
const CHEAP_UNCHOSEN: Want = { systemId: 76801, heightMm: 2000, widthMm: 800, depthMm: 600, slot: "cheapest", chosen: false };

/** null when the envelope is `want`, else the reason. `pick` is read optionally so a pre-fix envelope fails, not throws. */
function envelopeProblem(env: ChargerEnvelope | null, want: Want): LegVerdict {
  if (env === null) return "resolveChargerEnvelope returned null";
  const got: Want = {
    systemId: env.systemId, heightMm: env.heightMm, widthMm: env.widthMm, depthMm: env.depthMm,
    slot: String(env.pick?.slot), chosen: env.pick?.chosen === true,
  };
  return JSON.stringify(got) === JSON.stringify(want) ? null : `envelope ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`;
}

/** Every BOM line of a cabinet scene with the envelope applied (the studio's cabinet-mode chain). */
function bomLines(env: ChargerEnvelope): BomLineItem[] {
  const clone = applyChargerRole(
    bridgeCandidateToScene(candidate, room, battery, BATTERY_COUNT, roomAnalysis, cabinetTemplate),
    true,
  );
  return generateBom(applyChargerEnvelope(clone, env, { cabinetTemplate, battery })).lineItems;
}

/** null when there is exactly one dc-charger line at `model`/`dims` whose description says `says` and never `never`. */
function lineProblem(lines: BomLineItem[], model: string, dims: string, says: string, never: string): LegVerdict {
  const charger = lines.filter((l) => l.category === "dc-charger");
  if (charger.length !== 1) return `${charger.length} dc-charger lines, want 1`;
  const line = charger[0];
  if (line.model !== model || line.dimensions !== dims) return `line ${line.model} ${String(line.dimensions)}`;
  if (!line.description.includes(says) || line.description.includes(never)) return `description ${line.description}`;
  return null;
}

function cleanupSql(): string {
  const u = sqlLit(USER);
  return `DELETE FROM project_contexts WHERE user_id = ${u};
DELETE FROM user_sessions WHERE user_id = ${u};
DELETE FROM memberships WHERE user_id = ${u};
DELETE FROM organisations WHERE id = ${sqlLit(ORG)};
DELETE FROM users WHERE id = ${u};`;
}

function projectRow(id: string, snapshot: unknown, origin: boolean): string {
  const ver = origin ? `${sqlInt(SMALL_ID)}, ${sqlInt(SMALL_VERSION)}` : "NULL, NULL";
  return `(${sqlLit(id)}, 'ebatt', ${sqlLit(USER)}, ${sqlLit(ORG)}, ${sqlLit(`RA-768 ${id}`)}, 'battery', '', ${sqlLit(JSON.stringify(snapshot))}, ${ver})`;
}

function seed(): void {
  const u = sqlLit(USER);
  const o = sqlLit(ORG);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
${cleanupSql()}
INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${u}, ${sqlLit(`${USER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '768', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES (${o}, ${o}, 'personal', ${sqlLit(`Workspace-${USER}`)}, ${u});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES (${u}, ${o}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(SESSION)}, ${u}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${o});
INSERT INTO project_contexts (id, tenant_id, user_id, org_id, name, project_type, project_code, dc_system_result_json,
  dc_origin_standard_system_id, dc_origin_standard_system_version)
VALUES ${projectRow(PROJECT.A, BOTH_PICKS_CHOSEN, false)},
  ${projectRow(PROJECT.B, ESCALATED, true)},
  ${projectRow(PROJECT.C, ESCALATED, true)};`);
}

interface Served { status: number; project?: Json; code?: string }

/** GET a project as the seeded user; the body is parsed, never echoed into a FAIL line. */
async function getProject(id: string): Promise<Served> {
  const res = await probeFetch(`${BASE_URL}/api/v1/projects/${id}`, { method: "GET", headers: HEADERS }, { label: `GET ${id}` });
  return { status: res.status, ...parseEnvelope(res.text) };
}

function parseEnvelope(text: string): { project?: Json; code?: string } {
  try {
    const body = JSON.parse(text) as { result?: { project?: Json }; error?: { code?: string } };
    return { project: body.result?.project, code: body.error?.code };
  } catch {
    return {}; // not JSON (a Worker crash page): the leg fails on status/project alone
  }
}

/** The served snapshot of `id`, run through the real resolver; a reason string when it cannot be read. */
async function servedEnvelope(id: string): Promise<{ snapshot: Json; project: Json; env: ChargerEnvelope | null } | string> {
  const r = await getProject(id);
  if (r.status !== 200 || !r.project) return `GET ${id} status=${r.status} code=${String(r.code)}`;
  const snapshot = r.project.dcSystemResult;
  if (snapshot === null || typeof snapshot !== "object") return `GET ${id} dcSystemResult is ${typeof snapshot}`;
  return { snapshot: snapshot as Json, project: r.project, env: resolveChargerEnvelope(snapshot) };
}

async function legA(): Promise<LegVerdict> {
  const s = await servedEnvelope(PROJECT.A);
  if (typeof s === "string") return s;
  if (s.snapshot.choice !== "smallest") return `served choice=${String(s.snapshot.choice)}`;
  return envelopeProblem(s.env, SMALL_CHOSEN);
}

async function legB(): Promise<LegVerdict> {
  const s = await servedEnvelope(PROJECT.A);
  if (typeof s === "string") return s;
  if (s.env === null) return "resolveChargerEnvelope returned null";
  const lines = bomLines(s.env);
  if (lines.some((l) => l.dimensions === CHEAP_DIMS)) return `a line carries ${CHEAP_DIMS}`;
  return lineProblem(lines, "GEN-768-SMALL", SMALL_DIMS, SENT, NO_CHOICE);
}

async function legC(): Promise<LegVerdict> {
  const s = await servedEnvelope(PROJECT.B);
  if (typeof s === "string") return s;
  const origin = JSON.stringify(s.project.dcOrigin);
  if (origin !== JSON.stringify({ standardSystemId: SMALL_ID, version: SMALL_VERSION })) return `dcOrigin ${origin}`;
  const problem = envelopeProblem(s.env, SMALL_CHOSEN);
  if (problem !== null || s.env === null) return problem;
  return lineProblem(bomLines(s.env), "GEN-768-SMALL", SMALL_DIMS, SENT, NO_CHOICE);
}

async function legD(): Promise<LegVerdict> {
  const before = await servedEnvelope(PROJECT.C);
  if (typeof before === "string") return `before save: ${before}`;
  const seeded = envelopeProblem(before.env, SMALL_CHOSEN);
  if (seeded !== null) return `before save: ${seeded}`;
  const res = await probeFetch(
    `${BASE_URL}/api/v1/projects/${PROJECT.C}`,
    {
      method: "PATCH",
      headers: { ...HEADERS, "content-type": "application/json" },
      body: JSON.stringify(buildDcSystemPatch({ snapshot: SAVE, priorStage: 0 })),
    },
    { label: `PATCH ${PROJECT.C}` },
  );
  if (res.status !== 200) return `PATCH status=${res.status} code=${String(parseEnvelope(res.text).code)}`;
  const after = await servedEnvelope(PROJECT.C);
  if (typeof after === "string") return `after save: ${after}`;
  if (after.project.dcOrigin !== null) return `dcOrigin ${JSON.stringify(after.project.dcOrigin)}, want null`;
  if ("choice" in after.snapshot) return "served snapshot still carries choice";
  if (!after.snapshot.cheapest || !after.snapshot.smallest) return "served snapshot lacks a pick";
  const problem = envelopeProblem(after.env, CHEAP_UNCHOSEN);
  if (problem !== null || after.env === null) return problem;
  return lineProblem(bomLines(after.env), "GEN-768-CHEAP", CHEAP_DIMS, NO_CHOICE, SENT);
}

async function legE(): Promise<LegVerdict> {
  const res = await probeFetch(
    `${BASE_URL}/design-studio?projectId=${PROJECT.A}`,
    { method: "GET", headers: HEADERS },
    { label: "GET /design-studio" },
  );
  return res.status === 200 && res.bytes > 0 ? null : `status=${res.status} bytes=${res.bytes}`;
}

/** RA-768f: the predicate cannot pass vacuously — it rejects the pre-fix order's envelope and null. */
function nonVacuous(): boolean {
  const preFix = resolveChargerEnvelope({ cheapest: CHEAP, smallest: SMALL });
  return preFix !== null
    && preFix.systemId === CHEAP_UNCHOSEN.systemId
    && envelopeProblem(preFix, SMALL_CHOSEN) !== null
    && envelopeProblem(null, SMALL_CHOSEN) !== null
    && lineProblem(bomLines(preFix), "GEN-768-SMALL", SMALL_DIMS, SENT, NO_CHOICE) !== null;
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-768 §8.A");
  seed();
  try {
    await probe.leg("768a", legA);
    await probe.leg("768b", legB);
    await probe.leg("768c", legC);
    await probe.leg("768d", legD);
    await probe.leg("768e", async () => {
      const verdict = await legE();
      if (verdict === null) console.log("  note  RA-768e is a shell check only: /design-studio reads projectId client-side");
      return verdict;
    });
    probe.check("768f", nonVacuous(), "predicate must reject the pre-fix envelope (76801), null, and its BOM line");
  } finally {
    runSqlite(`PRAGMA defer_foreign_keys = TRUE;\n${cleanupSql()}`);
  }
  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-768-run — ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});

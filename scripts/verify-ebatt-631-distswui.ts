/**
 * EBATT-631 (DISTSWUI) §8.A Runtime Acceptance: the Distribution tab on the /design-studio rail, the topology carried
 * through the studio's save patches and the Worker's project PATCH, drawings S-03 from the studio's body, and the
 * Claim ↔ Effect of the tab copy. No vitest, no mocks. In-process first, so a no-server run checks the pure modules:
 *   RA-631b  the save-now patch carried with TWO_STRING_TWO_BUS is byte-equal to one built with it; a null topology
 *            returns the same patch; Save topology replaces only the topology; an invalid base gives null. Also pins
 *            the B1 fixture (`built` has no componentId; its entered kA set is {50, 25, 10}).
 *   RA-631e  no tab copy, save text or the ratings note says "coordinated" or "compliant"; the tab copy and save texts
 *            carry no digit; the tab note names what is not calculated.
 * Then on the Worker:
 *   RA-631a  (anonymous) GET /design-studio 200; the rail reads Design | Safety | Distribution; only Distribution
 *            carries a title ("Distribution &amp; Switching"); no `data-testid="dist-` in the SSR HTML.
 *   RA-631c  (E2E session, own project) POST 201; the carried save-now PATCH 200 and GET byte-equal; Save topology's
 *            patch replaces only the topology; a null-topology carry removes only the key.
 *   RA-631d  (same project) prepare with the topology: FLOOR has 4 sheets, S-03 the SLD and S-04 its continuation;
 *            without it: 2 sheets and the normalised output equals CABINET_OUTPUT_SHA256. Archived in a `finally`.
 *   RA-631B1 (DISTSWUI_BROWSER=1, Tester-run; else SKIP) the Chromium leg, scripts/lib/ebatt-631-distswui-browser-leg.ts,
 *            on its own project (archived in a `finally`), then step 10: the GET's stored topology deep-equals `built`.
 * Amendment A2: RA_ANON_ONLY=1 (production, no sign-in) SKIPs RA-631c/d and runs RA-631B1's anonymous subset, which
 * creates nothing. Without the flag, a missing E2E_SESSION_COOKIE FAILs RA-631c, RA-631d and RA-631B1.
 * Writes (shared E2E user, leg header `shared-session-writes: 5`): RA-631c/d 1 POST + 3 PATCHes + 1 archive. RA-631B1
 * adds 1 POST, the studio's own PATCHes (printed) and 1 archive; it never runs in CI.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-631-distswui
 * Exit 0 = no leg failed (a SKIP is not a failure); exit 1 = at least one leg failed.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { CABINET_OUTPUT_SHA256, INITIAL_FORM, cabinetBody } from "./lib/ebatt-627-distswmodel-fixtures";
import { distswuiBrowserLeg } from "./lib/ebatt-631-distswui-browser-leg";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { buildSaveNowPatch } from "../src/app/room-layout-3d/studio-selection";
import {
  TOPOLOGY_SAVE_TEXT, carryDistribution, storedDistributionOf, topologySavePatch,
} from "../src/app/room-layout-3d/studio-selection-distribution";
import {
  DISTRIBUTION_STALE_NOTE, DISTRIBUTION_TAB_NOTE, DISTRIBUTION_TAB_TITLE, REMOVE_TOPOLOGY, SAVE_TOPOLOGY, START_TOPOLOGY,
  removeFeeder,
} from "../src/lib/distribution/topology-edit";
import { RATINGS_AS_ENTERED_NOTE, distributionBomLines, topologyDevices } from "../src/lib/distribution/topology-bom";
import { distributionTopologySchema, type DistributionTopology } from "../src/lib/distribution/topology-schema";
import { TWO_STRING_TWO_BUS } from "../src/lib/distribution/fixtures/two-string-two-bus";
import type { LayoutCandidate } from "../src/lib/spatial/types";
import type { DrawingSheet } from "../src/lib/drawings/sheet-model";
import type { ProjectContextPatch } from "../src/lib/project-context/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const ANON_ONLY = process.env.RA_ANON_ONLY === "1";
const CAPTURE_DIR = process.env.CAPTURE_DIR ?? "docs/test-reports/EBATT-631-captures";
const BODY_SLICE = 300;
/** RA-631e: the narrow claim rule (not the 633 CLAIM_WORDS, which would reject the required not-calculated note). */
const CLAIM = /\bcoordinated\b|\bcompliant\b/i;
const NOT_CALCULATED = "No fault current, protection coordination or cable sizing is calculated";
const ENTERED_KA = [50, 25, 10];
/** Copied from scripts/verify-ebatt-633-distswedit.ts:48 (TAB_BASE, src/app/room-layout-3d/StudioSidebar.tsx:21). */
const RAIL_BUTTON = /<button class="flex-1 rounded-lg px-3 py-1\.5 text-sm font-medium transition-colors [^"]*"[^>]*>([^<]*)<\/button>/g;
const RAIL_LABELS = ["Design", "Safety", "Distribution"];
const TITLE_ATTR = 'title="Distribution &amp; Switching"';

type Check = [label: string, ok: boolean, detail?: string];
type SheetsByType = Record<"FLOOR" | "ELEVATION_2D" | "FLOOR3D", DrawingSheet[]>;
interface Envelope { result?: { project?: { id?: unknown; studioSelection?: unknown }; sheetsByType?: SheetsByType } }
interface Reply { status: number; json: Envelope | null; text: string }
let failures = 0;

/** One `PASS  RA-631x — …` / `FAIL  RA-631x — …` line per leg (scripts/ra-floor-guard.sh counts them). Copied
 *  from verify-ebatt-633-distswedit.ts:61. An exception is a failed check; a leg with zero checks FAILs. */
async function leg(name: string, title: string, run: () => Check[] | Promise<Check[]>): Promise<void> {
  const checks = await Promise.resolve().then(run).catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

const same = (label: string, actual: unknown, expected: unknown): Check =>
  [label, isDeepStrictEqual(actual, expected), isDeepStrictEqual(actual, expected) ? undefined : `got ${JSON.stringify(actual)}`];
const bytes = (label: string, actual: unknown, expected: unknown): Check => {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  return [label, ok, ok ? undefined : `got ${JSON.stringify(actual)?.slice(0, BODY_SLICE)}`];
};
const sha256 = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const without = (o: unknown, key: string): Record<string, unknown> =>
  Object.fromEntries(Object.entries(o as Record<string, unknown>).filter(([k]) => k !== key));

/** TWO_STRING_TWO_BUS with every componentId removed, as the schema's parse output: what B1 enters by hand. */
const built: DistributionTopology = distributionTopologySchema.parse(
  JSON.parse(JSON.stringify(TWO_STRING_TWO_BUS, (k: string, v: unknown) => (k === "componentId" ? undefined : v))));
const bomDescriptions = distributionBomLines(built).map((l) => l.description);

/** One drawn candidate: studio-selection-distribution.test.ts case 8's C, copied. */
const C: LayoutCandidate = {
  id: "c1", arrangement: "LINEAR", positions: [{ x: 1.5, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1, composite: 0.78 },
  effectiveRackWidth: 1, effectiveRackDepth: 0.6, violations: [], isValid: true,
};
const DRAWN = { result: { candidates: [C] }, selectedIndex: 0 };
/** The studio's onSaveClick patch (RoomLayout3DClient.tsx:795) carrying the fixture. */
const plainPatch = (): ProjectContextPatch | null => buildSaveNowPatch(DRAWN, INITIAL_FORM, DEFAULT_CLEARANCES, {});

function legB(): Check[] {
  const plain = plainPatch();
  if (plain === null || plain.studioSelection == null) return [["buildSaveNowPatch gives a patch with a selection", false]];
  const withTopology = buildSaveNowPatch(DRAWN, { ...INITIAL_FORM, distribution: TWO_STRING_TWO_BUS }, DEFAULT_CLEARANCES, {});
  const stored = carryDistribution(plain, TWO_STRING_TWO_BUS).studioSelection;
  const edit = removeFeeder(TWO_STRING_TWO_BUS, "F3");
  const saved = topologySavePatch(stored, edit)?.studioSelection;
  const ka = topologyDevices(built).flatMap(({ device: d }) => d.breaking_capacity_ka ?? []);
  return [
    bytes("carryDistribution(save-now, fixture) is byte-equal to a save-now built with it", carryDistribution(plain, TWO_STRING_TWO_BUS), withTopology),
    ["carryDistribution(p, null) === p", carryDistribution(plain, null) === plain],
    bytes("topologySavePatch keeps every other key's bytes", without(saved, "distribution"), without(stored, "distribution")),
    same("topologySavePatch's distribution deep-equals the edit", (saved as Record<string, unknown> | undefined)?.distribution, edit),
    ["an invalid base gives null", topologySavePatch({ designMode: 42 }, edit) === null],
    ["fixture: built has no componentId", !JSON.stringify(built).includes("componentId")],
    same("fixture: built's entered kA set is {50, 25, 10}", [...new Set(ka)].sort(), [...ENTERED_KA].sort()),
  ];
}

function legE(): Check[] {
  const tabCopy = [DISTRIBUTION_TAB_TITLE, DISTRIBUTION_TAB_NOTE, DISTRIBUTION_STALE_NOTE, START_TOPOLOGY, SAVE_TOPOLOGY, REMOVE_TOPOLOGY];
  const saveTexts = Object.values(TOPOLOGY_SAVE_TEXT);
  const head = (s: string): string => s.slice(0, 40);
  return [
    ...[...tabCopy, ...saveTexts, RATINGS_AS_ENTERED_NOTE].map((s): Check => [`no "coordinated"/"compliant": "${head(s)}"`, !CLAIM.test(s)]),
    ...[...tabCopy, ...saveTexts].map((s): Check => [`no digit: "${head(s)}"`, !/\d/.test(s)]),
    ["DISTRIBUTION_TAB_NOTE names what is not calculated", DISTRIBUTION_TAB_NOTE.includes(NOT_CALCULATED)],
  ];
}

async function legA(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, {}, { label: "RA-631a" });
  const rail = [...r.text.matchAll(RAIL_BUTTON)];
  const labels = rail.map((m) => m[1]);
  const titled = rail.filter((m) => m[0].includes(" title=")).map((m) => m[1]);
  const distAt = r.text.indexOf('data-testid="dist-');
  return [
    ["GET /design-studio is 200", r.status === 200, `status ${r.status}`],
    same("the rail reads Design | Safety | Distribution", labels, RAIL_LABELS),
    same("only the Distribution button carries a title", titled, ["Distribution"]),
    same(`exactly one ${TITLE_ATTR} in the rail`, rail.filter((m) => m[0].includes(TITLE_ATTR)).length, 1),
    ['no data-testid="dist- in the SSR HTML', distAt < 0, distAt < 0 ? undefined : r.text.slice(distAt, distAt + BODY_SLICE)],
  ];
}

/** One request as the shared E2E user; no retries. Copied from verify-ebatt-627-distswmodel.ts:87. */
async function call(label: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label: `ebatt-631 ${label}` });
  try {
    return { status: res.status, json: JSON.parse(res.text) as Envelope, text: res.text.slice(0, BODY_SLICE) };
  } catch {
    return { status: res.status, json: null, text: res.text.slice(0, BODY_SLICE) }; // an HTML error page fails on status
  }
}

const projPath = (id: string): string => `/api/v1/projects/${encodeURIComponent(id)}`;
const got = (r: Reply): string => `status ${r.status} — ${r.text}`;

/** POST a project; its id, or null with the reply printed. */
async function createProject(label: string, name: string): Promise<string | null> {
  const r = await call(label, "POST", "/api/v1/projects", { name });
  const id = r.json?.result?.project?.id;
  console.log(`info  ${label}  write: POST /api/v1/projects → ${r.status}`);
  if (r.status === 201 && typeof id === "string") return id;
  console.log(`    ${got(r)}`);
  return null;
}

async function archive(label: string, id: string): Promise<void> {
  const r = await call(label, "PATCH", `${projPath(id)}/archive`, {});
  console.log(`info  ${label}  write: PATCH ${projPath(id)}/archive → ${r.status}`);
}

/** PATCH `patch`, then the owner GET: [the stored selection, the two status checks]. */
async function persist(label: string, id: string, patch: ProjectContextPatch): Promise<[unknown, Check[]]> {
  const p = await call(label, "PATCH", projPath(id), patch);
  const back = await call(label, "GET", projPath(id));
  return [back.json?.result?.project?.studioSelection,
    [[`${label} PATCH → 200`, p.status === 200, got(p)], [`${label} GET → 200`, back.status === 200, got(back)]]];
}

async function legC(id: string): Promise<Check[]> {
  const plain = plainPatch();
  if (plain === null) return [["buildSaveNowPatch gives a patch", false]];
  const carried = carryDistribution(plain, TWO_STRING_TWO_BUS);
  const [stored2, c2] = await persist("step 2", id, carried);
  const edit = removeFeeder(TWO_STRING_TWO_BUS, "F3");
  const save = topologySavePatch(stored2, edit);
  if (save === null) return [...c2, ["topologySavePatch over the stored selection is not null", false, JSON.stringify(stored2)]];
  const [stored3, c3] = await persist("step 3", id, save);
  const [stored4, c4] = await persist("step 4", id, carryDistribution({ studioSelection: stored3 as ProjectContextPatch["studioSelection"] }, null));
  return [
    ...c2, bytes("step 2: GET studioSelection is byte-equal to the patch's", stored2, carried.studioSelection),
    same("step 2: storedDistributionOf deep-equals TWO_STRING_TWO_BUS", storedDistributionOf(stored2), TWO_STRING_TWO_BUS),
    ...c3, bytes("step 3: every key but distribution keeps step 2's bytes", without(stored3, "distribution"), without(stored2, "distribution")),
    same("step 3: distribution deep-equals removeFeeder(…, F3)", storedDistributionOf(stored3), edit),
    ...c4, ["step 4: no distribution key", typeof stored4 === "object" && stored4 !== null && !("distribution" in stored4)],
    bytes("step 4: every other key byte-equal", stored4, without(stored3, "distribution")),
  ];
}

/** Copied from scripts/verify-ebatt-627-distswmodel.ts:110: sheetsByType with the per-project title-block fields nulled. */
function normalised(s: SheetsByType): Record<string, DrawingSheet[]> {
  const strip = (sheets: DrawingSheet[]): DrawingSheet[] => sheets.map((x) =>
    ({ ...x, titleBlock: { ...x.titleBlock, projectName: null as unknown as string, projectCode: null, docNumber: null } }));
  return { FLOOR: strip(s.FLOOR), ELEVATION_2D: strip(s.ELEVATION_2D), FLOOR3D: strip(s.FLOOR3D) };
}

async function legD(id: string): Promise<Check[]> {
  const prepare = `${projPath(id)}/drawings/prepare`;
  const withT = await call("RA-631d", "POST", prepare, { ...cabinetBody(), distribution: TWO_STRING_TWO_BUS });
  const plain = await call("RA-631d", "POST", prepare, cabinetBody());
  const floorOf = (r: Reply): string[] => r.json?.result?.sheetsByType?.FLOOR.map((s) => s.sheetNo) ?? [];
  const sheets = plain.json?.result?.sheetsByType;
  return [
    ["prepare with the topology → 200", withT.status === 200, got(withT)],
    ["FLOOR has 4 sheets: S-03 the SLD, S-04 its continuation", floorOf(withT).length === 4
      && floorOf(withT).includes("S-03") && floorOf(withT).includes("S-04"), JSON.stringify(floorOf(withT))],
    ["prepare without it → 200", plain.status === 200, got(plain)],
    same("FLOOR has 2 sheets", floorOf(plain).length, 2),
    same("sha256(normalised(sheetsByType)) = CABINET_OUTPUT_SHA256", sheets ? sha256(normalised(sheets)) : null, CABINET_OUTPUT_SHA256),
  ];
}

/** RA-631B1; returns the checks to report, or a SKIP reason. */
async function legB1(): Promise<Check[] | string> {
  const base = { baseUrl: BASE_URL, built, bomDescriptions, captureDir: CAPTURE_DIR };
  if (ANON_ONLY) {
    const r = await distswuiBrowserLeg(base);
    if ("skip" in r) return r.skip;
    for (const w of r.writes) console.log(`info  RA-631B1  observed: ${w}`);
    return r.checks;
  }
  if (!SESSION) return [["E2E_SESSION_COOKIE is set (scripts/seed-runtime-acceptance-e2e.ts)", false]];
  const projectId = await createProject("RA-631B1", "RA-631 distswui browser");
  if (projectId === null) return [["POST project → 201", false]];
  try {
    const r = await distswuiBrowserLeg({ ...base, session: SESSION, projectId });
    if ("skip" in r) return r.skip;
    for (const w of r.writes) console.log(`info  RA-631B1  observed: ${w}`);
    const back = await call("RA-631B1", "GET", projPath(projectId));
    return [...r.checks, same("step 10: the stored topology deep-equals built",
      storedDistributionOf(back.json?.result?.project?.studioSelection), built)];
  } finally {
    await archive("RA-631B1", projectId);
  }
}

async function main(): Promise<void> {
  await leg("RA-631b", "save patches carry the topology byte for byte (in-process)", legB);
  await leg("RA-631e", "the tab copy claims no check and prints no figure (in-process)", legE);
  await leg("RA-631a", "/design-studio rail reads Design | Safety | Distribution, titled tab, no dist- test id (Worker, anonymous)", legA);
  if (ANON_ONLY) {
    for (const l of ["RA-631c", "RA-631d"]) console.log(`SKIP  ${l}  RA_ANON_ONLY (production, no-sign-in policy)`);
  } else if (!SESSION) {
    for (const l of ["RA-631c", "RA-631d"]) await leg(l, "Worker leg", () => [["E2E_SESSION_COOKIE is set (scripts/seed-runtime-acceptance-e2e.ts)", false]]);
  } else {
    const id = await createProject("RA-631c", "RA-631 distswui");
    try {
      await leg("RA-631c", "the topology persists through the carried save, Save topology and removal (Worker)", () =>
        (id === null ? [["POST project → 201", false]] : legC(id)));
      await leg("RA-631d", "drawings prepare adds S-03 from the studio body, and keeps the output without it (Worker)", () =>
        (id === null ? [["prerequisite (RA-631c's project)", false]] : legD(id)));
    } finally {
      if (id !== null) await archive("RA-631d", id);
    }
  }
  if (process.env.DISTSWUI_BROWSER !== "1") console.log("SKIP  RA-631B1  set DISTSWUI_BROWSER=1");
  else {
    const r = await legB1().catch((e: unknown): Check[] => [["leg ran", false, e instanceof Error ? e.message : String(e)]]);
    if (typeof r === "string") console.log(`SKIP  RA-631B1  ${r}`);
    else await leg("RA-631B1", ANON_ONLY ? "anonymous subset (steps 1-5, 8)" : "Chromium steps 1-11 on the Worker", () => r);
  }
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.error(`FAIL  EBATT-631 probe crashed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
  process.exit(1);
});

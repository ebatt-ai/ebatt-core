/**
 * EBATT-627 (DISTSWMODEL) §8.A Runtime Acceptance: the DC distribution topology persists through the Worker's strict
 * project PATCH and local D1, both drawings routes accept it in the request body, prepare adds FLOOR sheet S-03
 * (NTS, the device schedule) plus its S-04 continuation (the "as entered" note); without it the output is unchanged.
 * Browser-free (no UI ships); no vitest, no mocks. In-process first, so a no-server run checks the inline copies:
 *   RA-627g  sha256(JSON.stringify(computeSLDLayout(i))) equals the Sprint 2 golden for the four IEEE 485 inputs.
 *   RA-627c  (pre-check line) the batteries and separate selections hash to the Sprint 2 pre-change goldens.
 * Then on the Worker, as the shared E2E user on the probe's own project (never E2E_PROJECT_ID):
 *   RA-627a  POST project 201; PATCH a cabinet selection carrying TWO_STRING_TWO_BUS 200; GET byte-equal; the
 *            stored topology deep-equals the fixture.
 *   RA-627b  a topology with a string on bus B9: PATCH 400 (not 500), GET still RA-627a's bytes; drawings prepare 400
 *            validation_error.
 *   RA-627c  (Worker line) both old selections PATCH 200 and GET byte-equal, with no distribution key.
 *   RA-627d  prepare CABINET_BODY + topology 200: FLOOR has 4 sheets — S-03 the SLD, S-04 its continuation (no
 *            views); S-03 titled, NTS, one distribution-sld view with ≥ 12 rects and a viewport; 11 schedule rows in
 *            topologyDevices order, Source cells as entered; inputsHash = in-process hashDrawingInputs of the body.
 *   RA-627e  no coordination / compliance / fault claim on S-03 plus S-04; every kA figure is an entered 50, 25, 10;
 *            the written notes (S-03 and the S-04 continuation) carry RATINGS_AS_ENTERED_NOTE.
 *   RA-627f  prepare CABINET_BODY alone 200: 2 FLOOR sheets, normalised output = Sprint 4 golden, inputsHash checks.
 * Writes: 1 POST + 4 PATCHes as the shared E2E user (RA-627a 1, RA-627b 1 deliberate 400, RA-627c 2). Prepare is
 * not a rate-limited write route. No retries on any mutating call. Without E2E_SESSION_COOKIE the Worker legs FAIL.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-627-distswmodel
 * Exit 0 = every leg passed; exit 1 = at least one leg failed.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import {
  CABINET_OUTPUT_SHA256, INITIAL_FORM, OLD_SAVE_FORMS, OLD_SAVE_SHA256, SLD_GOLDEN_SHA256, SLD_INPUTS, cabinetBody,
} from "./lib/ebatt-627-distswmodel-fixtures";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { DEFAULT_CLEARANCES } from "../src/lib/3d/cabinet-templates";
import { buildStudioSelection } from "../src/app/room-layout-3d/studio-selection";
import { storedDistributionOf } from "../src/app/room-layout-3d/studio-selection-distribution";
import { requestSchema } from "../src/app/api/v1/projects/[id]/drawings/_shared";
import { composeDrawingSet, hashDrawingInputs, type ComposeDrawingSetInput } from "../src/lib/drawings/sheet-composer";
import type { DrawingSheet } from "../src/lib/drawings/sheet-model";
import { RATINGS_AS_ENTERED_NOTE, topologyDevices } from "../src/lib/distribution/topology-bom";
import { TWO_STRING_TWO_BUS } from "../src/lib/distribution/fixtures/two-string-two-bus";
import type { DistributionTopology } from "../src/lib/distribution/topology-schema";
import { computeSLDLayout } from "../src/lib/drawings/sld-layout";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const HTTP_TOO_MANY_REQUESTS = 429;
const BODY_SLICE = 300; const MIN_SLD_RECTS = 12;
const S03_TITLE = "DC Distribution — Single-Line Diagram"; const S04_TITLE = `${S03_TITLE} (continued)`;
const CLAIM_WORDS = /coordinat|complian|fault|short-circuit|prospective/i;
const ENTERED_KA = new Set(["50", "25", "10"]);

type Check = [label: string, ok: boolean, detail?: string];
type SheetsByType = Record<"FLOOR" | "ELEVATION_2D" | "FLOOR3D", DrawingSheet[]>;
interface Envelope {
  result?: { project?: { id?: unknown; name?: unknown; projectCode?: unknown; studioSelection?: unknown }; sheetsByType?: SheetsByType; inputsHash?: unknown };
  error?: { type?: unknown };
}
interface Reply { status: number; json: Envelope | null; text: string }
interface State {
  projectId: string; name: string; projectCode: string | null; sentA: string; hashD: string | null; s03: DrawingSheet | null; s04: DrawingSheet | null;
}

const failed: string[] = []; const sha256 = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");

function report(name: string, title: string, checks: Check[]): void {
  const ok = checks.every(([, pass]) => pass);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  ${title}`);
  for (const [label, pass, detail] of checks) {
    if (!pass) console.log(`        ✗ ${label}${detail ? ` — ${detail.slice(0, BODY_SLICE)}` : ""}`);
  }
  if (!ok) failed.push(name);
}

async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  try { report(name, title, await run()); } catch (err) {
    report(name, title, [["leg threw", false, err instanceof Error ? err.message : String(err)]]);
  }
}

/** One request as the shared E2E user; no retries. */
async function call(label: string, method: string, path: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method, headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, { retries: 0, label: `ebatt-627 ${label}` });
  try {
    return { status: res.status, json: JSON.parse(res.text) as Envelope, text: res.text.slice(0, BODY_SLICE) };
  } catch {
    return { status: res.status, json: null, text: res.text.slice(0, BODY_SLICE) }; // an HTML error page fails on status
  }
}

/** "status <n> — <body>", naming a 429 so a shared-session collision reads as one. */
const got = (r: Reply): string => `status ${r.status}${r.status === HTTP_TOO_MANY_REQUESTS ? " (rate limited: 30 writes/min per user)" : ""} — ${r.text}`;
const projPath = (id: string): string => `/api/v1/projects/${encodeURIComponent(id)}`;
const preparePath = (id: string): string => `${projPath(id)}/drawings/prepare`;

/** The compose input the routes build: the PARSED body plus the project's own name and code. */
const composeInputOf = (body: unknown, st: State): ComposeDrawingSetInput => ({ ...requestSchema.parse(body), projectName: st.name, projectCode: st.projectCode, revisions: [] });

/** The prepare route's sheetsByType with the per-project title-block fields nulled (Sprint 4 normalised()). */
function normalised(s: SheetsByType): Record<string, DrawingSheet[]> {
  const strip = (sheets: DrawingSheet[]): DrawingSheet[] => sheets.map((x) => ({ ...x, titleBlock: { ...x.titleBlock, projectName: null as unknown as string, projectCode: null, docNumber: null } }));
  return { FLOOR: strip(s.FLOOR), ELEVATION_2D: strip(s.ELEVATION_2D), FLOOR3D: strip(s.FLOOR3D) };
}

function commitSha(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "local";
  }
}

function legG(): Check[] {
  return Object.keys(SLD_INPUTS).map((k): Check => {
    const got = sha256(computeSLDLayout(SLD_INPUTS[k]));
    return [`${k} computeSLDLayout sha256 = Sprint 2 golden (inline fixture drift if not)`, got === SLD_GOLDEN_SHA256[k], got];
  });
}

function legCPre(): Check[] {
  return (Object.keys(OLD_SAVE_FORMS) as Array<keyof typeof OLD_SAVE_FORMS>).map((k): Check => {
    const sel = buildStudioSelection(OLD_SAVE_FORMS[k], DEFAULT_CLEARANCES);
    const got = sel === null ? "null selection" : sha256(sel);
    return [`${k} selection sha256 = Sprint 2 pre-change golden (inline fixture drift if not)`, got === OLD_SAVE_SHA256[k], got];
  });
}

type Project = NonNullable<NonNullable<Envelope["result"]>["project"]>;

/** PATCH `sent` as the studioSelection, then the owner GET: [stored selection, checks, the GET's project]. */
async function persist(label: string, st: State, sent: unknown): Promise<[unknown, Check[], Project | undefined]> {
  const patch = await call(label, "PATCH", projPath(st.projectId), { studioSelection: sent });
  const back = await call(label, "GET", projPath(st.projectId));
  return [back.json?.result?.project?.studioSelection, [
    ["PATCH studioSelection → 200", patch.status === 200, got(patch)],
    ["owner GET → 200", back.status === 200, back.status === 200 ? "" : got(back)],
  ], back.json?.result?.project];
}

async function legA(st: State): Promise<Check[]> {
  const sent = buildStudioSelection({ ...INITIAL_FORM, distribution: TWO_STRING_TWO_BUS }, DEFAULT_CLEARANCES);
  if (sent === null || !("distribution" in sent)) return [["buildStudioSelection gives a selection with a topology", false]];
  const create = await call("RA-627a", "POST", "/api/v1/projects", { name: "RA-627 distswmodel" });
  const p = create.json?.result?.project;
  if (create.status !== 201 || typeof p?.id !== "string") return [["POST project → 201 with an id", false, got(create)]];
  st.projectId = p.id;
  const [stored, checks, proj] = await persist("RA-627a", st, sent);
  st.name = typeof proj?.name === "string" ? proj.name : "";
  st.projectCode = typeof proj?.projectCode === "string" ? proj.projectCode : null;
  st.sentA = JSON.stringify(sent);
  return [...checks,
    ["GET is byte-equal to the sent selection", JSON.stringify(stored) === st.sentA, JSON.stringify(stored)],
    ["storedDistributionOf(stored) deep-equals TWO_STRING_TWO_BUS",
      isDeepStrictEqual(storedDistributionOf(stored), TWO_STRING_TWO_BUS), JSON.stringify(storedDistributionOf(stored))],
    ["the GET carries the project name", st.name !== "", JSON.stringify(proj?.name)],
  ];
}

async function legB(st: State): Promise<Check[]> {
  if (!st.sentA) return [["prerequisite (RA-627a's selection)", false]];
  const bad = JSON.parse(st.sentA) as { distribution: DistributionTopology };
  bad.distribution.strings[0].bus = "B9";
  const patch = await call("RA-627b", "PATCH", projPath(st.projectId), { studioSelection: bad });
  const back = await call("RA-627b", "GET", projPath(st.projectId));
  const stored = back.json?.result?.project?.studioSelection;
  const prep = await call("RA-627b", "POST", preparePath(st.projectId), { ...cabinetBody(), distribution: bad.distribution });
  return [
    ["PATCH with a string on bus B9 → 400", patch.status === 400, got(patch)],
    ["GET still returns RA-627a's bytes", back.status === 200 && JSON.stringify(stored) === st.sentA, got(back)],
    ["prepare with that topology → 400 validation_error", prep.status === 400 && prep.json?.error?.type === "validation_error",
      got(prep)],
  ];
}

async function legC(st: State): Promise<Check[]> {
  if (!st.projectId) return [["prerequisite (RA-627a's project)", false]];
  const checks: Check[] = [];
  for (const k of Object.keys(OLD_SAVE_FORMS) as Array<keyof typeof OLD_SAVE_FORMS>) {
    const sent = buildStudioSelection(OLD_SAVE_FORMS[k], DEFAULT_CLEARANCES);
    const [stored, persisted] = await persist(`RA-627c ${k}`, st, sent);
    checks.push(...persisted.map(([l, ok, d]): Check => [`${k}: ${l}`, ok, d]),
      [`${k}: sent sha256 = Sprint 2 golden`, sha256(sent) === OLD_SAVE_SHA256[k], sha256(sent)],
      [`${k}: GET byte-equal, no distribution key`, sent !== null && JSON.stringify(stored) === JSON.stringify(sent)
        && typeof stored === "object" && stored !== null && !("distribution" in stored), JSON.stringify(stored)]);
  }
  return checks;
}

async function prepare(label: string, st: State, body: unknown): Promise<[Reply, SheetsByType | null, string | null]> {
  const r = await call(label, "POST", preparePath(st.projectId), body);
  const hash = r.json?.result?.inputsHash;
  return [r, r.json?.result?.sheetsByType ?? null, typeof hash === "string" ? hash : null];
}

async function legD(st: State): Promise<Check[]> {
  if (!st.projectId) return [["prerequisite (RA-627a's project)", false]];
  const body = { ...cabinetBody(), distribution: TWO_STRING_TWO_BUS };
  const [r, sheets, hash] = await prepare("RA-627d", st, body);
  if (r.status !== 200 || !sheets) return [["prepare with the topology → 200 with sheetsByType", false, got(r)]];
  const floor = sheets.FLOOR;
  const s03 = floor.find((s) => s.sheetNo === "S-03") ?? null;
  const s04 = floor.find((s) => s.sheetNo === "S-04") ?? null;
  st.s03 = s03;
  st.s04 = s04;
  st.hashD = hash;
  const view = s03?.views ?? [];
  const rows = s03?.bom ?? [];
  const sources = rows.slice(1).map((row) => row.cells[4]);
  const expectedSources = rows.slice(1).map((_, i) => (i === 1 ? "Catalogue: test-fuse-nh1" : "Hand entry"));
  const expected = await hashDrawingInputs(composeInputOf(body, st));
  return [
    ["FLOOR has 4 sheets: S-01..S-04", floor.length === 4, JSON.stringify(floor.map((s) => s.sheetNo))],
    ["S-03 has the distribution title", s03?.title === S03_TITLE, JSON.stringify(s03?.title)],
    ["S-03 title block reads NTS", s03?.titleBlock.scaleNotation === "NTS", JSON.stringify(s03?.titleBlock)],
    ["S-04 is S-03's continuation, not to scale, no views", s04?.title === S04_TITLE && s04.titleBlock.scaleNotation === "NTS"
      && (s04.views ?? []).length === 0, JSON.stringify(s04?.title)],
    ["one view, id distribution-sld, ≥ 12 rects, viewport set", view.length === 1 && view[0].id === "distribution-sld"
      && view[0].rects.length >= MIN_SLD_RECTS && view[0].viewport !== undefined,
      JSON.stringify(view.map((v) => [v.id, v.rects.length, v.viewport]))],
    ["11 schedule rows; Ref column = topologyDevices order", rows.length === 11 && isDeepStrictEqual(
      rows.slice(1).map((row) => row.cells[0]), topologyDevices(TWO_STRING_TWO_BUS).map((d) => d.ref)),
      JSON.stringify(rows.map((row) => row.cells[0]))],
    ["Source: Catalogue for S1's fuse, Hand entry otherwise", rows.length === 11
      && isDeepStrictEqual(sources, expectedSources), JSON.stringify(sources)],
    ["inputsHash = in-process hashDrawingInputs(parsed body + project name/code)", hash === expected, `${hash} vs ${expected}`],
  ];
}

async function legE(st: State): Promise<Check[]> {
  const s = st.s03;
  if (!s) return [["prerequisite (RA-627d's S-03)", false]];
  const notes = [...s.notes, ...(st.s04?.notes ?? [])];
  const strings = [
    s.title,
    st.s04?.title ?? "",
    ...Object.values(s.titleBlock).filter((v): v is string => typeof v === "string"),
    ...(s.views[0]?.labels ?? []).map((l) => l.text),
    ...(s.bom ?? []).flatMap((r) => r.cells),
    ...notes,
  ];
  const claims = strings.filter((t) => CLAIM_WORDS.test(t));
  const ka = strings.flatMap((t) => [...t.matchAll(/(\d+(?:\.\d+)?)\s*kA/g)].map((m) => m[1]));
  return [
    ["no coordination / compliance / fault claim", claims.length === 0, JSON.stringify(claims)],
    ["≥ 1 kA figure, each an entered 50, 25 or 10", ka.length > 0 && ka.every((v) => ENTERED_KA.has(v)), JSON.stringify(ka)],
    ["S-03 plus S-04 notes carry RATINGS_AS_ENTERED_NOTE", notes.includes(RATINGS_AS_ENTERED_NOTE), JSON.stringify(notes)],
  ];
}

async function legF(st: State): Promise<Check[]> {
  if (!st.projectId) return [["prerequisite (RA-627a's project)", false]];
  const body = cabinetBody();
  const [r, sheets, hash] = await prepare("RA-627f", st, body);
  if (r.status !== 200 || !sheets) return [["prepare without a topology → 200 with sheetsByType", false, got(r)]];
  const input = composeInputOf(body, st);
  const out = sha256(normalised(sheets));
  const expected = await hashDrawingInputs(input);
  let diff = out;
  if (out !== CABINET_OUTPUT_SHA256) { // per-sheet diff against in-process compose, to name the sheet that moved
    const c = composeDrawingSet(input);
    const local = normalised({ FLOOR: c.floor, ELEVATION_2D: c.elevation, FLOOR3D: c.floor3d });
    const remote = normalised(sheets);
    diff = `${out}; differing sheets: ${JSON.stringify(Object.keys(local).flatMap((k) => local[k]
      .map((s, i) => (sha256(s) === sha256(remote[k]?.[i]) ? null : `${k}[${i}] ${s.sheetNo}`)).filter(Boolean)))}`;
  }
  return [
    ["FLOOR has 2 sheets", sheets.FLOOR.length === 2, JSON.stringify(sheets.FLOOR.map((s) => s.sheetNo))],
    ["normalised sheetsByType sha256 = Sprint 4 pre-change golden", out === CABINET_OUTPUT_SHA256, diff],
    ["inputsHash = in-process hashDrawingInputs", hash === expected, `${hash} vs ${expected}`],
    ["inputsHash differs from RA-627d's", hash !== null && st.hashD !== null && hash !== st.hashD, `${hash} vs ${st.hashD}`],
  ];
}

async function main(): Promise<void> {
  report("RA-627g", `IEEE 485 SLD unchanged (in-process @ ${commitSha()})`, legG());
  report("RA-627c", "old saves keep their bytes (in-process sha pre-check)", legCPre());
  const st: State = { projectId: "", name: "", projectCode: null, sentA: "", hashD: null, s03: null, s04: null };
  if (!SESSION) {
    for (const l of ["RA-627a", "RA-627b", "RA-627c", "RA-627d", "RA-627e", "RA-627f"]) {
      report(l, "Worker leg", [["E2E_SESSION_COOKIE is set (scripts/seed-runtime-acceptance-e2e.ts)", false]]);
    }
  } else {
    await leg("RA-627a", "topology persists byte-equal through PATCH/GET", () => legA(st));
    await leg("RA-627b", "an invalid topology is 400 on PATCH and prepare", () => legB(st));
    await leg("RA-627c", "old saves keep their bytes on the Worker", () => legC(st));
    await leg("RA-627d", "prepare with a topology adds FLOOR S-03", () => legD(st));
    await leg("RA-627e", "S-03 makes no rating claim it did not take as entered", () => legE(st));
    await leg("RA-627f", "prepare without a topology keeps the pre-change output", () => legF(st));
  }
  console.log(failed.length === 0 ? "\nAll RA-627 legs passed." : `\nFailed: ${failed.join(", ")}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

void main();

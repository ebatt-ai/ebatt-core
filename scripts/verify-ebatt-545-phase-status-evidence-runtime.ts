/**
 * EBATT-545 §8.A.1 Runtime Acceptance — phase status derived from D5 evidence on a REAL
 * Workers preview with local D1 and R2, not a vitest mock (#1136).
 *
 * WHY THIS PROBE EXISTS. The unit suites run `deriveStageStatuses` on hand-built records and
 * `getProjectContext` against a mocked `first()`. Neither proves that the one-statement evidence
 * SELECT (project row + doc_register / quote_requests / design_packages subqueries) runs on
 * workerd D1, that the project page's E1–E6 pills render the derived map server-side, or that
 * a client-sent `stageStatuses` map is not what GET reads back. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-545<x>` / `FAIL  RA-545<x>` with exactly
 * TWO spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises
 * the floor, so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness: every leg prints FAIL
 * and the probe exits 1. A leg whose prerequisite failed prints FAIL naming it.
 *
 * ISOLATION. The probe creates its OWN project (RA-545a) and does not delete it: CI starts from
 * a fresh D1 (EBATT-540 precedent). Evidence rows outside project_contexts (RA-545g–i) are
 * inserted into the preview's LOCAL D1 with `wrangler d1 execute --local`; every interpolated id
 * is one the API returned, checked against `^[A-Za-z0-9-]{1,64}$` by `sqlId`.
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0` and no `Origin` header. Rate budget:
 * 5 PATCHes, 1 requirements POST, 1 doc-register upload.
 *
 * SPRINT 2 LEGS. RA-545j/k read local D1 to prove what is (not) stored: no status map after a
 * statuses PATCH, and the layout basis stamped by a layout PATCH. RA-545l/m prove the derived
 * `stale` round trip: a sizing change after the layout, then a layout re-save that clears it.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-545-phase-status-evidence-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { d1, sqlId, SAFE_ID, storedStatusMap, layoutBasisMatchesPair } from "./lib/ebatt-545-local-d1";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;
type Pills = Record<string, string>;

const LEGS: Array<[string, string]> = [
  ["RA-545a", "owner creates its own project (201 with an id)"],
  ["RA-545b", "PATCH the #1136 IEEE-save shape plus stageStatuses 1..10 complete; GET derives exactly {3:touched,4:complete}"],
  ["RA-545j", "local D1 after the statuses PATCH: stage_statuses_json is '{}' (nothing stored)"],
  ["RA-545c", "project page pills: E1 not-started, E2 in-progress, E3-E6 not-started"],
  ["RA-545d", "PATCH placements + room dimensions: stage 9 touched, E4 pill in-progress (layout without drawings)"],
  ["RA-545k", "local D1 after the layout PATCH: layout_basis_json equals the current (ieee485, battery) pair"],
  ["RA-545e", "PATCH drawingSet: stage 9 complete, E4 pill complete"],
  ["RA-545f", "POST requirements (source user): stages 1 touched / 2 complete, E1 pill in-progress"],
  ["RA-545g", "local D1 SPECIFICATION doc_register row: stages 1 and 2 complete, E1 pill complete"],
  ["RA-545h", "local D1 sent RFQ + COMPLETE design package: stages 7, 8, 10 complete, E5 and E6 pills complete"],
  ["RA-545l", "PATCH a new ieee485Result after the layout: stage 9 stale, E4 pill stale (studio re-sync banner source)"],
  ["RA-545m", "re-save the layout (studio re-sync): stage 9 complete, E4 pill complete"],
  ["RA-545i", "FLOOR upload runs the emit path on workerd (stage >= 9); GET stageStatuses unchanged by it"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** Runs one leg; a throw (probeFetch timeout, wrangler error) becomes that leg's FAIL. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<boolean> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
    return ok;
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

const cookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

async function call(
  label: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers: { "content-type": "application/json", cookie: cookie() },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { retries: 0, label: `ebatt-545 ${label}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
}

const projPath = (id: string): string => `/api/v1/projects/${id}`;
const ok2xx = (status: number): boolean => status >= 200 && status < 300;

/** The derived stage map from GET /api/v1/projects/P; throws on a non-200. */
async function statuses(label: string, P: string): Promise<Json> {
  const res = await call(label, "GET", projPath(P));
  const map = res.json?.result?.project?.stageStatuses;
  if (res.status !== 200 || typeof map !== "object" || map === null) {
    throw new Error(`GET project got ${res.status} — ${res.text}`);
  }
  return map as Json;
}

/** E1–E6 pill statuses from the SSR'd project page (PhaseStatusPill.tsx: href before data-status). */
async function pills(label: string, P: string): Promise<Pills> {
  const res = await probeFetch(
    `${BASE_URL}/projects/${P}`,
    { method: "GET", redirect: "manual", headers: { cookie: cookie() } },
    { retries: 0, label: `ebatt-545 ${label} page` },
  );
  if (res.status !== 200) {
    throw new Error(`GET /projects/P got ${res.status} (location ${res.headers.get("location")})`);
  }
  const found: Pills = {};
  for (const phase of ["E1", "E2", "E3", "E4", "E5", "E6"]) {
    const m = new RegExp(`href="#phase-${phase}"[^>]*data-status="([a-z-]+)"`).exec(res.text);
    found[phase] = m?.[1] ?? "<absent>";
  }
  return found;
}

/** True when every expected key holds its value; other keys are not checked. */
function holds(actual: Json, expected: Record<string, string>): boolean {
  return Object.entries(expected).every(([k, v]) => actual[k] === v);
}

const show = (map: Json, pill: Pills): string =>
  `stageStatuses ${JSON.stringify(map)}, pills ${JSON.stringify(pill)}`;

/** A doc_register row for P, tenant and owner copied from the project row (spec §8.A.1 RA-545g). */
function insertDoc(id: string, P: string, docNumber: string, docType: string): void {
  d1(`INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, user_id)
      SELECT ${sqlId(id)}, tenant_id, id, '${docNumber}', 'RA-545 ${docType}', '${docType}', user_id
      FROM project_contexts WHERE id = ${sqlId(P)}`);
}

/** A minimal one-page PDF as multipart `file` plus `projectId` (upload/route.ts fields). */
function pdfForm(P: string): FormData {
  const pdfBytes = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
  const fd = new FormData();
  fd.set("file", new Blob([pdfBytes], { type: "application/pdf" }), "ra545-floor.pdf");
  fd.set("projectId", P);
  return fd;
}

const ALL_COMPLETE = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [String(i + 1), "complete"]));
// RA-545d's layout; RA-545m re-saves it as the studio's re-sync does.
const PLACEMENTS = [{ rackId: "ra545-r1", x: 0.5, y: 0.5 }];

/** PATCH P, then check stage 9 in the derived map and the E4 pill. */
async function e4Leg(P: string, id: string, body: Json, stage9: string, e4: string): Promise<[boolean, string]> {
  const res = await call(id, "PATCH", projPath(P), body);
  if (!ok2xx(res.status)) return [false, `PATCH got ${res.status} — ${res.text}`];
  const map = await statuses(id, P);
  const pill = await pills(id, P);
  return [map["9"] === stage9 && pill.E4 === e4, show(map, pill)];
}

async function runStatusLegs(P: string): Promise<void> {
  await leg("RA-545b", async () => {
    const res = await call("RA-545b", "PATCH", projPath(P), {
      application: "substation",
      systemVoltageV: 108,
      chemistryPreference: "VRLA",
      ieee485Result: { requiredCellCapacity: 320, cellsInSeries: 54 },
      stageStatuses: ALL_COMPLETE,
    });
    if (!ok2xx(res.status)) return [false, `PATCH got ${res.status} — ${res.text}`];
    const map = await statuses("RA-545b", P);
    return [isDeepStrictEqual(map, { "3": "touched", "4": "complete" }), `stageStatuses ${JSON.stringify(map)}`];
  });

  await leg("RA-545j", async () => {
    const stored = storedStatusMap(P);
    return [stored === "{}", `stored stage_statuses_json ${JSON.stringify(stored)}`];
  });

  await leg("RA-545c", async () => {
    const pill = await pills("RA-545c", P);
    const want = { E1: "not-started", E2: "in-progress", E3: "not-started", E4: "not-started", E5: "not-started", E6: "not-started" };
    return [isDeepStrictEqual(pill, want), `pills ${JSON.stringify(pill)}`];
  });

  await leg("RA-545d", () => e4Leg(P, "RA-545d", {
    cabinetPlacements: PLACEMENTS,
    roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
  }, "touched", "in-progress"));
  await leg("RA-545k", async () => {
    const { same, basis } = layoutBasisMatchesPair(P);
    return [same && basis !== null, `same ${same}, layout_basis_json ${JSON.stringify(basis)}`];
  });
  await leg("RA-545e", () => e4Leg(P, "RA-545e", {
    drawingSet: {
      floorDocId: "ra545-f", elevationDocId: "ra545-e", floor3dDocId: "ra545-3",
      generatedAt: "2026-09-30", inputsHash: "ra545-hash",
    },
  }, "complete", "complete"));

  await leg("RA-545f", async () => {
    const res = await call("RA-545f", "POST", `${projPath(P)}/requirements`, {
      values: { systemVoltageV: 108, backupTimeMinutes: 480 },
      source: "user",
    });
    if (!ok2xx(res.status)) return [false, `POST requirements got ${res.status} — ${res.text}`];
    const map = await statuses("RA-545f", P);
    const pill = await pills("RA-545f", P);
    return [holds(map, { "1": "touched", "2": "complete" }) && pill.E1 === "in-progress", show(map, pill)];
  });
}

async function runEvidenceLegs(P: string): Promise<void> {
  const P8 = P.slice(0, 8);

  await leg("RA-545g", async () => {
    insertDoc(`ra545-spec-${P8}`, P, "RA545-SPEC-001", "SPECIFICATION");
    const map = await statuses("RA-545g", P);
    const pill = await pills("RA-545g", P);
    return [holds(map, { "1": "complete", "2": "complete" }) && pill.E1 === "complete", show(map, pill)];
  });

  await leg("RA-545h", async () => {
    const owner = String(d1(`SELECT user_id FROM project_contexts WHERE id = ${sqlId(P)}`)[0]?.user_id ?? "");
    d1([
      `INSERT INTO quote_requests (id, user_id, title, source_type, status, sent_at, project_id)
       VALUES (${sqlId(`ra545-q-${P8}`)}, ${sqlId(owner)}, 'RA-545 RFQ', 'manual', 'submitted', unixepoch(), ${sqlId(P)})`,
      `INSERT INTO design_packages (id, project_id, package_type, status, created_by)
       VALUES (${sqlId(`ra545-pkg-${P8}`)}, ${sqlId(P)}, 'TECHNICAL_DOCS', 'COMPLETE', ${sqlId(owner)})`,
    ].join("; "));
    const map = await statuses("RA-545h", P);
    const pill = await pills("RA-545h", P);
    const ok = holds(map, { "7": "complete", "8": "complete", "10": "complete" })
      && pill.E5 === "complete" && pill.E6 === "complete";
    return [ok, show(map, pill)];
  });

  await leg("RA-545l", () => e4Leg(P, "RA-545l", {
    ieee485Result: { requiredCellCapacity: 400, cellsInSeries: 54 },
  }, "stale", "stale"));
  await leg("RA-545m", () => e4Leg(P, "RA-545m", { cabinetPlacements: PLACEMENTS }, "complete", "complete"));

  await leg("RA-545i", async () => {
    const docId = `ra545-floor-${P8}`;
    insertDoc(docId, P, "RA545-FLOOR-001", "FLOOR");
    const before = await statuses("RA-545i before", P);
    const res = await probeFetch(
      `${BASE_URL}/api/v1/doc-register/${docId}/upload`,
      { method: "POST", headers: { cookie: cookie() }, body: pdfForm(P) },
      { retries: 0, label: "ebatt-545 RA-545i upload" },
    );
    if (!ok2xx(res.status)) return [false, `upload got ${res.status} — ${res.text.slice(0, 300)}`];
    const stage = Number(d1(`SELECT stage FROM project_contexts WHERE id = ${sqlId(P)}`)[0]?.stage ?? NaN);
    const after = await statuses("RA-545i after", P);
    return [stage >= 9 && isDeepStrictEqual(after, before),
      `D1 stage ${stage}, before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`];
  });
}

async function run(): Promise<void> {
  let P = "";
  await leg("RA-545a", async () => {
    const res = await call("RA-545a", "POST", "/api/v1/projects", { name: `RA-545 phase status ${new Date().toISOString()}` });
    const p = res.json?.result?.project;
    P = typeof p?.id === "string" && SAFE_ID.test(p.id) ? p.id : "";
    return [res.status === 201 && P !== "", `got ${res.status} — ${res.text}`];
  });
  if (!P) {
    for (const [id] of LEGS.slice(1)) check(id, false, "prerequisite RA-545a failed");
    return;
  }
  console.log(`INFO  probe project ${P}`);
  await runStatusLegs(P);
  await runEvidenceLegs(P);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-545 phase status derived from evidence against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await run();
  }
  const total = passed + failures.length;
  console.log(`RA-545: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-545 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});

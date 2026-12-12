/**
 * EBATT-551 §8.A Runtime Acceptance — the design-package withdrawal (PRD D4) on a REAL Workers
 * preview with local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. The unit suites render NextStepHint and AssemblePackageButton in jsdom
 * with hand-built props and a hand-dispatched `hashchange`. They cannot show that the project
 * page, server-rendered on workerd from a project whose D5 evidence completes E1–E5, links its
 * E6 next-step CTA to the Assemble button it renders (`#assemble-project-package`) rather than
 * to the withdrawn `/ai-assistant?…&intent=design-package`. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge. RA-551d proves the
 * SSR'd E6 fold, checklist and packages card carry no link to the withdrawn intent.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-551<x>` / `FAIL  RA-551<x>` with exactly
 * TWO spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises
 * the floor, so no `.github/ra-floor.json` edit accompanies this probe. `LEGS` is the final set:
 * Sprint 1: RA-551a–c; Sprint 2: RA-551d; Sprints 3–6: RA-551e–i, in
 * scripts/lib/ebatt-551-assistant-legs.ts (RA-551e–g and RA-551i) and
 * scripts/lib/ebatt-551-registry-legs.ts (RA-551h).
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness: every leg prints FAIL
 * and the probe exits 1. A leg whose prerequisite failed prints FAIL naming it. The browser legs
 * (RA-551B1–B3, `WITHDRAW_BROWSER=1`, scripts/lib/ebatt-551-withdrawal-legs.ts) print a NOTE
 * and no PASS line when the flag is unset; with the flag, a missing Chromium FAILs them.
 *
 * ISOLATION. The probe creates its OWN project (RA-551a) and deletes nothing: CI starts from a
 * fresh D1 (EBATT-540 precedent). Evidence rows outside project_contexts (RA-551b step 5) are
 * inserted into the preview's LOCAL D1 with `wrangler d1 execute --local`; every interpolated id
 * is one the API returned, checked against `^[A-Za-z0-9-]{1,64}$` by `sqlId`. No design package
 * is inserted: that would complete E6 and hide the next-step hint under test.
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0` and no `Origin` header. Rate budget:
 * 3 PATCHes, 2 POSTs, 2 page GETs, 2 assistant page GETs + their chunk GETs, 1 chat POST (inside
 * the 30/min/user PATCH limit).
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-551-design-package-withdrawal-runtime
 *        (add WITHDRAW_BROWSER=1, and PW_CHANNEL=chrome without bundled Chromium, for B1–B3)
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { d1, sqlId, SAFE_ID } from "./lib/ebatt-545-local-d1";
import { ASSEMBLE_PACKAGE_ANCHOR } from "../src/lib/project-workspace/phase-model";
import { BROWSER_LEGS, browserLegs } from "./lib/ebatt-551-withdrawal-legs";
import { ASSISTANT_LEGS, assistantLegs } from "./lib/ebatt-551-assistant-legs";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.WITHDRAW_BROWSER === "1";

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-551a", "owner creates its own project (201 with an id)"],
  ["RA-551b", "seed D5 evidence for E1-E5 (3 PATCHes, requirements POST, local-D1 spec doc + sent RFQ): stageStatuses exactly {1..9: complete}"],
  ["RA-551c", "project page: E6 next-step CTA 'Assemble package' links to /projects/P#assemble-project-package; one Assemble button; no dialog"],
  ["RA-551d", "project page: no link to the withdrawn design-package intent, no compile CTA, compile rows carry no action (ieee485 row does), packages card empty state has no assistant link"],
  ...ASSISTANT_LEGS,
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = [...LEGS, ...BROWSER_LEGS].find(([id]) => id === leg)?.[1] ?? "";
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
    { retries: 0, label: `ebatt-551 ${label}` },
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

const ALL_BUT_E6 = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i + 1), "complete"]));

/** The D5 seed calls of RA-551b, in order: the layout PATCH follows the sizing + battery PATCH. */
function seedCalls(P: string): Array<[string, string, string, Json]> {
  return [
    ["sizing+battery PATCH", "PATCH", projPath(P), {
      ieee485Result: { requiredCellCapacity: 320, cellsInSeries: 54 },
      h2VentResult: { hydrogenProduction: 0.5, ventilationFlow: 120, airChangesPerHour: 2 },
      selectedBattery: { batteryId: "ra551-bat-1", userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null },
    }],
    ["layout PATCH", "PATCH", projPath(P), {
      cabinetPlacements: [{ rackId: "ra551-r1", x: 0.5, y: 0.5 }],
      roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
    }],
    ["drawings PATCH", "PATCH", projPath(P), {
      drawingSet: {
        floorDocId: "ra551-f", elevationDocId: "ra551-e", floor3dDocId: "ra551-3",
        generatedAt: "2026-10-01", inputsHash: "ra551-hash",
      },
    }],
    ["requirements POST", "POST", `${projPath(P)}/requirements`, {
      values: { systemVoltageV: 108, backupTimeMinutes: 480 },
      source: "user",
    }],
  ];
}

/** One SPECIFICATION doc_register row and one sent RFQ for P (the RA-545g/h statements, no package). */
function seedLocalEvidence(P: string): void {
  const P8 = P.slice(0, 8);
  const owner = String(d1(`SELECT user_id FROM project_contexts WHERE id = ${sqlId(P)}`)[0]?.user_id ?? "");
  d1([
    `INSERT INTO doc_register (id, tenant_id, project_id, doc_number, title, doc_type, user_id)
     SELECT ${sqlId(`ra551-spec-${P8}`)}, tenant_id, id, 'RA551-SPEC-001', 'RA-551 SPECIFICATION', 'SPECIFICATION', user_id
     FROM project_contexts WHERE id = ${sqlId(P)}`,
    `INSERT INTO quote_requests (id, user_id, title, source_type, status, sent_at, project_id)
     VALUES (${sqlId(`ra551-q-${P8}`)}, ${sqlId(owner)}, 'RA-551 RFQ', 'manual', 'submitted', unixepoch(), ${sqlId(P)})`,
  ].join("; "));
}

async function seedLeg(P: string): Promise<[boolean, string]> {
  for (const [label, method, path, body] of seedCalls(P)) {
    const res = await call(`RA-551b ${label}`, method, path, body);
    if (!ok2xx(res.status)) return [false, `${label} got ${res.status} — ${res.text}`];
  }
  seedLocalEvidence(P);
  const res = await call("RA-551b GET", "GET", projPath(P));
  const map = res.json?.result?.project?.stageStatuses;
  if (res.status !== 200) return [false, `GET project got ${res.status} — ${res.text}`];
  return [isDeepStrictEqual(map, ALL_BUT_E6), `stageStatuses ${JSON.stringify(map)}`];
}

/** Every opening tag carrying `attr="value"`, wherever the attribute sits in the tag. */
function openingTags(html: string, tag: string, attr: string, value: string): string[] {
  return [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>`, "g"))]
    .map((m) => m[0])
    .filter((t) => t.includes(` ${attr}="${value}"`));
}

const attrOf = (tag: string, name: string): string | null =>
  new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

/** The one GET /projects/P that RA-551c and RA-551d share; a throw becomes status 0. */
interface Page { status: number; html: string; note: string }

async function fetchProjectPage(P: string): Promise<Page> {
  try {
    const res = await probeFetch(
      `${BASE_URL}/projects/${P}`,
      { method: "GET", redirect: "manual", headers: { cookie: cookie() } },
      { retries: 0, label: "ebatt-551 RA-551c/d page" },
    );
    return { status: res.status, html: res.text, note: `location ${res.headers.get("location")}` };
  } catch (error) {
    return { status: 0, html: "", note: `threw: ${error instanceof Error ? error.message : String(error)}` };
  }
}

async function pageLeg(page: Page, P: string): Promise<[boolean, string]> {
  if (page.status !== 200) return [false, `GET /projects/P got ${page.status} (${page.note})`];
  const html = page.html;
  const hints = openingTags(html, "div", "data-testid", "next-step-hint");
  const phase = hints.length === 1 ? attrOf(hints[0], "data-phase") : null;
  const ctas = [...html.matchAll(/<a\b[^>]*\sdata-testid="next-step-cta"[^>]*>([\s\S]*?)<\/a>/g)];
  const cta = ctas.length === 1 ? ctas[0] : null;
  const href = cta ? attrOf(cta[0], "href") : null;
  const text = cta ? cta[1].trim() : null;
  const buttons = (html.match(new RegExp(`<button[^>]*id="${ASSEMBLE_PACKAGE_ANCHOR}"`, "g")) ?? []).length;
  const dialog = html.includes('role="dialog"');
  const wantHref = `/projects/${P}#${ASSEMBLE_PACKAGE_ANCHOR}`;
  const ok = phase === "E6" && href === wantHref && text === "Assemble package" && buttons === 1 && !dialog;
  return [ok, `hints ${hints.length} (data-phase ${phase}), CTAs ${ctas.length} (href ${JSON.stringify(href)}, `
    + `text ${JSON.stringify(text)}), Assemble buttons ${buttons}, role="dialog" ${dialog}`];
}

/** Opening `<tag … attr="value">` (exactly one) up to the next `</tag>`, or null. */
function slice(html: string, tag: string, attr: string, value: string): string | null {
  const tags = openingTags(html, tag, attr, value);
  if (tags.length !== 1) return null;
  const start = html.indexOf(tags[0]);
  const end = html.indexOf(`</${tag}>`, start);
  return end === -1 ? null : html.slice(start, end);
}

const COMPILE_SLOTS = ["install_maint", "sds", "certs"];

/** RA-551d over RA-551c's HTML: every sub-check has a positive control, so none passes vacuously. */
function linkLeg(page: Page): [boolean, string] {
  if (page.status !== 200) return [false, "prerequisite: GET /projects/P did not return 200 (see RA-551c)"];
  const html = page.html;
  const at = html.indexOf("intent=design-package");
  const cta = html.includes('data-testid="package-compile-cta"');
  const rows = COMPILE_SLOTS.map((key) => [key, slice(html, "li", "data-slot", key)] as const);
  const rowsOk = rows.every(([, li]) => li !== null && !li.includes("package-row-action"));
  const control = slice(html, "li", "data-slot", "ieee485");
  const card = slice(html, "section", "data-testid", "packages-index-card");
  const cardOk = card !== null && !card.includes('href="/ai-assistant');
  const ok = at === -1 && !cta && rowsOk && control?.includes("package-row-action") === true && cardOk;
  const rowDetail = rows.map(([key, li]) => `${key} ${li === null ? "not found" : `action ${li.includes("package-row-action")}`}`);
  return [ok, `intent=design-package ${at === -1 ? "absent" : `at ${at}: ${JSON.stringify(html.slice(Math.max(0, at - 60), at + 60))}`}, `
    + `package-compile-cta ${cta}, rows [${rowDetail.join(", ")}], control ieee485 `
    + `${control === null ? "row not found" : `action ${control.includes("package-row-action")}`}, packages-index-card `
    + `${card === null ? "not in SSR HTML" : `/ai-assistant link ${card.includes('href="/ai-assistant')}`}`];
}

/** RA-551B1–B3 under WITHDRAW_BROWSER=1; otherwise a NOTE and no PASS line. */
async function runBrowserLegs(P: string, seeded: boolean): Promise<void> {
  if (!BROWSER) {
    console.log("NOTE  RA-551B1-B3 not run (set WITHDRAW_BROWSER=1) — NOT EXERCISED");
    return;
  }
  await browserLegs({
    baseUrl: BASE_URL, session: SESSION, cookieName: SESSION_CONFIG.COOKIE_NAME,
    projectId: P, seeded, check, leg,
  });
}

async function run(): Promise<void> {
  let P = "";
  await leg("RA-551a", async () => {
    const res = await call("RA-551a", "POST", "/api/v1/projects", { name: `RA-551 P ${new Date().toISOString()}` });
    const p = res.json?.result?.project;
    P = typeof p?.id === "string" && SAFE_ID.test(p.id) ? p.id : "";
    return [res.status === 201 && P !== "", `got ${res.status} — ${res.text}`];
  });
  if (!P) {
    for (const [id] of LEGS.slice(1)) check(id, false, "prerequisite RA-551a failed");
    await runBrowserLegs(P, false);
    return;
  }
  console.log(`INFO  probe project ${P}`);
  const seeded = await leg("RA-551b", () => seedLeg(P));
  // RA-551d reads the same HTML: it depends on the fetch returning 200, not on RA-551c passing.
  const page = await fetchProjectPage(P);
  await leg("RA-551c", () => pageLeg(page, P));
  await leg("RA-551d", async () => linkLeg(page));
  await assistantLegs({ baseUrl: BASE_URL, cookie: cookie(), projectId: P, leg, check });
  await runBrowserLegs(P, seeded);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-551 design-package withdrawal against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
    if (BROWSER) for (const [id] of BROWSER_LEGS) check(id, false, detail);
    else console.log("NOTE  RA-551B1-B3 not run (set WITHDRAW_BROWSER=1) — NOT EXERCISED");
  } else {
    await run();
  }
  const total = passed + failures.length;
  console.log(`RA-551: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-551 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});

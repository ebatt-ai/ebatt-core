/**
 * EBATT-556 §8.A Runtime Acceptance — the saveProjectRequirements / selectProjectBattery
 * cards (#1236), on a REAL Workers preview with local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. The jsdom suite (`project-write-cards.test.tsx`) builds the card's
 * input with the real renderer in process. It cannot show that the EDGE-written project gives
 * the same label/value rows, that a stored tool turn rehydrates through the real
 * `GET /api/v1/ai/threads/active` as `output-available`, or that `/ai-assistant` still renders
 * on the Worker with the new card modules in its client graph (the drawings-500 class,
 * `.claude/rules/quality-gates.md`: green under mocks, broken at the edge).
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1310-…` runs this in CI):
 *   RA-556a  the owner creates project A (201 with an id).
 *   RA-556b  POST A/requirements { 108 V, 480 min, 20 years } → 200, `saved` in REQUIREMENT_FIELDS order.
 *   RA-556c  heldLabel/recordLineValue over renderProjectRecord(buildProjectRecord(edge project))
 *            give the card's rows: System voltage 108 V DC, Backup time 480 min, Design life 20 years.
 *   RA-556d  a seeded saveProjectRequirements + selectProjectBattery + listProjectFacts +
 *            createTransmittal turn on A's thread comes back from threads/active, and the resume
 *            builder rebuilds all four parts output-available with the seeded outputs intact
 *            (listProjectFacts has no card of its own, so it renders through GenericCard;
 *            createTransmittal renders as a write receipt).
 *   RA-556e  GET /ai-assistant?projectId=A → 200 (not 5xx).
 *
 * WRITECARDS_BROWSER=1 (Tester-run; the CI job has no Chromium). After the default legs, opens
 * /ai-assistant?projectId=A signed in with Playwright:
 *   RA-556B1 saved-requirements-card-shell shows the three rows; no visible `"saved"` on the page.
 *   RA-556B2 selected-battery-card-shell shows "Battery saved to project" and "= 18 units".
 *   RA-556B3 generic-card-shell (listProjectFacts) shows "DONE" and "Done."; its raw JSON is not
 *            visible until "Show raw result" is clicked, then is visible and contains "facts".
 *   RA-556B4 write-receipt-card-shell (createTransmittal) shows "Transmittal issued" and "IFR".
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * NOT PROVEN HERE: a live model choosing to call saveProjectRequirements (billed,
 * non-deterministic), and production rendering of the owner's real thread (operator step).
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-556<x>` / `FAIL  RA-556<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises the
 * floor, so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness: every leg prints FAIL and
 * the probe exits 1. A leg whose prerequisite failed prints FAIL naming that prerequisite.
 *
 * ISOLATION. Creates its OWN project. The seeded ai_threads / ai_messages rows use fixed ids in
 * the 556e0000-… namespace; they are deleted before seeding (a re-run) and in a `finally`.
 * Project A stays: CI starts from a fresh D1 (549 precedent).
 *
 * IMPORTS ARE .ts ONLY (tsconfig `"jsx": "preserve"`): card rendering is proven in a browser.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-556-write-cards-runtime
 *        WRITECARDS_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-556-write-cards-runtime
 */
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { buildProjectRecord, heldLabel, recordLineValue, renderProjectRecord } from "../src/lib/ai/project-record";
import { assistantRowParts, indexToolResults } from "../src/lib/ai/chat-turn-parts";
import type { AiMessageRow } from "../src/lib/ai/chat-store";
import type { ProjectContext } from "../src/lib/project-context/types";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

/** Local D1 target: the stable `DB` binding, NOT the database_name. EBATT-344. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.WRITECARDS_BROWSER === "1";
const SEED_HINT = "run npx tsx scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";

const HTTP_CREATED = 201;
const HTTP_OK = 200;
const CARD_TIMEOUT_MS = 20_000;
const DETAIL_CHARS = 600;

/** UUID namespace 556e0000-… (unused elsewhere). */
const F = {
  threadId: "556e0000-0000-4000-8000-000000000001",
  userRowId: "556e0000-0000-4000-8000-000000000011",
  assistantRowId: "556e0000-0000-4000-8000-000000000012",
  saveToolRowId: "556e0000-0000-4000-8000-000000000013",
  selectToolRowId: "556e0000-0000-4000-8000-000000000014",
  factsToolRowId: "556e0000-0000-4000-8000-000000000015",
  transmittalToolRowId: "556e0000-0000-4000-8000-000000000016",
  saveCallId: "556e-call-save",
  selectCallId: "556e-call-select",
  factsCallId: "556e-call-facts",
  transmittalCallId: "556e-call-transmittal",
} as const;

const REQUIREMENTS = { systemVoltageV: 108, backupTimeMinutes: 480, designLifeYears: 20 };
const EXPECTED_SAVED = ["systemVoltageV", "backupTimeMinutes", "designLifeYears"];
const EXPECTED_ROWS = [["System voltage", "108 V DC"], ["Backup time", "480 min"], ["Design life", "20 years"]];
/** No `"saved"` in any seeded prose (plan D-5: B1 asserts the page shows none). */
const PROSE = "Recording the stated requirements.";
const BATTERY_LINE =
  "EBATT-556 Probe Co P-1 (VRLA, 12 V, 100 Ah per unit), 9 in series × 2 parallel strings = 18 units";
const SELECT_OUTPUT = { saved: true, selectedBattery: BATTERY_LINE };
/** A card-less tool's result (SPEC §8.A RA-556d). No `"saved"` key, so B1's check stays meaningful after B3. */
const FACTS_OUTPUT = { count: 1, facts: [{ key: "probe", value: "EBATT-556" }] };
/** A write-receipt tool's result (SPEC §8.A RA-556d, Sprint 3). No `"saved"` key either. */
const TRANSMITTAL_OUTPUT = { transmittalId: "EBATT-556-T1", itemCount: 2, recipientCount: 1, purposeCode: "IFR" };

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const DEFAULT_LEGS: Array<[string, string]> = [
  ["RA-556a", "owner creates project A (201 with an id)"],
  ["RA-556b", "POST A/requirements → 200, saved in REQUIREMENT_FIELDS order"],
  ["RA-556c", "heldLabel/recordLineValue over the edge-written record give the card's rows"],
  ["RA-556d", "seeded save/select/listProjectFacts/createTransmittal turn rehydrates via threads/active as output-available, outputs intact"],
  ["RA-556e", "GET /ai-assistant?projectId=A → 200 (not 5xx)"],
];
const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-556B1", "saved-requirements-card-shell lists the three saved rows; no visible \"saved\" on the page"],
  ["RA-556B2", "selected-battery-card-shell shows 'Battery saved to project' and '= 18 units'"],
  ["RA-556B3", "generic-card-shell shows DONE; raw JSON hidden until 'Show raw result' is clicked"],
  ["RA-556B4", "write-receipt-card-shell shows 'Transmittal issued' and 'IFR'"],
];
const LEGS = BROWSER ? [...DEFAULT_LEGS, ...BROWSER_LEGS] : DEFAULT_LEGS;

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** Runs one leg; a throw becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const prerequisite = (id: string): [boolean, string] => [false, `prerequisite ${id} failed`];

async function call(
  label: string, method: string, path: string, body?: unknown,
): Promise<{ status: number; json: Json | null; text: string; location: string | null }> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  // redirect:"manual" so an auth/middleware 3xx is SEEN, not followed to a 200 elsewhere.
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-556 ${label}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML page or error page) — the leg judges the status it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300), location: res.headers.get("location") };
}

/* ── local D1 (wrangler d1 execute --local), as verify-ebatt-536 ─────────── */

function sql(command: string): Array<Record<string, unknown>> {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", command],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed = JSON.parse(out);
  return Array.isArray(parsed) ? (parsed[0]?.results ?? []) : (parsed.results ?? []);
}

/** wrangler `--json` can serialise SQL NULL as the STRING "null"; normalise. */
function nz(v: unknown): unknown {
  return v === "null" ? null : v;
}

/** SQL string literal — doubles embedded single quotes. Values are probe constants or edge output. */
function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function qOrNull(value: string | undefined): string {
  return value === undefined ? "NULL" : q(value);
}

/** Delete ONLY this probe's seeded rows, children first. */
function cleanup(): void {
  sql(`DELETE FROM ai_messages WHERE thread_id = ${q(F.threadId)};`);
  sql(`DELETE FROM ai_threads WHERE id = ${q(F.threadId)};`);
}

interface Seeded {
  assistantRowId: string;
  saveOutput: { saved: string[]; projectRecord: string[] };
}

/** One assistant row with all four calls, then ONE role:'tool' row per call (chat-turn-parts.ts:13-17). */
function seedThread(projectId: string, saveOutput: Seeded["saveOutput"]): string {
  const [owner] = sql(`SELECT user_id, tenant_id FROM project_contexts WHERE id = ${q(projectId)};`);
  const userId = String(nz(owner?.user_id) ?? "");
  const tenantId = String(nz(owner?.tenant_id) ?? "");
  if (!userId || !tenantId) return `project_contexts row ${projectId} has no owner on local D1`;
  const saveInput = REQUIREMENTS;
  const selectInput = { batteryId: 556001, seriesGroups: 9, parallelGroups: 2 };
  const callSave = { type: "tool-call", toolCallId: F.saveCallId, toolName: "saveProjectRequirements", input: saveInput };
  const callSelect = { type: "tool-call", toolCallId: F.selectCallId, toolName: "selectProjectBattery", input: selectInput };
  const resultSave = { ...callSave, type: "tool-result", output: saveOutput };
  const resultSelect = { ...callSelect, type: "tool-result", output: SELECT_OUTPUT };
  const callFacts = { type: "tool-call", toolCallId: F.factsCallId, toolName: "listProjectFacts", input: {} };
  const resultFacts = { ...callFacts, type: "tool-result", output: FACTS_OUTPUT };
  const transmittalInput = {
    projectId, subject: "EBATT-556 probe", purposeCode: "IFR",
    items: [{ versionId: "556e-v1", requiredAction: "REVIEW" }],
    recipients: [{ partyId: "556e-p1", deliveryMethod: "PORTAL" }],
  };
  const callTransmittal = { type: "tool-call", toolCallId: F.transmittalCallId, toolName: "createTransmittal", input: transmittalInput };
  const resultTransmittal = { ...callTransmittal, type: "tool-result", output: TRANSMITTAL_OUTPUT };
  const rows: Array<[string, number, string, unknown, string | undefined, string | undefined]> = [
    [F.userRowId, 1, "user", "Please save these as the project requirements and use the first battery.", undefined, undefined],
    [F.assistantRowId, 2, "assistant", [{ type: "step-start" }, { type: "text", text: PROSE }, callSave, callSelect, callFacts,
      callTransmittal], JSON.stringify([callSave, callSelect, callFacts, callTransmittal]), undefined],
    [F.saveToolRowId, 3, "tool", [resultSave], undefined, JSON.stringify(resultSave)],
    [F.selectToolRowId, 4, "tool", [resultSelect], undefined, JSON.stringify(resultSelect)],
    [F.factsToolRowId, 5, "tool", [resultFacts], undefined, JSON.stringify(resultFacts)],
    [F.transmittalToolRowId, 6, "tool", [resultTransmittal], undefined, JSON.stringify(resultTransmittal)],
  ];
  const values = rows.map(([id, turn, role, content, calls, results]) =>
    `(${q(id)}, ${q(F.threadId)}, ${turn}, ${q(role)}, ${q(JSON.stringify(content))}, ${qOrNull(calls)}, ${qOrNull(results)})`);
  sql(
    `INSERT INTO ai_threads (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
     VALUES (${q(F.threadId)}, ${q(tenantId)}, ${q(userId)}, ${q(projectId)}, 'active', ${rows.length}, unixepoch(), unixepoch());`,
  );
  sql(
    `INSERT INTO ai_messages (id, thread_id, turn_index, role, content_json, tool_calls_json, tool_results_json)
     VALUES ${values.join(",\n")};`,
  );
  return "";
}

/* ── default legs ────────────────────────────────────────────────────────── */

async function legsAtoC(): Promise<{ a: string; saveOutput: Seeded["saveOutput"] | null }> {
  let a = "";
  await leg("RA-556a", async () => {
    const res = await call("RA-556a", "POST", "/api/v1/projects", { name: "E2E EBATT-556 Write Cards" });
    const p = res.json?.result?.project ?? res.json?.result;
    a = res.status === HTTP_CREATED && typeof p?.id === "string" ? p.id : "";
    return [a !== "", `create got ${res.status} — ${res.text}`];
  });

  let project: ProjectContext | null = null;
  let saved: string[] = [];
  await leg("RA-556b", async () => {
    if (!a) return prerequisite("RA-556a");
    const res = await call("RA-556b", "POST", `/api/v1/projects/${a}/requirements`, { values: REQUIREMENTS, source: "user" });
    const got: unknown = res.json?.result?.saved;
    const ok = res.status === HTTP_OK && isDeepStrictEqual(got, EXPECTED_SAVED) && res.json?.result?.project != null;
    if (ok) {
      project = res.json?.result?.project as ProjectContext;
      saved = got as string[];
    }
    return [ok, `got ${res.status}, saved ${JSON.stringify(got)} — ${res.text}`];
  });

  let saveOutput: Seeded["saveOutput"] | null = null;
  await leg("RA-556c", async () => {
    if (!project) return prerequisite("RA-556b");
    const record = renderProjectRecord(buildProjectRecord(project));
    const rows = saved.map((f) => [heldLabel(f), recordLineValue(record, f)]);
    const ok = isDeepStrictEqual(rows, EXPECTED_ROWS);
    if (ok) saveOutput = { saved, projectRecord: record };
    return [ok, `rows ${JSON.stringify(rows)}; record ${JSON.stringify(record)}`];
  });
  return { a, saveOutput };
}

/** The rebuilt `tool-<name>` part of the seeded assistant row, or undefined. */
function partOf(parts: Array<Record<string, unknown>>, toolName: string): Record<string, unknown> | undefined {
  return parts.find((p) => p.type === `tool-${toolName}`);
}

async function legD(a: string, saveOutput: Seeded["saveOutput"] | null): Promise<boolean> {
  let seeded = false;
  await leg("RA-556d", async () => {
    if (!saveOutput) return prerequisite("RA-556c");
    cleanup();
    const seedError = seedThread(a, saveOutput);
    if (seedError) return [false, `seed: ${seedError}`];
    seeded = true;
    const res = await call("RA-556d", "GET", `/api/v1/ai/threads/active?projectId=${a}`);
    const threadId: unknown = res.json?.result?.thread?.id;
    const rows = (res.json?.result?.messages ?? []) as AiMessageRow[];
    const asst = rows.find((m) => m.id === F.assistantRowId);
    const parts = asst
      ? (assistantRowParts(asst.content_json, indexToolResults(rows)) as unknown as Array<Record<string, unknown>>)
      : [];
    const save = partOf(parts, "saveProjectRequirements");
    const select = partOf(parts, "selectProjectBattery");
    const facts = partOf(parts, "listProjectFacts");
    const transmittal = partOf(parts, "createTransmittal");
    const ok = res.status === HTTP_OK && threadId === F.threadId &&
      save?.state === "output-available" && isDeepStrictEqual(save.output, saveOutput) &&
      select?.state === "output-available" && isDeepStrictEqual(select.output, SELECT_OUTPUT) &&
      facts?.state === "output-available" && isDeepStrictEqual(facts.output, FACTS_OUTPUT) &&
      transmittal?.state === "output-available" && isDeepStrictEqual(transmittal.output, TRANSMITTAL_OUTPUT);
    return [ok, `status ${res.status}, thread ${JSON.stringify(threadId)}, parts ${JSON.stringify(parts).slice(0, DETAIL_CHARS)}`];
  });
  return seeded;
}

async function legE(a: string): Promise<void> {
  await leg("RA-556e", async () => {
    if (!a) return prerequisite("RA-556a");
    const res = await call("RA-556e", "GET", `/ai-assistant?projectId=${encodeURIComponent(a)}`);
    return [res.status === HTTP_OK, `got ${res.status}${res.location ? ` location=${res.location}` : ""} ${res.text}`];
  });
}

/* ── browser legs (WRITECARDS_BROWSER=1) ─────────────────────────────────── */

type Page = import("@playwright/test").Page;

const B1_TEXTS = ["Saved to project: 3 fields", "System voltage", "108 V DC", "Backup time", "480 min", "Design life", "20 years"];
const B2_TEXTS = ["Battery saved to project", "= 18 units"];
const B4_TEXTS = ["Transmittal issued", "IFR"];

/** The card's textContent once visible; the leg fails on the missing texts it names. */
async function cardLeg(page: Page, testId: string, texts: string[]): Promise<[boolean, string]> {
  const card = page.locator(`[data-testid="${testId}"]`).first();
  await card.waitFor({ state: "visible", timeout: CARD_TIMEOUT_MS });
  const text = (await card.textContent()) ?? "";
  const missing = texts.filter((t) => !text.includes(t));
  return [missing.length === 0, `missing ${JSON.stringify(missing)} in ${JSON.stringify(text.slice(0, DETAIL_CHARS))}`];
}

/** Visible elements whose text contains the JSON key `"saved"` with its quotes (plan D-5). */
async function visibleRawSaved(page: Page): Promise<number> {
  const matches = page.getByText('"saved"');
  let visible = 0;
  for (let i = 0; i < (await matches.count()); i += 1) {
    if (await matches.nth(i).isVisible()) visible += 1;
  }
  return visible;
}

/**
 * B3: the card-less listProjectFacts result shows DONE with its JSON behind a closed
 * <details>; Chromium does not render a closed disclosure's content, so `raw` is not
 * visible until the summary is clicked. Runs after B1, whose `"saved"` check must not
 * see an opened disclosure (FACTS_OUTPUT has no `saved` key either way).
 */
async function genericCardLeg(page: Page): Promise<[boolean, string]> {
  const shell = page.locator('[data-testid="generic-card-shell"]').first();
  await shell.waitFor({ state: "visible", timeout: CARD_TIMEOUT_MS });
  const text = (await shell.textContent()) ?? "";
  if (!text.includes("DONE") || !text.includes("Done.")) {
    return [false, `step 1: no DONE / "Done." in ${JSON.stringify(text.slice(0, DETAIL_CHARS))}`];
  }
  const raw = shell.locator('[data-testid="generic-card-raw"]');
  if (await raw.isVisible()) return [false, "step 2: raw JSON visible while <details> is closed"];
  await shell.getByText("Show raw result").click();
  await raw.waitFor({ state: "visible", timeout: CARD_TIMEOUT_MS });
  const rawText = (await raw.textContent()) ?? "";
  return [rawText.includes("facts"), `step 3: opened raw JSON lacks "facts": ${JSON.stringify(rawText.slice(0, DETAIL_CHARS))}`];
}

async function browserLegs(a: string, seeded: boolean): Promise<void> {
  const failAll = (detail: string): void => { for (const [id] of BROWSER_LEGS) check(id, false, detail); };
  if (!seeded) return failAll("prerequisite RA-556d (seeded thread) failed");
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error) {
    return failAll(`Chromium unavailable: @playwright/test did not load — ${String(error)}`);
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {})
    .catch((error: unknown) => {
      failAll(`Chromium unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      return null;
    });
  if (!browser) return;
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    await page.goto(`/ai-assistant?projectId=${encodeURIComponent(a)}`);
    await leg("RA-556B1", async () => {
      const [ok, detail] = await cardLeg(page, "saved-requirements-card-shell", B1_TEXTS);
      const raw = await visibleRawSaved(page);
      return [ok && raw === 0, `${detail}; visible "saved" matches: ${raw}`];
    });
    await leg("RA-556B2", () => cardLeg(page, "selected-battery-card-shell", B2_TEXTS));
    await leg("RA-556B3", () => genericCardLeg(page));
    await leg("RA-556B4", () => cardLeg(page, "write-receipt-card-shell", B4_TEXTS));
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-556 write cards against ${BASE_URL}${BROWSER ? " (WRITECARDS_BROWSER=1)" : ""}`);
  if (!SESSION) {
    for (const [id] of LEGS) check(id, false, `missing E2E_SESSION_COOKIE — ${SEED_HINT}`);
  } else {
    const { a, saveOutput } = await legsAtoC();
    let seeded = false;
    try {
      seeded = await legD(a, saveOutput);
      await legE(a);
      if (BROWSER) await browserLegs(a, seeded);
    } finally {
      if (seeded) {
        try {
          cleanup();
        } catch (error) {
          console.log(`  note: cleanup failed — ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }
  const total = passed + failures.length;
  console.log(`RA-556: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-556 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});

/**
 * EBATT-719 §8.A (FINAL sprint) fixture, tables and legs RA-719a–l, used only by
 * scripts/verify-battery-status-documents.ts (split out to keep that probe under the file-length
 * cap; precedent scripts/lib/ebatt-715-battery-review-legs.ts:1-8).
 *
 * The fixture project lives at `org_u_<operatorId>`, NOT at org_ebatt: an operator-staff actor
 * resolves to their PERSONAL organisation for project data (src/lib/data/project-scope.ts:54-67),
 * so a project at org_ebatt would 404 on the page leg. The org_ebatt admin membership is still
 * seeded because the reviewer action needs it (plan D47/E20).
 *
 * Each leg returns `null` on pass or the reason string; the probe records them with `probe.leg`,
 * so a throw becomes that leg's FAIL. `seedOnlyCheck` is D-S6-4: seed, read back, clean up, no leg.
 */
import { sqlInt, sqlLit } from "./probe-sql";
import { probeFetch } from "./probe-fetch";
import { runSqlite } from "./local-d1-sqlite";
import { cabinetBody } from "./ebatt-627-distswmodel-fixtures";
import { composeDrawingSet, hashDrawingInputs, type ComposeDrawingSetInput } from "../../src/lib/drawings/sheet-composer";
import { batteryReviewCaveat, batteryReviewStatusLine, fetchBatteryReviewStatus } from "../../src/lib/batteries/review-caveat";
import { requestSchema } from "../../src/app/api/v1/projects/[id]/drawings/_shared";
import { brandsFromManufacturersSql, productsFromBatteriesSql } from "../../src/lib/products/registry-writer";
import type { ProjectContext } from "../../src/lib/project-context/types";
const MANUFACTURER_ID = 7190000;
const MANUFACTURER = "EBATT-719 Fixture Co";
const BATTERY_ID = 7190001;
const MODEL = "EBATT719-12V150";
const P1 = "p-ebatt-719-1";
const P2 = "p-ebatt-719-2";
const P1_NAME = "RA719 Battery Project";
const P1_CODE = "RA719P1";
const P2_NAME = "RA719 Plain Project";
const P2_CODE = "RA719P2";
/** Six rows over both end voltages (the EBATT-715 table, so the reviewer action accepts it). */
const RATES = [[1.75, 60, 100], [1.75, 120, 60], [1.75, 240, 35], [1.8, 60, 90], [1.8, 120, 55], [1.8, 240, 32]] as const;
const PDF_TYPES = ["FLOOR", "ELEVATION_2D", "FLOOR3D"] as const;
/** Never typed as a sentence: the caveat wording comes from review-caveat.ts. */
const CAVEAT_LABEL = "Battery data review status";
const EMPTY_SELECTION = '{"batteryId":null,"userBatteryId":null,"quantity":null,"seriesGroups":null,"parallelGroups":null}';
type Json = Record<string, unknown>;
type Verdict = string | null;
interface Resp { status: number; raw: string; json: Json | null }

/** What the probe hands this module: its target, its operator session and the review inputs. */
export interface ProbeContext {
  baseUrl: string; timeoutMs: number; cookie: string;
  operatorId: string; operatorEmail: string;
  operatorSession: string; // the seeded user_sessions.id must equal this (the cookie value)
  raisedStatus: string; // never inline the literal: review-record-writers.test.ts rule 3
  evidence: { title: string; documentDate: string; sourceUrl: string };
}
export interface FixtureCheck { ok: boolean; detail: string }
const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text === undefined ? "undefined" : text.length > 300 ? `${text.slice(0, 300)}…` : text; };
const scalar = (sql: string): string | null => {
  const value = Object.values(runSqlite(sql)[0] ?? {})[0];
  return value === null || value === undefined ? null : String(value); };
const resultOf = (response: Resp): Json => (response.json?.result ?? {}) as Json;
const personalOrgId = (userId: string): string => `org_u_${userId}`;

/** The stored `selected_battery_json` naming the fixture battery; parses under selectedBatterySchema. */
function snapshotJson(): string {
  const dimensionsMm = { lengthMm: 330, widthMm: 171, heightMm: 220 };
  const snapshot = { batteryId: String(BATTERY_ID), model: MODEL, manufacturer: MANUFACTURER, chemistry: "VRLA", blockVoltageV: 12, cellCount: 6, capacityAh: 150, weightKg: 55.5, dimensionsMm, capturedAt: "2026-11-16T00:00:00.000Z" };
  return JSON.stringify({ batteryId: String(BATTERY_ID), userBatteryId: null, quantity: 8, seriesGroups: 4, parallelGroups: 2, snapshot });
}
/** `{1.75: {60: amps}}` → sorted `[end_voltage_vpc, duration_minutes, amps]` tuples (715 helper). */
function tuples(rates: Json): number[][] {
  const out: number[][] = [];
  for (const [volts, byDuration] of Object.entries(rates as Record<string, Record<string, number>>)) {
    for (const [minutes, amps] of Object.entries(byDuration)) out.push([Number(volts), Number(minutes), Number(amps)]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}
/** The notes of one sheet group's sheet at `index` ([] when the group or sheet is absent). */
function notesOf(result: Json, type: string, index: number): string[] {
  const groups = (result.sheetsByType ?? {}) as Json;
  const sheets = Array.isArray(groups[type]) ? (groups[type] as Json[]) : [];
  const notes = (sheets[index] ?? {}).notes;
  return Array.isArray(notes) ? notes.map(String) : [];
}
/** Every note on the FLOOR and ELEVATION_2D sheets. */
const allNotes = (result: Json): string[] =>
  ["FLOOR", "ELEVATION_2D"].flatMap((type) => [0, 1, 2].flatMap((index) => notesOf(result, type, index)));

export function createBatteryStatusFixture(ctx: ProbeContext) {
  /** The prepare legs record the unreviewed hash here; the verified legs compare against it. */
  let hashC = "";

  /** One same-origin request through the bounded helper; cookie or bearer, never both. */
  async function request(path: string, init: { method?: string; body?: string | FormData; contentType?: string } = {}): Promise<Resp> {
    const headers: Record<string, string> = { cookie: ctx.cookie };
    if (init.contentType) headers["content-type"] = init.contentType;
    const method = init.method ?? "GET";
    const response = await probeFetch(`${ctx.baseUrl}${path}`, { method, body: init.body, headers }, { timeoutMs: ctx.timeoutMs, label: `EBATT-719 ${method} ${path}` });
    let json: Json | null = null;
    try { json = JSON.parse(response.text) as Json; } catch { json = null; }
    return { status: response.status, raw: response.text, json };
  }
  /** `fetchBatteryReviewStatus` calls a RELATIVE URL; this wrapper makes it absolute and adds auth. */
  const sessionFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const raw = input instanceof Request ? input.url : String(input);
    const headers = new Headers(init?.headers);
    headers.set("cookie", ctx.cookie);
    const response = await probeFetch(raw.startsWith("http") ? raw : `${ctx.baseUrl}${raw}`, { ...init, headers }, { timeoutMs: ctx.timeoutMs, label: "EBATT-719 battery read (resolver)" });
    return new Response(response.text, { status: response.status });
  }) as unknown as typeof fetch;
  /** POST the cabinet body to P1's prepare route. */
  const prepare = (): Promise<Resp> =>
    request(`/api/v1/projects/${P1}/drawings/prepare`, { method: "POST", contentType: "application/json", body: JSON.stringify(cabinetBody()) });

  /** Deletes every fixture this probe writes, in FK-safe order. Runs before seeding and in `finally`. */
  function cleanup(): void {
    const projects = `${sqlLit(P1)}, ${sqlLit(P2)}`;
    runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM revision_events WHERE project_id IN (${projects}); DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${projects}));
DELETE FROM doc_register WHERE project_id IN (${projects}); DELETE FROM project_contexts WHERE id IN (${projects});
DELETE FROM products WHERE spec_table = 'batteries' AND spec_id IN (SELECT CAST(id AS TEXT) FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)}); DELETE FROM brands WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)};
DELETE FROM discharge_rates WHERE battery_id IN (SELECT id FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)}); DELETE FROM batteries WHERE manufacturer_id = ${sqlInt(MANUFACTURER_ID)} OR id = ${sqlInt(BATTERY_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER)}; DELETE FROM memberships WHERE user_id = ${sqlLit(ctx.operatorId)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(ctx.operatorId)}; DELETE FROM organisations WHERE id = ${sqlLit(personalOrgId(ctx.operatorId))};
DELETE FROM users WHERE id = ${sqlLit(ctx.operatorId)};`);
  }
  /** Seeds the battery with its discharge table, the operator's orgs/memberships/session, P1 and P2. */
  function seed(): void {
    cleanup();
    const op = sqlLit(ctx.operatorId);
    const org = sqlLit(personalOrgId(ctx.operatorId));
    const rates = RATES.map((r) => `(${sqlInt(BATTERY_ID)}, ${r[0]}, ${sqlInt(r[1])}, ${r[2]})`).join(", ");
    const battery = `(${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MODEL)}, 'EBATT719', 'VRLA', 12.0, 6, 150.0, 55.5, 330, 171, 220, 10, 'ebatt')`;
    const project = (id: string, name: string, code: string, selected: string): string =>
      `(${sqlLit(id)}, 'ebatt', ${op}, ${sqlLit(name)}, 'battery', NULL, ${sqlLit(code)}, datetime('now'), datetime('now'), ${org}, ${sqlLit(selected)})`;
    runSqlite(`INSERT INTO manufacturers (id, name, country) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)}, 'XX');
INSERT INTO batteries (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id) VALUES ${battery};
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES ${rates};
INSERT OR REPLACE INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role) VALUES (${op}, ${sqlLit(ctx.operatorEmail)}, 1, 'example.test', 'business', 'RA719', 'probe', 'active', 'ebatt', 'admin');
INSERT OR REPLACE INTO organisations (id, slug, kind, name, personal_user_id) VALUES (${org}, ${org}, 'personal', ${sqlLit("RA719 Workspace")}, ${op});
INSERT OR REPLACE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES (${op}, ${org}, 'owner', 'all', 1, 'signup'), (${op}, 'org_ebatt', 'admin', 'all', 1, 'operator');
INSERT OR REPLACE INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES (${sqlLit(ctx.operatorSession)}, ${op}, 'ebatt', '2099-01-01T00:00:00.000Z', datetime('now'), 1, NULL);
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id, selected_battery_json) VALUES ${project(P1, P1_NAME, P1_CODE, snapshotJson())}, ${project(P2, P2_NAME, P2_CODE, EMPTY_SELECTION)};`);
    runSqlite(brandsFromManufacturersSql(`m.id = ${sqlInt(MANUFACTURER_ID)}`));
    runSqlite(productsFromBatteriesSql(`b.manufacturer_id = ${sqlInt(MANUFACTURER_ID)}`));
  }
  /** Every pre-existing battery's status, read before seeding (RA-719h's baseline). */
  function readBaseline(): Map<string, string> {
    const rows = runSqlite(`SELECT id, review_status FROM batteries WHERE manufacturer_id <> ${sqlInt(MANUFACTURER_ID)}`);
    return new Map(rows.map((row) => [String(row.id), String(row.review_status)]));
  }
  function assertMigration(): void {
    const table = scalar("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'catalogue_reviews'");
    const column = scalar("SELECT COUNT(*) FROM pragma_table_info('batteries') WHERE name = 'review_status'");
    if (table === null || column !== "1") {
      throw new Error("migrations 0102/0103 are not applied; run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first");
    }
  }
  const leftBehind = (): string => scalar(`SELECT COUNT(*) FROM catalogue_reviews WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))}`) ?? "?";
  async function legA(): Promise<Verdict> {
    const response = await request(`/api/v1/batteries/${BATTERY_ID}`);
    if (response.status !== 200) return `battery ${response.status} ${clip(response.raw)}`;
    const status = ((resultOf(response).battery ?? {}) as Json).review_status;
    return status === "unreviewed" ? null : `review_status=${String(status)}`;
  }
  async function legB(): Promise<Verdict> {
    const response = await request(`/projects/${P1}`);
    if (response.status !== 200) return `page ${response.status} ${clip(response.raw)}`;
    if (!response.raw.includes('data-testid="context-summary-battery-review"')) return `the card testid is absent: ${clip(response.raw)}`;
    const line = batteryReviewStatusLine("unreviewed");
    return response.raw.includes(line) ? null : `the page does not print "${line}"`;
  }
  async function legC(): Promise<Verdict> {
    const response = await prepare();
    if (response.status !== 200) return `prepare ${response.status} ${clip(response.raw)}`;
    const result = resultOf(response);
    hashC = String(result.inputsHash ?? "");
    if (!/^[0-9a-f]{64}$/.test(hashC)) return `inputsHash=${hashC}`;
    const caveat = batteryReviewCaveat("unreviewed") ?? "";
    if (!notesOf(result, "FLOOR", 1).includes(caveat)) return `S-02 notes lack the caveat: ${clip(notesOf(result, "FLOOR", 1))}`;
    if (!notesOf(result, "ELEVATION_2D", 0).includes(caveat)) return `E-01 notes lack the caveat: ${clip(notesOf(result, "ELEVATION_2D", 0))}`;
    const body = { ...cabinetBody(), batteryReviewStatus: ctx.raisedStatus };
    const injected = await request(`/api/v1/projects/${P1}/drawings/prepare`, { method: "POST", contentType: "application/json", body: JSON.stringify(body) });
    if (injected.status !== 200) return `injected prepare ${injected.status} ${clip(injected.raw)}`;
    if (resultOf(injected).inputsHash !== hashC) return `a client-sent status changed the hash: ${String(resultOf(injected).inputsHash)}`;
    return notesOf(resultOf(injected), "FLOOR", 1).includes(caveat) ? null : "a client-sent status suppressed the caveat";
  }
  async function legD(): Promise<Verdict> {
    const form = new FormData();
    for (const docType of PDF_TYPES) form.set(`pdf_${docType}`, new File(["%PDF-1.4\n%EBATT-719 RA-719d\n"], `${docType}.pdf`, { type: "application/pdf" }));
    form.set("composeInput", JSON.stringify(cabinetBody()));
    const response = await request(`/api/v1/projects/${P1}/drawings`, { method: "POST", body: form });
    if (response.status !== 200) return `save ${response.status} ${clip(response.raw)}`;
    const hash = String(resultOf(response).inputsHash ?? "");
    return hash === hashC ? null : `save hash ${hash} != prepare hash ${hashC}`;
  }
  async function legI(): Promise<Verdict> {
    const response = await request(`/api/v1/projects/${P1}/drawings/compose-input`);
    if (response.status !== 200) return `compose-input ${response.status} ${clip(response.raw)}`;
    const result = resultOf(response);
    const input = (result.composeInput ?? {}) as Json;
    if (input.batteryReviewStatus !== "unreviewed") return `composeInput.batteryReviewStatus=${String(input.batteryReviewStatus)}`;
    if (result.inputsHash !== hashC) return `inputsHash ${String(result.inputsHash)} != ${hashC}`;
    const notes = composeDrawingSet(input as unknown as ComposeDrawingSetInput).floor[1]?.notes ?? [];
    return notes.includes(batteryReviewCaveat("unreviewed") ?? "") ? null : "the local compose prints no caveat";
  }
  /** RA-719k/l (A10): the package resolver's projectSummary carries the status read now. */
  async function resolvedStatus(expected: string): Promise<Verdict> {
    const response = await request(`/api/v1/projects/${P1}`);
    if (response.status !== 200) return `project ${response.status} ${clip(response.raw)}`;
    const project = resultOf(response).project as Json | undefined;
    if (!project) return "the project envelope carries no project";
    const status = await fetchBatteryReviewStatus(String(BATTERY_ID), sessionFetch);
    if (status !== expected) return `the fetched status is ${String(status)}`;
    const { resolveSourceStateForDocType } = await import("../../src/lib/packages/source-state-resolver");
    const props = resolveSourceStateForDocType("INSTALL", project as unknown as ProjectContext, { docNumber: "RA-719-INSTALL", title: "Installation checklist" }, status) as { projectSummary?: { batteryReviewStatus?: string } };
    const got = props.projectSummary?.batteryReviewStatus;
    return got === expected ? null : `projectSummary.batteryReviewStatus=${String(got)}`;
  }
  async function legE(): Promise<Verdict> {
    const history = await request(`/api/v1/admin/catalogue/reviews?table=batteries&id=${BATTERY_ID}`);
    if (history.status !== 200) return `history ${history.status} ${clip(history.raw)}`;
    const attested = (resultOf(history).current as Json | null)?.attested;
    if (attested === undefined || attested === null) return "history current carries no attested values";
    const battery = await request(`/api/v1/batteries/${BATTERY_ID}`);
    if (battery.status !== 200) return `battery ${battery.status} ${clip(battery.raw)}`;
    const rows = tuples((resultOf(battery).discharge_rates ?? {}) as Json);
    const body = JSON.stringify({ table: "batteries", status: ctx.raisedStatus, rows: [{ id: String(BATTERY_ID), attested, sets: { discharge_rates: rows } }], evidence: ctx.evidence, note: "RA-719 probe" });
    const posted = await request("/api/v1/admin/catalogue/reviews", { method: "POST", contentType: "application/json", body });
    if (posted.status !== 200) return `review POST ${posted.status} ${clip(posted.raw)}`;
    const after = await request(`/api/v1/batteries/${BATTERY_ID}`);
    if (after.status !== 200) return `battery ${after.status} ${clip(after.raw)}`;
    const status = ((resultOf(after).battery ?? {}) as Json).review_status;
    return status === ctx.raisedStatus ? null : `review_status=${String(status)}`;
  }
  async function legF(): Promise<Verdict> {
    const response = await prepare();
    if (response.status !== 200) return `prepare ${response.status} ${clip(response.raw)}`;
    const result = resultOf(response);
    if (allNotes(result).some((note) => note.includes(CAVEAT_LABEL))) return "a caveat survived the review";
    if (result.inputsHash === hashC) return "the hash did not change after the status rose";
    const page = await request(`/projects/${P1}`);
    if (page.status !== 200) return `page ${page.status} ${clip(page.raw)}`;
    const line = batteryReviewStatusLine("verified");
    if (!page.raw.includes(line)) return `the page does not print "${line}"`;
    return page.raw.includes("verify against the manufacturer datasheet") ? "the page still prints the caveat" : null;
  }
  async function legJ(): Promise<Verdict> {
    const response = await request(`/api/v1/projects/${P1}/drawings/compose-input`);
    if (response.status !== 200) return `compose-input ${response.status} ${clip(response.raw)}`;
    const result = resultOf(response);
    const input = (result.composeInput ?? {}) as Json;
    if (input.batteryReviewStatus !== ctx.raisedStatus) return `composeInput.batteryReviewStatus=${String(input.batteryReviewStatus)}`;
    if (result.inputsHash !== hashC) return `the stored set moved: inputsHash ${String(result.inputsHash)} != ${hashC}`;
    const composed = composeDrawingSet(input as unknown as ComposeDrawingSetInput);
    return [...composed.floor, ...composed.elevation].some((sheet) => (sheet.notes ?? []).some((note) => note.includes(CAVEAT_LABEL))) ? "the local compose still prints a caveat" : null;
  }
  async function legG(): Promise<Verdict> {
    const body = cabinetBody();
    const response = await request(`/api/v1/projects/${P2}/drawings/prepare`, { method: "POST", contentType: "application/json", body: JSON.stringify(body) });
    if (response.status !== 200) return `prepare ${response.status} ${clip(response.raw)}`;
    const result = resultOf(response);
    if (allNotes(result).some((note) => note.includes(CAVEAT_LABEL))) return "a project without a catalogue battery printed a caveat";
    const expected = await hashDrawingInputs({ ...requestSchema.parse(body), projectName: P2_NAME, projectCode: P2_CODE, revisions: [] } as ComposeDrawingSetInput);
    return result.inputsHash === expected ? null : `inputsHash ${String(result.inputsHash)} != pre-change ${expected}`;
  }
  /** RA-719h: every pre-existing status unchanged. No bystander is seeded (unlike RA-715h): baseline=0 passes vacuously. */
  function legH(baseline: Map<string, string>): FixtureCheck {
    const problems: string[] = [];
    for (const [id, status] of baseline) {
      const stored = scalar(`SELECT review_status FROM batteries WHERE id = ${sqlInt(Number(id))}`);
      if (stored === null) problems.push(`battery ${id} disappeared`);
      else if (stored !== status) problems.push(`battery ${id} moved ${status} -> ${stored}`);
    }
    return { ok: problems.length === 0, detail: problems.length > 0 ? problems.join("; ") : `baseline=${baseline.size}` };
  }
  /** D-S6-4: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
  function seedOnlyCheck(): FixtureCheck {
    try {
      assertMigration();
      seed();
      const op = sqlLit(ctx.operatorId);
      const states = [
        scalar(`SELECT review_status FROM batteries WHERE id = ${sqlInt(BATTERY_ID)}`),
        scalar(`SELECT COUNT(*) FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)}`),
        scalar(`SELECT COUNT(*) FROM products WHERE spec_table = 'batteries' AND spec_id = ${sqlLit(String(BATTERY_ID))}`),
        scalar(`SELECT COUNT(*) FROM memberships WHERE user_id = ${op} AND org_id = 'org_ebatt' AND source = 'operator'`),
        scalar(`SELECT COUNT(*) FROM organisations WHERE id = ${sqlLit(personalOrgId(ctx.operatorId))} AND kind = 'personal'`),
        scalar(`SELECT COUNT(*) FROM project_contexts WHERE id IN (${sqlLit(P1)}, ${sqlLit(P2)}) AND org_id = ${sqlLit(personalOrgId(ctx.operatorId))}`),
      ];
      const expected = ["unreviewed", "6", "1", "1", "1", "2"];
      if (states.join("/") !== expected.join("/")) return { ok: false, detail: `read back ${states.map((v) => String(v)).join("/")}` };
      return { ok: true, detail: `fixture read back (status=${String(states[0])} rates=${String(states[1])} product=prd_bat_${BATTERY_ID} orgs=${String(states[4])} projects=${String(states[5])})` };
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    } finally {
      cleanup();
    }
  }

  const legs = { a: legA, b: legB, c: legC, d: legD, i: legI, k: () => resolvedStatus("unreviewed"), e: legE, f: legF, j: legJ, l: () => resolvedStatus(ctx.raisedStatus), g: legG };
  return { cleanup, seed, readBaseline, assertMigration, leftBehind, seedOnlyCheck, legH, legs };
}

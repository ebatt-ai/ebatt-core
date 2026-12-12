/**
 * EBATT-965 §8.A Runtime Acceptance (final sprint) — the current map's entry grid.
 *
 * WHAT IT PROVES, browser-free and same-origin against a real Workers preview whose local D1 is
 * migrated through 0133:
 *   RA-965a  PUT with the operator cookie and the four fictional cells returns 200, canEdit true,
 *            and result.cells deep-equals the four cells.
 *   RA-965b  GET with the operator cookie returns the same four cells cell for cell, canEdit true.
 *   RA-965c  GET with the non-operator cookie returns the same four cells and canEdit false.
 *   RA-965d  PUT with the non-operator cookie returns 403; the operator GET still returns four.
 *   RA-965e  PUT with state of charge 110 returns 400 naming state_of_charge_pct; PUT with
 *            short_time_a and no short_time_seconds returns 400 naming the pair; both leave four.
 *   RA-965f  PUT with two of the four cells returns 200, GET returns exactly two, the omitted two
 *            are gone; the four are restored for the later legs.
 *   RA-965g  the shipped parseCurrentMapCsv on the committed four-cell fixture renders one DELETE
 *            and four INSERTs through renderCurrentMapImportSql, and the write validates.
 *   RA-965h  renderToStaticMarkup of the shipped CurrentMapTable with the live GET's cells and
 *            editing:false prints every value and no Save map/Add row; editing:true prints both.
 *   RA-965i  GET /tools/ieee-485-battery-sizing returns 200 with an HTML content type.
 *
 * WHAT IT DOES NOT PROVE: the picker click-through and the browser's Save-button click are
 * covered by the jsdom grid/mount tests and the manual checklist (SPEC §8.A). The store is empty
 * in production until an operator imports a CSV, so no production read of a real map exists.
 *
 * Local only: it writes the preview's local D1. A non-local BASE_URL is one recorded failure
 * before any seed. It never self-skips.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- current-map-grid
 */
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { validateCurrentMapWrite, type CurrentMapCell } from "../src/lib/batteries/current-map-schemas";
import { currentMapWriteSql } from "../src/lib/batteries/current-map-writer";
import { CurrentMapTable } from "../src/components/tools/LithiumCurrentMapGrid";
import { parseCurrentMapCsv, renderCurrentMapImportSql } from "./lib/current-map-import";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BATTERY_ID = 965230, MANUFACTURER_ID = 9650;
const MANUFACTURER = "RA965 Labs", MODEL = "RA965-LFP-230";
const OPERATOR = "ra965-operator", PLAIN = "ra965-plain";
const OPERATOR_SESSION = "ra965-session-operator", PLAIN_SESSION = "ra965-session-plain";
const OPERATOR_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${OPERATOR_SESSION}`;
const PLAIN_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${PLAIN_SESSION}`;
const FIXTURE = "src/lib/batteries/__tests__/fixtures/current-map-fictional.csv";
const CELLS: CurrentMapCell[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 60, short_time_a: 150, short_time_seconds: 10 },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
  { temperature_c: 25, state_of_charge_pct: 20, continuous_a: 80, short_time_a: 200, short_time_seconds: 10 },
  { temperature_c: 25, state_of_charge_pct: 80, continuous_a: 120, short_time_a: null, short_time_seconds: null },
];
const probe = createProbe("EBATT-965");
const clip = (value: unknown): string => JSON.stringify(value)?.slice(0, 300) ?? "undefined";

function deleteSql(): string {
  return `DELETE FROM battery_current_maps WHERE battery_id = ${sqlInt(BATTERY_ID)};
DELETE FROM user_sessions WHERE id IN (${sqlLit(OPERATOR_SESSION)}, ${sqlLit(PLAIN_SESSION)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OPERATOR)}, ${sqlLit(PLAIN)});
DELETE FROM users WHERE id IN (${sqlLit(OPERATOR)}, ${sqlLit(PLAIN)});
DELETE FROM batteries WHERE id = ${sqlInt(BATTERY_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)} OR name = ${sqlLit(MANUFACTURER)};`;
}

function assertMigration(): void {
  const tables = runSqlite(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'battery_current_maps'`,
  );
  if (tables.length !== 1) {
    throw new Error(
      "migration 0133 (battery_current_maps) is not applied — run " +
        "`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }
}

function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OPERATOR)}, ${sqlLit("ra965-operator@e2e.invalid")}, 1, 'e2e.invalid', 'business', 'RA', '965-op', 'active', 'ebatt', 'admin'),
  (${sqlLit(PLAIN)}, ${sqlLit("ra965-plain@e2e.invalid")}, 1, 'e2e.invalid', 'business', 'RA', '965-user', 'active', 'ebatt', 'admin');
INSERT OR REPLACE INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(OPERATOR)}, 'org_ebatt', 'admin', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active) VALUES
  (${sqlLit(OPERATOR_SESSION)}, ${sqlLit(OPERATOR)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1),
  (${sqlLit(PLAIN_SESSION)}, ${sqlLit(PLAIN)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO manufacturers (id, name) VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)});
INSERT INTO batteries
  (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, nominal_capacity_ah, length_mm, width_mm, height_mm, tenant_id)
VALUES
  (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MODEL)}, 'LiFePO4', 51.2, 16, 230, 600, 480, 90, 'ebatt');`);
}

function cleanup(): void {
  runSqlite(deleteSql());
}

interface Body {
  success?: boolean;
  result?: { battery_id?: number; canEdit?: boolean; cells?: CurrentMapCell[] };
  error?: { type?: string; message?: string };
}

const parseJson = (text: string): Body | null => {
  try { return JSON.parse(text) as Body; } catch { return null; }
};

async function api(
  method: "GET" | "PUT",
  cookie: string,
  body?: unknown,
): Promise<{ status: number; body: Body | null; text: string }> {
  const res = await probeFetch(`${BASE_URL}/api/v1/batteries/${BATTERY_ID}/current-map`, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }, { timeoutMs: TIMEOUT_MS, label: `EBATT-965 ${method} current-map` });
  return { status: res.status, body: parseJson(res.text), text: res.text };
}

const cellsOf = (body: Body | null): CurrentMapCell[] | undefined => body?.result?.cells;
/** A leg's verdict: null when it held, otherwise the reason it failed. */
const verdict = (ok: boolean, reason: string): LegVerdict => (ok ? null : reason);

type DraftCell = {
  temperature_c: number | "";
  state_of_charge_pct: number | "";
  continuous_a: number | "";
  short_time_a: number | "";
  short_time_seconds: number | "";
};
const toDraft = (cells: readonly CurrentMapCell[]): DraftCell[] =>
  cells.map((cell) => ({
    ...cell,
    short_time_a: cell.short_time_a ?? "",
    short_time_seconds: cell.short_time_seconds ?? "",
  }));

async function main(): Promise<void> {
  try {
    const host = new URL(BASE_URL).hostname;
    if (host !== "localhost" && host !== "127.0.0.1") {
      throw new Error(`BASE_URL ${BASE_URL} is not a local preview; this probe writes the preview's local D1`);
    }
    assertMigration();
    seed();
    await probeFetch(`${BASE_URL}/api/auth/check`, {}, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-965 preview liveness",
    });

    await probe.leg("965a", async () => {
      const saved = await api("PUT", OPERATOR_COOKIE, { cells: CELLS });
      return verdict(
        saved.status === 200 && saved.body?.result?.canEdit === true && isDeepStrictEqual(cellsOf(saved.body), CELLS),
        `PUT status=${saved.status} canEdit=${String(saved.body?.result?.canEdit)} cells=${clip(cellsOf(saved.body))} — ${saved.text.slice(0, 200)}`,
      );
    });

    await probe.leg("965b", async () => {
      const read = await api("GET", OPERATOR_COOKIE);
      return verdict(
        read.status === 200 && read.body?.result?.canEdit === true && isDeepStrictEqual(cellsOf(read.body), CELLS),
        `GET status=${read.status} canEdit=${String(read.body?.result?.canEdit)} cells=${clip(cellsOf(read.body))}`,
      );
    });

    await probe.leg("965c", async () => {
      const read = await api("GET", PLAIN_COOKIE);
      return verdict(
        read.status === 200 && read.body?.result?.canEdit === false && isDeepStrictEqual(cellsOf(read.body), CELLS),
        `GET status=${read.status} canEdit=${String(read.body?.result?.canEdit)} cells=${clip(cellsOf(read.body))}`,
      );
    });

    await probe.leg("965d", async () => {
      const refused = await api("PUT", PLAIN_COOKIE, { cells: CELLS });
      const after = await api("GET", OPERATOR_COOKIE);
      return verdict(
        refused.status === 403 && isDeepStrictEqual(cellsOf(after.body), CELLS),
        `PUT status=${refused.status} (expected 403) after=${clip(cellsOf(after.body))}`,
      );
    });

    await probe.leg("965e", async () => {
      const badSoc = await api("PUT", OPERATOR_COOKIE, { cells: [{ ...CELLS[0], state_of_charge_pct: 110 }] });
      const halfPair = await api("PUT", OPERATOR_COOKIE, { cells: [{ ...CELLS[0], short_time_seconds: null }] });
      const after = await api("GET", OPERATOR_COOKIE);
      const socMessage = badSoc.body?.error?.message ?? "";
      const pairMessage = halfPair.body?.error?.message ?? "";
      return verdict(
        badSoc.status === 400 && socMessage.includes("state_of_charge_pct") &&
          halfPair.status === 400 && pairMessage.includes("short_time_a and short_time_seconds must be set together") &&
          isDeepStrictEqual(cellsOf(after.body), CELLS),
        `soc status=${badSoc.status} message=${clip(socMessage)}; pair status=${halfPair.status} message=${clip(pairMessage)}; after=${clip(cellsOf(after.body))}`,
      );
    });

    await probe.leg("965f", async () => {
      const replaced = await api("PUT", OPERATOR_COOKIE, { cells: CELLS.slice(0, 2) });
      const two = await api("GET", OPERATOR_COOKIE);
      const restored = await api("PUT", OPERATOR_COOKIE, { cells: CELLS });
      const four = await api("GET", OPERATOR_COOKIE);
      return verdict(
        replaced.status === 200 && isDeepStrictEqual(cellsOf(two.body), CELLS.slice(0, 2)) &&
          restored.status === 200 && isDeepStrictEqual(cellsOf(four.body), CELLS),
        `replaced=${replaced.status} after=${clip(cellsOf(two.body))} restored=${restored.status} final=${clip(cellsOf(four.body))}`,
      );
    });

    await probe.leg("965g", async () => {
      const writes = parseCurrentMapCsv(readFileSync(FIXTURE, "utf-8"));
      const parsed = writes[0];
      const statements = renderCurrentMapImportSql(writes)
        .split("\n")
        .filter((line) => line.trim() !== "" && !line.trim().startsWith("--"));
      const expected = writes.flatMap((write) => currentMapWriteSql(write)).length;
      let validates = true;
      try { writes.forEach((write) => validateCurrentMapWrite(write)); } catch { validates = false; }
      return verdict(
        writes.length === 1 && parsed?.batteryId === BATTERY_ID && parsed?.cells.length === 4 &&
          statements.length === 5 && expected === 5 && validates,
        `writes=${writes.length} id=${String(parsed?.batteryId)} cells=${parsed?.cells.length} statements=${statements.length} expected=${expected} validates=${validates}`,
      );
    });

    await probe.leg("965h", async () => {
      const live = await api("GET", OPERATOR_COOKIE);
      const cells = cellsOf(live.body) ?? [];
      const readOnly = renderToStaticMarkup(createElement(CurrentMapTable, { cells: toDraft(cells), editing: false }));
      const editable = renderToStaticMarkup(createElement(CurrentMapTable, { cells: toDraft(cells), editing: true }));
      const missing = ["CURRENT MAP", "0 °C", "20 %", "60 A", "150 A", "10 s"].filter((needle) => !readOnly.includes(needle));
      return verdict(
        live.status === 200 && cells.length === 4 && missing.length === 0 &&
          !readOnly.includes("Save map") && !readOnly.includes("Add row") &&
          editable.includes("Add row") && editable.includes("Save map"),
        `GET status=${live.status} cells=${cells.length} missing=${clip(missing)} readOnlyHasSave=${readOnly.includes("Save map")} editableHasControls=${editable.includes("Add row") && editable.includes("Save map")}`,
      );
    });

    await probe.leg("965i", async () => {
      const page = await probeFetch(`${BASE_URL}/tools/ieee-485-battery-sizing`, {}, {
        timeoutMs: TIMEOUT_MS,
        label: "EBATT-965 calculator page",
      });
      const type = page.headers.get("content-type") ?? "";
      return verdict(page.status === 200 && type.includes("text/html"), `status=${page.status} content-type=${clip(type)}`);
    });
  } catch (error) {
    probe.fail("965-setup", errorText(error));
  } finally {
    try { cleanup(); } catch (error) { console.error(`cleanup failed: ${errorText(error)}`); }
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  try {
    assertMigration();
    seed();
    const n = runSqlite(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sqlLit(OPERATOR_SESSION)}, ${sqlLit(PLAIN_SESSION)})`,
    )[0]?.n;
    if (Number(n) !== 2) throw new Error(`seed-only: session rows ${String(n)} (expected 2)`);
    process.exitCode = 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    process.exitCode = 1;
  } finally {
    try { cleanup(); } catch (error) { console.error(`cleanup failed: ${errorText(error)}`); }
  }
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-965 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}

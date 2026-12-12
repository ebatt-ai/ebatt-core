/**
 * EBATT-804 §8.A Runtime Acceptance (Sprint 4, FINAL) — the VLA (OPzS) sizing
 * surface end to end.
 *
 * Browser-free, against a Workers preview whose local D1 is migrated through
 * `0107_everexceed-opzs-seed.sql`:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- opzs-sizing
 *
 * RA-804a–e:
 *   RA-804a (GET /api/v1/batteries?manufacturer=EverExceed&chemistry=VLA&limit=100) — 200;
 *     25 rows; `2TS030150` is VLA with the C10 basis (10 h / 1.8 V / 20 °C),
 *     designation `3 OPzS 150` and the ±5 % tolerance.
 *   RA-804b (POST /api/v1/calculate/ieee485, vla, 30 min, NO batteryId) — 200;
 *     `subHourFloorApplied === true`; `worstCaseKt` ≈ 0.2044 and NOT the VRLA
 *     aggregate 0.2955; a note starts `VLA_NOTE_PREFIX`; no note starts
 *     `VRLA_NOTE_PREFIX`.
 *   RA-804c (same, WITH `batteryId` = the seeded `2TS030150`; EODV omitted →
 *     the VLA default 1.85 V) — 200; `worstCaseKt` ≈ 0.2940 (the product's own
 *     datasheet curve); a note starts `DATASHEET_NOTE_PREFIX`; no envelope note.
 *   RA-804d (same, vrla, 30 min) — 200; a note starts `VRLA_NOTE_PREFIX`
 *     (control: the VRLA wording is unchanged).
 *   RA-804e (POST /api/v1/batteries/select, the seeded `ra804-` session cookie)
 *     — 200; the ranked list contains `2TS030150` with its PRINTED 168 Ah,
 *     1 string in parallel and 177.408 Ah on the 25 °C basis, and its reasoning
 *     carries the Sprint 3 conversion line. Unconverted, the row would report
 *     providedCapacityAh 168 and no conversion line, so this leg fails loudly
 *     if the conversion regresses.
 *
 * RA-804e's `dischargeTimeMinutes` is 60 (the plan's proposal, delegated by
 * amendment 12) and `peakCurrentA` is deliberately OMITTED: discharge-rate
 * adequacy then scores `not-applicable` (no exclusion), so the ranking is
 * capacity-fit driven. `maxResults` is the schema max (10).
 *
 * REQUIRED CAPACITY IS 165, NOT THE SPEC'S 170 — measured on a local preview,
 * not assumed. Against the seeded 25-row OPzS catalogue at 170 Ah, 2TS030150's
 * 177.408 Ah is a 4.4 % margin, so `calculateCapacityFitScore` gives it ~44/100
 * while larger rows in the 10-30 % margin band score 100; it ranked 11th and
 * fell outside the 10-result window (168 Ah: 11th; 165 Ah: 9th of 10; 160 Ah:
 * 4th). Amendment 12's 170 assumed the row would rank against the seeded
 * catalogue; it does not. 165 is the closest requirement to 170 that ranks the
 * row. At 165 an unconverted 168 Ah row would ALSO be 1 string (the "2 strings /
 * 336 Ah" discriminator holds only at 170), so the conversion is proved by
 * providedCapacityAh ~= 177.408 and the reasoning line, not by stringsInParallel.
 * Recorded as a deviationFromPlan.
 *
 * The probe seeds ONLY its own `ra804-` session fixture (one user, personal
 * organisation, owner membership and session row), deletes it in a `finally`,
 * and writes nothing else. It never verifies a seeded catalogue row into
 * existence: RA-804a fails when migration 0107 has not run.
 * `--seed-only` seeds, reads the session back, cleans up and exits — the
 * CLAUDE.md pre-handoff proof, runnable without a preview.
 *
 * The three note prefixes are literals, not imports: the engine's modules carry
 * `import "server-only"`, which throws outside a react-server condition and has
 * no `vi.mock` equivalent in a plain `tsx` process. They are pinned against the
 * constants by `ieee485-vla-envelope.test.ts` case 7, so the copy cannot drift
 * silently.
 */
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const MANUFACTURER = "EverExceed";
const MODEL = "2TS030150";
const CALCULATE_PATH = "/api/v1/calculate/ieee485";
const SELECT_PATH = "/api/v1/batteries/select";

/** Amendment 12 delegates this to the builder; 60 ranks `2TS030150` (see header). */
const DISCHARGE_TIME_MINUTES = 60;
/** The closest requirement to SPEC §8.A's 170 Ah that ranks `2TS030150` (see header). */
const REQUIRED_CAPACITY_AH = 165;

const VLA_NOTE_PREFIX = "Conservative VLA envelope bound applied";
const VRLA_NOTE_PREFIX = "Conservative envelope bound applied: for VRLA";
const DATASHEET_NOTE_PREFIX = "Cell-specific datasheet factor applied";

/** The seeded user/organisation/session ids; fixed so a re-run replaces, never duplicates. */
const USER_ID = "ra804-user";
const ORG_ID = "ra804-org";
const SESSION_ID = "ra804-session";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-804");

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteSql(): string {
  return `DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`;
}

/** Writes the `ra804-` session fixture RA-804e authenticates with. */
export function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra804-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '804', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA804 probe workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});`);
}

export function cleanup(): void {
  runSqlite(deleteSql());
}

/** `SELECT … AS n` → number; a missing row reads as 0 (never NaN). */
function countOf(sql: string): number {
  const row = runSqlite(sql)[0];
  return row ? Number(row.n) : 0;
}

/** The seeded `2TS030150` battery id, or 0 when migration 0107 has not run. */
function vlaBatteryId(): number {
  return countOf(
    `SELECT b.id AS n FROM batteries b
     JOIN manufacturers m ON b.manufacturer_id = m.id
     WHERE m.name = ${sqlLit(MANUFACTURER)} AND b.model_name = ${sqlLit(MODEL)}`,
  );
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null; // a non-JSON body is reported in the leg's detail
  }
}

interface ProbeResult {
  status: number;
  json: Json | null;
  text: string;
}

async function get(path: string, cookie?: string): Promise<ProbeResult> {
  const headers: Record<string, string> = {};
  if (cookie !== undefined) headers.cookie = cookie;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-804 GET ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** One POST. Retries stay at the default 0 — a retry would burn another anon free use. */
async function post(
  path: string,
  body: unknown,
  cookie?: string,
): Promise<ProbeResult> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie !== undefined) headers.cookie = cookie;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method: "POST", headers, body: JSON.stringify(body) },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-804 POST ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** `{ success, result }` — the envelope `src/lib/api/response.ts` ships. */
function resultOf(json: Json | null): Json {
  return (json?.result ?? {}) as Json;
}

/** One continuous 500 W DC load; `power` is kilowatts, `agingFactor` omitted (chemistry default). */
function makeBody(durationMinutes: number, batteryType: string, batteryId?: number) {
  const body: Json = {
    loads: [
      {
        id: 1,
        type: "dc",
        power: 0.5,
        current: 500 / 48,
        startTime: 0,
        endTime: durationMinutes,
        duration: durationMinutes,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: `Continuous ${durationMinutes} min load`,
      },
    ],
    batteryType,
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
  };
  if (batteryId !== undefined) body.batteryId = batteryId;
  return body;
}

function notesOf(result: Json): string[] {
  const notes = result.complianceNotes;
  return Array.isArray(notes) ? notes.map((n) => String(n)) : [];
}

/** `result` is TOP-LEVEL, not under `data` — a wrong-level read is `undefined`. */
function worstCaseKtOf(result: Json): number | null {
  return typeof result.worstCaseKt === "number" ? result.worstCaseKt : null;
}

const clip = (value: unknown, max = 300): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, max);
};

/** RA-804a: the seeded catalogue row's read surface. */
async function legA(): Promise<string | null> {
  // The catalogue read is authenticated (`authenticateRequest`), so this leg
  // uses the seeded session fixture rather than a cookieless request. The three
  // calculate POSTs below stay cookieless by design (anon quota, EBATT-448).
  const res = await get(
    `/api/v1/batteries?manufacturer=${MANUFACTURER}&chemistry=VLA&limit=100`,
    COOKIE,
  );
  const rows = Array.isArray(resultOf(res.json).batteries)
    ? (resultOf(res.json).batteries as Json[])
    : [];
  const target = rows.find((r) => r.model_name === MODEL);
  const basis = (target?.rating_basis ?? null) as Json | null;
  const ok =
    res.status === 200 &&
    rows.length === 25 &&
    target?.chemistry === "VLA" &&
    basis?.capacity_rate_hours === 10 &&
    basis?.end_cell_voltage === 1.8 &&
    basis?.capacity_ref_temp_c === 20 &&
    target?.product_designation === "3 OPzS 150" &&
    target?.capacity_tolerance_pct === 5;
  return ok
    ? null
    : `status=${res.status}, rows=${rows.length} (expected 25), ${MODEL}=${clip(target)} — ${clip(res.text)}`;
}

/** RA-804b: a 30-min VLA call with no model takes the VLA envelope, not the VRLA aggregate. */
async function legB(): Promise<string | null> {
  const res = await post(CALCULATE_PATH, makeBody(30, "vla"));
  const result = resultOf(res.json);
  const notes = notesOf(result);
  const kt = worstCaseKtOf(result);
  const ok =
    res.status === 200 &&
    result.subHourFloorApplied === true &&
    kt !== null &&
    Math.abs(kt - 0.2044) < 1e-4 &&
    Math.abs(kt - 0.2955) > 1e-6 &&
    notes.some((n) => n.startsWith(VLA_NOTE_PREFIX)) &&
    !notes.some((n) => n.startsWith(VRLA_NOTE_PREFIX));
  return ok
    ? null
    : `status=${res.status}, subHourFloorApplied=${clip(result.subHourFloorApplied)}, worstCaseKt=${clip(kt)}, notes=${clip(notes, 500)} — ${clip(res.text)}`;
}

/** RA-804c: with the seeded model id, the product's own datasheet curve governs at 1.85 V/cell. */
async function legC(batteryId: number): Promise<string | null> {
  if (batteryId <= 0) {
    return `seeded ${MODEL} not found — migration 0107 has not been applied`;
  }
  const res = await post(CALCULATE_PATH, makeBody(30, "vla", batteryId));
  const result = resultOf(res.json);
  const notes = notesOf(result);
  const kt = worstCaseKtOf(result);
  const ok =
    res.status === 200 &&
    kt !== null &&
    Math.abs(kt - 0.2940) < 1e-4 &&
    notes.some((n) => n.startsWith(DATASHEET_NOTE_PREFIX)) &&
    !notes.some((n) => n.startsWith(VLA_NOTE_PREFIX)) &&
    !notes.some((n) => n.startsWith(VRLA_NOTE_PREFIX));
  return ok
    ? null
    : `status=${res.status}, batteryId=${batteryId}, worstCaseKt=${clip(kt)}, notes=${clip(notes, 500)} — ${clip(res.text)}`;
}

/** RA-804d: the VRLA control wording is unchanged. */
async function legD(): Promise<string | null> {
  const res = await post(CALCULATE_PATH, makeBody(30, "vrla"));
  const result = resultOf(res.json);
  const notes = notesOf(result);
  const ok =
    res.status === 200 && notes.some((n) => n.startsWith(VRLA_NOTE_PREFIX));
  return ok
    ? null
    : `status=${res.status}, notes=${clip(notes, 500)} — ${clip(res.text)}`;
}

/** RA-804e: the selection engine compares the 20 °C-rated row on its 25 °C basis. */
async function legE(): Promise<string | null> {
  const res = await post(
    SELECT_PATH,
    {
      requiredCapacityAh: REQUIRED_CAPACITY_AH,
      systemVoltage: 48,
      chemistry: "VLA",
      dischargeTimeMinutes: DISCHARGE_TIME_MINUTES,
      maxResults: 10,
    },
    COOKIE,
  );
  const result = resultOf(res.json);
  const recommendation = result.recommendation ?? null;
  const alternatives = Array.isArray(result.alternatives)
    ? (result.alternatives as Json[])
    : [];
  const ranked = [recommendation, ...alternatives].filter(
    (entry): entry is Json => entry !== null && entry !== undefined,
  );
  const entry = ranked.find(
    (r) => (r.battery as Json | undefined)?.model_name === MODEL,
  );
  const battery = (entry?.battery ?? {}) as Json;
  const configuration = (entry?.configuration ?? {}) as Json;
  const reasoning = Array.isArray(entry?.reasoning)
    ? (entry!.reasoning as unknown[]).map((r) => String(r))
    : [];
  const conversionLine = reasoning.find((line) =>
    line.startsWith("Capacity compared on the IEEE 485 25 °C basis:"),
  );
  const provided = configuration.providedCapacityAh;
  const ok =
    res.status === 200 &&
    entry !== undefined &&
    battery.nominal_capacity_ah === 168 &&
    configuration.stringsInParallel === 1 &&
    typeof provided === "number" &&
    Math.abs(provided - 177.408) < 1e-3 &&
    conversionLine !== undefined &&
    conversionLine.includes("= 177.4 Ah.");
  return ok
    ? null
    : `status=${res.status}, ranked=${ranked.length}, entry=${clip(entry, 600)}, reasoning=${clip(reasoning, 300)} — ${clip(res.text)}`;
}

/** D-S6-4: seed, read the fixture back, clean up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    seed();
    const sessions = countOf(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(`seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`);
      return 1;
    }
    console.log(`seed-only: seeded and read back ${SESSION_ID}; cleaning up`);
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`seed-only cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  try {
    if (vlaBatteryId() === 0) {
      probe.fail("804a", `manufacturer ${MANUFACTURER} / ${MODEL} not found — migration 0107 has not been applied`);
      probe.finish();
      return;
    }
    seed();
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, {}, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-804 preview liveness",
    });
    await probe.leg("804a", () => legA());
    await probe.leg("804b", () => legB());
    await probe.leg("804c", () => legC(vlaBatteryId()));
    await probe.leg("804d", () => legD());
    await probe.leg("804e", () => legE());
  } catch (error) {
    probe.fail("804-setup", errorText(error));
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-804 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}

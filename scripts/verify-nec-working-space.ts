/**
 * EBATT-811 §8.A Runtime Acceptance — NEC 2023 working space by voltage band and Condition
 * (POST /api/v1/spatial/validate, browser-free).
 *
 * Why: EBATT-811 replaced the unverified three-band NEC table with the cited 3 × 3 grid
 * (NEC 2023 Table 110.26(A)(1)) and made Condition 3 the default. This probe proves the
 * applied depth, the Condition input and the above-1000 V flag on a real opennext/workerd
 * preview, through the shipped route — not through a unit-test mock.
 *
 * Legs (each prints `PASS  RA-811x` / `FAIL  RA-811x`; exit 1 on any FAIL or on zero legs):
 *   RA-811a  125 V, condition omitted → 200; requiredMaintenanceAccess 0.914, condition 3,
 *            aboveWorkingSpaceScope false, voltageBasisNote mentions the voltage-to-ground basis.
 *   RA-811b  480 V, condition 3 → requiredMaintenanceAccess 1.219.
 *   RA-811c  480 V, condition 1 → 0.914; condition 2 → 1.067; the response echoes the Condition.
 *   RA-811d  condition 3 boundaries: 150 → 0.914, 151 → 1.219, 600 → 1.219, 601 → 1.524,
 *            1000 → 1.524, 1001 → above scope with no requiredMaintenanceAccess key.
 *   RA-811e  1200 V → no requiredMaintenanceAccess, isCompliant false, no NEC-480 working_space
 *            violation, no suggestion claims NEC 110.26(A)(1), note says "not modelled" and
 *            "placeholder spacing, not as an NEC requirement".
 *   RA-811f  480 V / condition 3 in a 2 × 1.9 m room at a placement whose largest wall clearance
 *            is 1.0 m → a NEC-480/working_space violation with requiredClearance 1.219 and
 *            actualClearance 1.0; the same body at 125 V (0.914) yields none.
 *   RA-811g  condition 4 → 400 and error.type "validation_error".
 *
 * Falsifiability: dropping `condition` from the route's schema turns RA-811c into Condition 3;
 * restoring the old bands turns RA-811a/b/d; re-adding a >1000 V depth turns RA-811e; dropping
 * the depth check (echoing the field only) turns RA-811f; widening the union turns RA-811g.
 * Every leg is a pure computation of its request body — the probe writes no NEC row.
 *
 * Seeds only its own `ra811-` fixture (user, personal organisation, membership, C2 grant and a
 * user_sessions row) and deletes them in a `finally`. A non-loopback BASE_URL is refused before
 * any seed, because the seed writes the LOCAL D1 file.
 *
 * Usage (local D1 migrated, `npm run preview -- --port 8788`):
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-nec-working-space.ts
 *   npx tsx scripts/verify-nec-working-space.ts --seed-only   (seeds, reads back, cleans up, exit 0)
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SEED_ONLY = process.argv.includes("--seed-only");
const VALIDATE_PATH = "/api/v1/spatial/validate";

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;

const USER_ID = "ra811-buyer";
const USER_EMAIL = "ra811-buyer@e2e.invalid";
const SESSION_ID = "ra811-buyer-session";
const ORG_ID = "org_ra811";
const LEG_IDS = ["811a", "811b", "811c", "811d", "811e", "811f", "811g"];

const probe = createProbe("EBATT-811");

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
}

interface Placement {
  x: number;
  y: number;
  width: number;
  depth: number;
  height: number;
}

const BASE_ROOM = { length: 10, width: 8, height: 3 };
const BASE_PLACEMENT: Placement = { x: 2, y: 2, width: 0.6, depth: 0.4, height: 0.5 };

/** True only for a loopback host: this probe writes the local D1 file. */
function isLocalHost(raw: string): boolean {
  try {
    const host = new URL(raw).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

/**
 * Deletes leftovers of this probe, children before parents. Runs at the start of `seed()` so
 * delete-then-insert is idempotent, and in the `finally` after the legs.
 */
function cleanup(): void {
  const userId = sqlLit(USER_ID);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM capability_grants WHERE org_id = ${sqlLit(ORG_ID)};
DELETE FROM memberships WHERE org_id = ${sqlLit(ORG_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM user_sessions WHERE user_id = ${userId};
DELETE FROM users WHERE id = ${userId};`);
}

/** Seeds one user, a personal organisation, membership, C2 grant and an active session. */
function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name,
  account_status, tenant_id, role) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(USER_EMAIL)}, 1, ${sqlLit("e2e.invalid")}, ${sqlLit("business")},
   ${sqlLit("RA")}, ${sqlLit("811")}, ${sqlLit("active")}, ${sqlLit("ebatt")}, ${sqlLit("user")});
INSERT INTO organisations (id, slug, kind, name, status, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit("ra811")}, ${sqlLit("personal")}, ${sqlLit("RA811 probe workspace")},
   ${sqlLit("active")}, ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, ${sqlLit("owner")}, ${sqlLit("all")}, 1, ${sqlLit("operator")});
INSERT INTO capability_grants (org_id, capability, status, granted_by) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit("C2")}, ${sqlLit("active")}, ${sqlLit("migration:0086")});
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id) VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, ${sqlLit("ebatt")}, ${sqlLit("2099-01-01T00:00:00.000Z")},
   ${sqlLit("2026-01-01 00:00:00")}, 1, ${sqlLit(ORG_ID)});`);
}

const cookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;

/** The request body; `condition` is omitted (not null) when the leg does not set it. */
function requestBody(systemVoltage: number, condition?: number, room = BASE_ROOM,
  placement: Placement = BASE_PLACEMENT): Json {
  return {
    room,
    placements: [placement],
    systemVoltage,
    ...(condition === undefined ? {} : { condition }),
  };
}

/** One validation POST as the seeded user; a non-JSON body leaves `json` null. */
async function call(body: Json): Promise<Resp> {
  const res = await probeFetch(
    `${BASE_URL}${VALIDATE_PATH}`,
    { method: "POST", headers: { cookie: cookie(), "content-type": "application/json" }, body: JSON.stringify(body) },
    { retries: 0, label: "EBATT-811 POST spatial/validate" },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // An HTML error page: the leg asserts on the status instead.
    json = null;
  }
  return { status: res.status, json };
}

const errorType = (r: Resp): string =>
  typeof r.json?.error?.type === "string" ? r.json.error.type : "none";

/** The `result.nec480` object, or null when the response has none. */
function necOf(r: Resp): Json | null {
  const nec = r.json?.result?.nec480;
  return typeof nec === "object" && nec !== null ? (nec as Json) : null;
}

/** The response's violations array (empty when absent). */
function violationsOf(r: Resp): Json[] {
  const v = r.json?.result?.violations;
  return Array.isArray(v) ? (v as Json[]) : [];
}

/** RA-811a: the default Condition is 3 and the 125 V depth is 0.914 m. */
async function defaultLeg(): Promise<LegVerdict> {
  const r = await call(requestBody(125));
  if (r.status !== HTTP_OK) return `POST ${VALIDATE_PATH} → ${r.status}, error.type ${errorType(r)}`;
  const nec = necOf(r);
  if (nec === null) return "response carries no result.nec480";
  if (nec.requiredMaintenanceAccess !== 0.914) return `requiredMaintenanceAccess ${String(nec.requiredMaintenanceAccess)}`;
  if (nec.condition !== 3) return `condition ${String(nec.condition)}`;
  if (nec.aboveWorkingSpaceScope !== false) return `aboveWorkingSpaceScope ${String(nec.aboveWorkingSpaceScope)}`;
  return typeof nec.voltageBasisNote === "string" && nec.voltageBasisNote.includes("voltage to ground")
    ? null
    : `voltageBasisNote ${String(nec.voltageBasisNote)}`;
}

/** RA-811b: 480 V at the default Condition 3 is 1.219 m. */
async function condition3Leg(): Promise<LegVerdict> {
  const r = await call(requestBody(480, 3));
  if (r.status !== HTTP_OK) return `POST → ${r.status}, error.type ${errorType(r)}`;
  const nec = necOf(r);
  if (nec === null) return "response carries no result.nec480";
  return nec.requiredMaintenanceAccess === 1.219
    ? null
    : `requiredMaintenanceAccess ${String(nec.requiredMaintenanceAccess)}`;
}

/** RA-811c: the Condition input reaches the depth (480 V: 1 → 0.914, 2 → 1.067). */
async function conditionInputLeg(): Promise<LegVerdict> {
  const problems: string[] = [];
  for (const [condition, want] of [[1, 0.914], [2, 1.067]] as const) {
    const r = await call(requestBody(480, condition));
    if (r.status !== HTTP_OK) {
      problems.push(`condition ${condition} → ${r.status}, error.type ${errorType(r)}`);
      continue;
    }
    const nec = necOf(r);
    if (nec === null) {
      problems.push(`condition ${condition}: no result.nec480`);
      continue;
    }
    if (nec.condition !== condition) problems.push(`condition ${condition} echoed ${String(nec.condition)}`);
    if (nec.requiredMaintenanceAccess !== want) {
      problems.push(`condition ${condition}: ${String(nec.requiredMaintenanceAccess)}, expected ${want}`);
    }
  }
  return problems.length === 0 ? null : problems.join("; ");
}

/** RA-811d: the band boundaries at Condition 3, plus the 1001 V scope edge. */
async function boundaryLeg(): Promise<LegVerdict> {
  const problems: string[] = [];
  for (const [voltage, want] of [[150, 0.914], [151, 1.219], [600, 1.219],
    [601, 1.524], [1000, 1.524]] as const) {
    const r = await call(requestBody(voltage, 3));
    if (r.status !== HTTP_OK) {
      problems.push(`${voltage} V → ${r.status}, error.type ${errorType(r)}`);
      continue;
    }
    const nec = necOf(r);
    if (nec === null) {
      problems.push(`${voltage} V: no result.nec480`);
      continue;
    }
    if (nec.requiredMaintenanceAccess !== want) {
      problems.push(`${voltage} V: ${String(nec.requiredMaintenanceAccess)}, expected ${want}`);
    }
  }
  const edge = await call(requestBody(1001, 3));
  if (edge.status !== HTTP_OK) {
    problems.push(`1001 V → ${edge.status}, error.type ${errorType(edge)}`);
  } else {
    const nec = necOf(edge);
    if (nec === null) problems.push("1001 V: no result.nec480");
    else if (nec.aboveWorkingSpaceScope !== true) problems.push(`1001 V aboveWorkingSpaceScope ${String(nec.aboveWorkingSpaceScope)}`);
    else if ("requiredMaintenanceAccess" in nec) problems.push("1001 V carries requiredMaintenanceAccess");
  }
  return problems.length === 0 ? null : problems.join("; ");
}

/** RA-811e: above 1000 V it is a flag, never a NEC depth. */
async function aboveScopeLeg(): Promise<LegVerdict> {
  const r = await call(requestBody(1200, 3));
  if (r.status !== HTTP_OK) return `POST → ${r.status}, error.type ${errorType(r)}`;
  const nec = necOf(r);
  if (nec === null) return "response carries no result.nec480";
  const problems: string[] = [];
  if ("requiredMaintenanceAccess" in nec) problems.push("requiredMaintenanceAccess present");
  if (nec.isCompliant !== false) problems.push(`isCompliant ${String(nec.isCompliant)}`);
  const necViolations = violationsOf(r).filter((v) => v.standard === "NEC-480" && v.type === "working_space");
  if (necViolations.length > 0) problems.push(`${necViolations.length} NEC-480/working_space violation(s)`);
  for (const v of violationsOf(r)) {
    if (typeof v.suggestion === "string" && v.suggestion.includes("110.26(A)(1)")) {
      problems.push("a suggestion claims NEC 110.26(A)(1)");
      break;
    }
  }
  const note = typeof nec.voltageBasisNote === "string" ? nec.voltageBasisNote : "";
  if (!note.includes("not modelled")) problems.push("note does not say not modelled");
  if (!note.includes("placeholder spacing, not as an NEC requirement")) problems.push("note does not label the placeholder");
  return problems.length === 0 ? null : problems.join("; ");
}

/** The NEC-480/working_space violations in a response. */
const workingSpaceViolations = (r: Resp): Json[] =>
  violationsOf(r).filter((v) => v.standard === "NEC-480" && v.type === "working_space");

/** RA-811f: the depth is applied, not merely echoed (1.0 m wall clearance). */
async function appliedDepthLeg(): Promise<LegVerdict> {
  const room = { length: 2, width: 1.9, height: 3 };
  const placement: Placement = { x: 0.5, y: 0.5, width: 0.6, depth: 0.4, height: 0.5 };
  const at480 = await call(requestBody(480, 3, room, placement));
  if (at480.status !== HTTP_OK) return `480 V → ${at480.status}, error.type ${errorType(at480)}`;
  const viol = workingSpaceViolations(at480);
  if (viol.length !== 1) return `480 V: ${viol.length} NEC-480/working_space violation(s), expected 1`;
  const v = viol[0];
  if (v.requiredClearance !== 1.219) return `480 V requiredClearance ${String(v.requiredClearance)}`;
  if (v.actualClearance !== 1.0) return `480 V actualClearance ${String(v.actualClearance)}`;
  const at125 = await call(requestBody(125, 3, room, placement));
  if (at125.status !== HTTP_OK) return `125 V → ${at125.status}, error.type ${errorType(at125)}`;
  const none = workingSpaceViolations(at125);
  return none.length === 0 ? null : `125 V: ${none.length} NEC-480/working_space violation(s), expected 0`;
}

/** RA-811g: the schema rejects Condition 4. */
async function rejectCondition4Leg(): Promise<LegVerdict> {
  const r = await call(requestBody(480, 4));
  if (r.status !== HTTP_BAD_REQUEST) return `POST → ${r.status}, expected 400`;
  return errorType(r) === "validation_error" ? null : `error.type ${errorType(r)}, expected validation_error`;
}

/** --seed-only: seed, read every fixture group back (counts and scalars only), clean up, exit 0. */
function seedOnly(): void {
  try {
    seed();
    const checks: Array<{ label: string; ok: boolean; detail: string }> = [
      fixtureCheck("users", `SELECT COUNT(*) AS n, tenant_id, account_status FROM users WHERE id = ${sqlLit(USER_ID)}`,
        (r) => Number(r.n) === 1 && r.tenant_id === "ebatt" && r.account_status === "active"),
      fixtureCheck("organisations", `SELECT COUNT(*) AS n, kind, status FROM organisations WHERE id = ${sqlLit(ORG_ID)}`,
        (r) => Number(r.n) === 1 && r.kind === "personal" && r.status === "active"),
      fixtureCheck("memberships", `SELECT COUNT(*) AS n, role FROM memberships WHERE user_id = ${sqlLit(USER_ID)} AND org_id = ${sqlLit(ORG_ID)}`,
        (r) => Number(r.n) === 1 && r.role === "owner"),
      fixtureCheck("capability_grants", `SELECT COUNT(*) AS n, status FROM capability_grants WHERE org_id = ${sqlLit(ORG_ID)} AND capability = ${sqlLit("C2")}`,
        (r) => Number(r.n) === 1 && r.status === "active"),
      fixtureCheck("user_sessions", `SELECT COUNT(*) AS n, is_active, acting_org_id FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}`,
        (r) => Number(r.n) === 1 && Number(r.is_active) === 1 && r.acting_org_id === ORG_ID),
    ];
    const bad = checks.filter((c) => !c.ok);
    for (const c of checks) console.log(`[seed-only] ${c.ok ? "ok" : "FAIL"} ${c.label} ${c.detail}`);
    if (bad.length > 0) throw new Error(`${bad.length} fixture group(s) did not read back: ${bad.map((b) => b.label).join(", ")}`);
  } finally {
    cleanup();
  }
}

/** One seed-only readback: counts and scalar fields only, never a row body. */
function fixtureCheck(label: string, sql: string, predicate: (row: Record<string, unknown>) => boolean): {
  label: string; ok: boolean; detail: string;
} {
  const rows = runSqlite(sql);
  const row = rows[0] ?? {};
  const scalars = Object.entries(row)
    .filter(([key]) => key !== "n")
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(", ");
  return {
    label,
    ok: rows.length === 1 && predicate(row),
    detail: `rows=${rows.length}${scalars ? ` ${scalars}` : ""}`,
  };
}

/** Runs the legs in order, carrying a seed failure into each dependent leg. */
async function legs(seedError: string | null): Promise<void> {
  const setup = (): string | null => (seedError === null ? null : `seed() failed: ${seedError}`);
  await probe.leg("811a", async (): Promise<LegVerdict> => setup() ?? defaultLeg());
  await probe.leg("811b", async (): Promise<LegVerdict> => setup() ?? condition3Leg());
  await probe.leg("811c", async (): Promise<LegVerdict> => setup() ?? conditionInputLeg());
  await probe.leg("811d", async (): Promise<LegVerdict> => setup() ?? boundaryLeg());
  await probe.leg("811e", async (): Promise<LegVerdict> => setup() ?? aboveScopeLeg());
  await probe.leg("811f", async (): Promise<LegVerdict> => setup() ?? appliedDepthLeg());
  await probe.leg("811g", async (): Promise<LegVerdict> => setup() ?? rejectCondition4Leg());
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-811 NEC working space against ${BASE_URL}`);
  if (!isLocalHost(BASE_URL)) {
    const detail = `BASE_URL ${BASE_URL} is not loopback — this probe seeds and cleans the LOCAL D1 file`;
    if (SEED_ONLY) throw new Error(detail);
    for (const id of LEG_IDS) probe.fail(id, detail);
    return;
  }
  if (SEED_ONLY) {
    seedOnly();
    console.log("[seed-only] fixtures seeded, read back and removed");
    return;
  }

  let seeded = false;
  let seedError: string | null = null;
  try {
    seed();
    seeded = true;
  } catch (err) {
    seedError = errorText(err);
  }

  try {
    await legs(seedError);
  } finally {
    try {
      cleanup();
    } catch (err) {
      // Logged, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      console.error(`[EBATT-811] cleanup failed: ${errorText(err)}`);
    }
    if (!seeded) console.error("[EBATT-811] seed() failed; cleanup ran anyway");
  }
}

if (SEED_ONLY) {
  main()
    .then(() => process.exit(0))
    .catch((err: unknown) => {
      console.error(`[EBATT-811] --seed-only failed: ${errorText(err)}`);
      process.exit(1);
    });
} else {
  main()
    .catch((err: unknown) => probe.fail("811-main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}

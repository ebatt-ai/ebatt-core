/**
 * EBATT-729 §8.A fixture, seed and cleanup for scripts/verify-rating-basis-matching.ts.
 * Every value the probe interpolates into SQL goes through `sqlLit`/`sqlInt`; the three
 * fixture rows are 640 Ah / 55 A at 60 V, X 729001 (8 h, 1.80 V, 25 °C), Y 729002 (no basis)
 * and Z 729003 (10 h, 1.80 V, 20 °C), all published by org_kereru and unreviewed.
 *
 * The probe reads its baselines AFTER `seedPeople()` and BEFORE `seedRows()`, so every total it
 * asserts is baseline + delta. `cleanup(quoteId)` deletes the quote by its recorded id and every
 * probe row by equality; it runs before seeding and again in the probe's `finally`.
 */
import { runSqlite } from "./local-d1-sqlite";
import { sqlInt, sqlLit } from "./probe-sql";
import { currentVintage } from "./dc-fresh-fixture";

export const VOLTAGE = 60;
export const NEED_AH = 600;
export const NEED_A = 50;
/** 0064 seeds 24/48/108 V; EBATT-725's probe uses 110 V and EBATT-686's 96 V. */
export const FIXTURE_AH = 640;
export const FIXTURE_AMPS = 55;
export const MAX_MATCHES = 5;

export const USER = {
  id: "ra729-user",
  email: "ra729-user@e2e.invalid",
  session: "ra729-user-ebatt-session",
};
export const USER_ORG = "org_u_ra729-user";
export const P = {
  a: "72900001-0000-4000-8000-000000000001",
  b: "72900002-0000-4000-8000-000000000002",
  c: "72900003-0000-4000-8000-000000000003",
  d: "72900004-0000-4000-8000-000000000004",
  e: "72900005-0000-4000-8000-000000000005",
};
export const PROJECT_IDS = Object.values(P);
export const X = 729001;
export const Y = 729002;
export const Z = 729003;
export const SYSTEM_IDS = [X, Y, Z];
export const BASIS = { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 };

/** The 60 V recommend body (one 1000 W continuous load for 60 min plus 500 W for 10 min). */
export const RECOMMEND_BODY = {
  calculation: {
    nominalBatteryVoltage: VOLTAGE, futureGrowthContingencyPercent: 10, designMarginPercent: 10,
    batteryTemperatureDegreesC: 25, depthOfDischargePercent: 85, rechargeRatePercent: 10,
    loads: [
      { isContinuous: true, powerWatts: 1000, durationMinutes: 60 },
      { isContinuous: false, powerWatts: 500, durationMinutes: 10 },
    ],
  },
  landedCostCurrency: "USD",
};

/** Columns 0063 requires NOT NULL plus 0090's publisher/code/version/status/market and 0105's basis. */
const CATALOG_COLUMNS =
  "id, battery_voltage, charger_amps, battery_capacity_amp_hours, " +
  "charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm, " +
  "charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm, " +
  "battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply, " +
  "charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description, " +
  "country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage, " +
  "publisher_org_id, system_code, version, status, market_countries, " +
  "capacity_rate_hours, end_cell_voltage, capacity_ref_temp_c";

/** One probe-owned catalogue row; `basis` is a numeric SQL fragment or three NULLs. */
function catalogTuple(id: number, code: string, price: number, basis: string): string {
  return `(${sqlInt(id)}, ${sqlInt(VOLTAGE)}, ${sqlInt(FIXTURE_AMPS)}, ${sqlInt(FIXTURE_AH)},
   2100, 800, 800, 'RA729 charger enclosure', 2100, 1200, 800, 'RA729 battery enclosure',
   3, 3, 100, 'RA729 vendor', 'New Zealand', '-36.848500, 174.763300', ${sqlInt(price)}, 'USD',
   'unreviewed', ${sqlLit(currentVintage())}, 'org_kereru', ${sqlLit(code)}, 1, 'published', NULL,
   ${basis})`;
}

const ieee = (endCellVoltage: number, applied: boolean): string => JSON.stringify({
  requiredCellCapacity: NEED_AH,
  capacityRatingBasis: { rateHours: 8, refTempC: 25, endCellVoltage, endVoltageAppliedToCapacity: applied },
});
const DCSC_PROJECT = JSON.stringify({
  requirement: { optimumBatteryCapacityAh: NEED_AH, optimumChargerContinuousRatingA: NEED_A },
  input: { nominalBatteryVoltage: VOLTAGE },
  cheapest: null,
  smallest: null,
});

function projectTuple(id: string, ieeeJson: string | null, dcscJson: string | null): string {
  const json = (value: string | null): string => (value === null ? "NULL" : sqlLit(value));
  return `(${sqlLit(id)}, 'ebatt', ${sqlLit(USER.id)}, ${sqlLit(`RA729-${id.slice(0, 8)}`)}, 'battery',
   ${sqlLit(USER_ORG)}, ${json(ieeeJson)}, ${ieeeJson === null ? "NULL" : sqlInt(VOLTAGE)}, ${json(dcscJson)})`;
}

function deleteSql(quoteId: string | null): string {
  const ids = PROJECT_IDS.map(sqlLit).join(", ");
  const quote = quoteId === null ? "" : `DELETE FROM quote_requests WHERE id = ${sqlLit(quoteId)};\n`;
  return `PRAGMA defer_foreign_keys = TRUE;
${quote}DELETE FROM project_contexts WHERE id IN (${ids});
DELETE FROM dc_systems WHERE id IN (${SYSTEM_IDS.map(sqlInt).join(", ")});
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER.id)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER.id)};
DELETE FROM organisations WHERE id = ${sqlLit(USER_ORG)};
DELETE FROM users WHERE id = ${sqlLit(USER.id)};`;
}

/** A5 step 2: the user, personal org, membership, session and projects PA–PE. */
export function seedPeople(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER.id)}, ${sqlLit(USER.email)}, 1, 'e2e.invalid', 'business', 'RA', '729', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(USER_ORG)}, ${sqlLit(USER_ORG)}, 'personal', 'RA729 Buyer workspace', ${sqlLit(USER.id)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER.id)}, ${sqlLit(USER_ORG)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(USER.session)}, ${sqlLit(USER.id)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   datetime('now'), 1, ${sqlLit(USER_ORG)});
INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, org_id, ieee485_result_json, system_voltage_v, dc_system_result_json)
VALUES
  ${projectTuple(P.a, ieee(1.8, false), null)},
  ${projectTuple(P.b, ieee(1.8, true), null)},
  ${projectTuple(P.c, ieee(1.85, false), null)},
  ${projectTuple(P.d, JSON.stringify({ requiredCellCapacity: NEED_AH }), null)},
  ${projectTuple(P.e, null, DCSC_PROJECT)};`);
}

/** A5 step 4: X states 8 h / 1.80 V / 25 °C, Y states none, Z states 10 h / 1.80 V / 20 °C. */
export function seedRows(): void {
  runSqlite(`INSERT INTO dc_systems (${CATALOG_COLUMNS}) VALUES
  ${catalogTuple(X, "RA729-X", 10_000, "8, 1.8, 25")},
  ${catalogTuple(Y, "RA729-Y", 12_000, "NULL, NULL, NULL")},
  ${catalogTuple(Z, "RA729-Z", 11_000, "10, 1.8, 20")};`);
}

/** Every probe row by equality, FK-safe; the quote only when its id was recorded. */
export function cleanup(quoteId: string | null): void {
  runSqlite(deleteSql(quoteId));
}

/** The three fixture rows and five projects currently readable. */
export function readBack(): { rows: number; projects: number } {
  const counts = runSqlite(
    `SELECT (SELECT COUNT(*) FROM dc_systems WHERE id IN (${SYSTEM_IDS.map(sqlInt).join(", ")})) AS rows,
      (SELECT COUNT(*) FROM project_contexts WHERE id IN (${PROJECT_IDS.map(sqlLit).join(", ")})) AS projects`,
  )[0];
  return { rows: Number(counts?.rows), projects: Number(counts?.projects) };
}

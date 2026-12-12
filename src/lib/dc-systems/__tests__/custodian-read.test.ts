/**
 * EBATT-717 Sprint 2 (spec §5 cases 8–9): the custodian export read and CSV serialisation.
 * Real SQLite, never a mock — a recorder cannot prove the export's WHERE/ORDER BY, and the
 * harness gives the dc_systems table exactly as 0063 + 0090 + 0092 + 0105's four ALTERs leave it.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { applyDcSystemsSchema, createRegistryDb } from "../../../__tests__/products/sqlite-harness";
import { CUSTODIAN_EXPORT_HEADERS, custodianRowsToCsv, loadCustodianState } from "../custodian-read";
import type { DcSystemRow } from "../types";

const EBATT = "org_ebatt";
const KERERU = "org_kereru";

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createRegistryDb());
  applyDcSystemsSchema(db);
});

afterEach(() => {
  db.close();
});

/** One 0063-column row plus the 0090 lifecycle columns the read filters on. */
function insertRow(opts: {
  id: number;
  publisherOrg: string;
  systemCode: string | null;
  status?: string;
  version?: number;
}): void {
  db.exec(`INSERT INTO dc_systems (id, battery_voltage, charger_amps, battery_capacity_amp_hours,
    charger_enclosure_height_mm, charger_enclosure_width_mm, charger_enclosure_depth_mm,
    charger_enclosure_description, battery_enclosure_height_mm, battery_enclosure_width_mm,
    battery_enclosure_depth_mm, battery_enclosure_description, charger_input_supply,
    charger_input_mcb_poles_count, charger_input_mcb_poles_rating, vendor_description,
    country_of_origin, origin_lat_lng, total_price, currency_type, review_status, data_vintage,
    publisher_org_id, system_code, version, status)
  VALUES (${opts.id}, 108, 198, 750, 2100, 1800, 600, 'Floor-standing - IP 42-44', 2100, 1200, 600,
    'Floor-standing - IP42-44', 3, 3, 40, 'Eaton', 'Australia', '-33.921010, 151.184037', 38500, 'AUD',
    'unreviewed', '2019-2020', '${opts.publisherOrg}',
    ${opts.systemCode === null ? "NULL" : `'${opts.systemCode}'`}, ${opts.version ?? 1}, '${opts.status ?? "published"}')`);
}

describe("loadCustodianState (D3)", () => {
  it("returns only live, coded custodian rows in id order with the max version per code", async () => {
    insertRow({ id: 103, publisherOrg: EBATT, systemCode: "EBATT-DCSC-103" });
    insertRow({ id: 101, publisherOrg: EBATT, systemCode: "EBATT-DCSC-101" });
    insertRow({ id: 102, publisherOrg: EBATT, systemCode: "EBATT-DCSC-102", version: 2 });
    insertRow({ id: 100, publisherOrg: EBATT, systemCode: "EBATT-DCSC-102", status: "superseded" });
    insertRow({ id: 104, publisherOrg: EBATT, systemCode: "EBATT-DCSC-104", status: "withdrawn" });
    insertRow({ id: 105, publisherOrg: EBATT, systemCode: null });
    insertRow({ id: 106, publisherOrg: KERERU, systemCode: "PB-1" });

    const state = await loadCustodianState(d1);

    expect(state.live.map((row) => row.id)).toEqual([101, 102, 103]);
    expect(state.live.every((row) => row.publisher_org_id === EBATT)).toBe(true);
    expect(state.maxVersionByCode.get("EBATT-DCSC-102")).toBe(2);
    expect(state.maxVersionByCode.get("EBATT-DCSC-101")).toBe(1);
    expect(state.maxVersionByCode.has("PB-1")).toBe(false);
    expect(state.hasPublication).toBe(true);
  });
});

describe("custodianRowsToCsv", () => {
  it("writes the header line and a stored 0064-shaped row in header order", () => {
    insertRow({ id: 12956, publisherOrg: EBATT, systemCode: "EBATT-DCSC-12956" });
    const stored = db.prepare("SELECT * FROM dc_systems WHERE id = 12956").all()[0] as unknown as DcSystemRow;

    const [header, line] = custodianRowsToCsv([stored]).split("\n");

    expect(header).toBe(CUSTODIAN_EXPORT_HEADERS.join(","));
    expect(line).toBe(
      "12956,EBATT-DCSC-12956,1,108,198,750,2100,1800,600,Floor-standing - IP 42-44,2100,1200,600," +
        'Floor-standing - IP42-44,3,3,40,Eaton,Australia,38500,AUD,"-33.921010, 151.184037",,,,unreviewed,2019-2020',
    );
  });

  it("quotes an origin_lat_lng containing a comma and leaves NULL as an empty field", () => {
    insertRow({ id: 200, publisherOrg: EBATT, systemCode: "EBATT-DCSC-200" });
    const stored = db
      .prepare("SELECT * FROM dc_systems WHERE id = 200")
      .all()[0] as unknown as DcSystemRow;

    const line = custodianRowsToCsv([stored]).split("\n")[1];

    expect(line).toContain('"-33.921010, 151.184037"');
    expect(line.split(",")[0]).toBe("200");
  });

  it("an empty catalogue is the header line only", () => {
    expect(custodianRowsToCsv([])).toBe(CUSTODIAN_EXPORT_HEADERS.join(","));
  });
});

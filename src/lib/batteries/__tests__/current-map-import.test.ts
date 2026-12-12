/**
 * EBATT-965 Sprint 4 (SPEC §5 "Sprint 3" cases 1–5): the CSV parser, id resolution, read query and
 * SQL renderer, driven by the fictional `965230` fixture. Pure: nothing here touches D1 or wrangler,
 * and no real product name or current-limit table appears.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateCurrentMapWrite, type CurrentMapCell } from "@/lib/batteries/current-map-schemas";
import { currentMapWriteSql } from "@/lib/batteries/current-map-writer";
import {
  CurrentMapImportError,
  parseCurrentMapCsv,
  renderCurrentMapImportSql,
  resolveCurrentMapWrites,
  selectBatteryIdsSql,
} from "../../../../scripts/lib/current-map-import";

const FIXTURE = readFileSync(
  join(process.cwd(), "src/lib/batteries/__tests__/fixtures/current-map-fictional.csv"),
  "utf8",
);

const ID = 965230;

const CELLS: CurrentMapCell[] = [
  { temperature_c: 0, state_of_charge_pct: 20, continuous_a: 60, short_time_a: 150, short_time_seconds: 10 },
  { temperature_c: 0, state_of_charge_pct: 80, continuous_a: 100, short_time_a: null, short_time_seconds: null },
  { temperature_c: 25, state_of_charge_pct: 20, continuous_a: 80, short_time_a: 200, short_time_seconds: 10 },
  { temperature_c: 25, state_of_charge_pct: 80, continuous_a: 120, short_time_a: null, short_time_seconds: null },
];

function fixtureWrites() {
  return parseCurrentMapCsv(FIXTURE);
}

const statementsOf = (sql: string): string[] => sql.split("\n").filter((line) => line.endsWith(";"));

describe("current-map CSV import (EBATT-965 Sprint 4)", () => {
  it("parses the fixture to one write with the four printed cells and blank pulses as null", () => {
    const writes = fixtureWrites();
    expect(writes).toHaveLength(1);
    expect(writes[0].batteryId).toBe(ID);
    expect(writes[0].cells).toEqual(CELLS);
    const na = FIXTURE.replace("965230,0,80,100,,", "965230,0,80,100,N/A,N/A").replace(
      "965230,25,80,120,,",
      "965230,25,80,120,N/A,N/A",
    );
    expect(parseCurrentMapCsv(na)[0].cells).toEqual(CELLS);
  });

  it("refuses a missing header, a blank or N/A required cell, a lone pulse value and a duplicate", () => {
    expect(() => parseCurrentMapCsv(FIXTURE.replace("continuous_a,", ""))).toThrow(
      /missing CSV header\(s\): continuous_a/,
    );
    expect(() => parseCurrentMapCsv(FIXTURE.replace("965230,0,20,60,150,10", "965230,0,20,,150,10"))).toThrow(
      /row 2: continuous_a is required/,
    );
    expect(() => parseCurrentMapCsv(FIXTURE.replace("965230,0,20,60,150,10", "965230,0,20,N/A,150,10"))).toThrow(
      /row 2: continuous_a is required/,
    );
    expect(() => parseCurrentMapCsv(FIXTURE.replace("965230,0,20,60,150,10", "965230,0,20,60,150,"))).toThrow(
      /battery 965230: cell 1: short_time_a and short_time_seconds must be set together/,
    );
    expect(() => parseCurrentMapCsv(FIXTURE.replace("965230,0,20,60,150,10", "965230,0,20,60,,10"))).toThrow(
      /battery 965230: cell 1: short_time_a and short_time_seconds must be set together/,
    );
    const duplicate = `${FIXTURE}965230,0,20,70,150,10\n`;
    expect(() => parseCurrentMapCsv(duplicate)).toThrow(
      /battery 965230: duplicate current-map cell: 0\|20/,
    );
    expect(() => parseCurrentMapCsv(FIXTURE.replace("965230,0,20,60,150,10", "965230.5,0,20,60,150,10"))).toThrow(
      /row 2: battery_id must be a positive integer/,
    );
  });

  it("resolves the id to a LiFePO4 battery, refusing an absent id or another chemistry", () => {
    const writes = fixtureWrites();
    expect(() => resolveCurrentMapWrites(writes, new Map())).toThrow(
      /battery 965230: no matching battery in the catalogue/,
    );
    expect(() => resolveCurrentMapWrites(writes, new Map([[ID, { id: ID, chemistry: "VRLA" }]]))).toThrow(
      /battery 965230: chemistry is VRLA, expected LiFePO4/,
    );
    expect(resolveCurrentMapWrites(writes, new Map([[ID, { id: ID, chemistry: "LiFePO4" }]]))).toEqual(writes);
    expect(() => parseCurrentMapCsv(FIXTURE)).not.toThrow(CurrentMapImportError);
  });

  it("selects each id once with integers only, and NULL for an empty set", () => {
    const [write] = fixtureWrites();
    const sql = selectBatteryIdsSql([write]);
    expect(sql).toContain("SELECT id, chemistry FROM batteries WHERE id IN (965230) ORDER BY id");
    expect(sql.split("965230")).toHaveLength(2);
    expect(selectBatteryIdsSql([write, write]).split("965230")).toHaveLength(2);
    expect(selectBatteryIdsSql([])).toContain("IN (NULL)");
  });

  it("renders one DELETE then one INSERT per cell with the exact literals and NULL pulses", () => {
    const [write] = fixtureWrites();
    const first = renderCurrentMapImportSql([write]);
    expect(renderCurrentMapImportSql([write])).toBe(first);
    const statements = statementsOf(first);
    expect(statements).toHaveLength(currentMapWriteSql(write).length);
    expect(statements).toHaveLength(5);
    expect(statements[0]).toBe("DELETE FROM battery_current_maps WHERE battery_id = 965230;");
    expect(statements[1]).toContain("VALUES (965230, 0, 20, 60, 150, 10);");
    expect(statements[2]).toContain("VALUES (965230, 0, 80, 100, NULL, NULL);");
    expect(statements[3]).toContain("VALUES (965230, 25, 20, 80, 200, 10);");
    expect(statements[4]).toContain("VALUES (965230, 25, 80, 120, NULL, NULL);");
  });

  it("emits the same statements as the runtime writer, in the same order", () => {
    const [write] = fixtureWrites();
    expect(validateCurrentMapWrite(write)).toEqual(write);
    const literal = (value: string | number | null): string => (value === null ? "NULL" : String(value));
    const expected = currentMapWriteSql(write).map(({ sql, binds }) => {
      let index = 0;
      return `${sql.replace(/\?/g, () => literal(binds[index++]))};`;
    });
    expect(statementsOf(renderCurrentMapImportSql([write]))).toEqual(expected);
  });
});

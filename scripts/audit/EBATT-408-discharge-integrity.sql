-- EBATT-408 Sprint 1 — discharge-data integrity audit (READ-ONLY).
--
-- Contains SELECT statements only: no write statement, no DDL, no schema
-- directive, no transaction control. Proof is the keyword grep recorded in
-- docs/architecture-status/EBATT-408-evidence.md.
--
-- Run (production catalogue ebatt-users-v6 — binding DB, wrangler.jsonc:88-93),
-- from the repo root:
--   node scripts/audit/EBATT-408-run-audit.mjs \
--     > scripts/audit/data/EBATT-408-raw-output.json
--
-- Do NOT use `wrangler d1 execute --file=<this file>`: --file uploads the
-- multi-statement file and returns only a summary row, never the result sets,
-- so it reproduces none of the captured figures. The runner splits this same
-- committed file and executes each statement with --command --json instead.
--
-- CAVEAT — Q5b's `relative_spread` is (max_ah - min_ah) / min_ah.
-- SPEC §4.1's detector `relativeSpread` is (max - min) / MEDIAN. Different
-- denominators, different statistic. Sprint 3's CONSTANT_AH_TOLERANCE must NOT
-- be read off the Q5b column as if it were the detector's own.

-- Q0 coverage: catalogue size and how much of it carries discharge data.
SELECT COUNT(*) AS batteries FROM batteries;
SELECT chemistry, COUNT(*) AS n FROM batteries GROUP BY chemistry ORDER BY n DESC;
SELECT COUNT(*) AS rate_rows FROM discharge_rates;
SELECT COUNT(DISTINCT battery_id) AS batteries_with_rates FROM discharge_rates;
-- Q0 (added, EBATT-408 plan): tenant scoping — migrations/0043:22 adds
-- batteries.tenant_id DEFAULT 'ebatt'; user-uploaded rows must not pool with
-- the seeded EverExceed catalogue in the ruling.
SELECT tenant_id, chemistry, COUNT(*) AS n FROM batteries GROUP BY 1, 2 ORDER BY 1, 3 DESC;
-- Q0 (added): deactivated models still carry discharge rows
-- (migrations/0066:12; no cascade on deactivation).
SELECT COUNT(*) AS rows_on_deactivated FROM discharge_rates dr
  JOIN batteries b ON b.id = dr.battery_id WHERE b.deactivated_at IS NOT NULL;

-- Q2a sentinel: distinct EODV values and their volume.
SELECT end_voltage_vpc, COUNT(*) AS n
  FROM discharge_rates GROUP BY end_voltage_vpc ORDER BY end_voltage_vpc;

-- Q2b sentinel purity — THE decisive query for plan rev 4 assumption 6.
-- Expect: every zero row is LiFePO4, and no LiFePO4 row is non-zero.
SELECT b.chemistry, COUNT(*) AS n
  FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
  WHERE dr.end_voltage_vpc = 0 GROUP BY b.chemistry;
SELECT dr.end_voltage_vpc, COUNT(*) AS n
  FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
  WHERE b.chemistry = 'LiFePO4' GROUP BY dr.end_voltage_vpc;

-- Q1a units: the ratio under test, at each battery's longest row.
-- (added) dr.end_voltage_vpc + b.tenant_id: the MAX(duration) predicate matches
-- across all EODVs, so without the EODV column the output emits indistinguishable
-- duplicate rows.
SELECT b.model_name, b.chemistry, b.tenant_id, b.nominal_capacity_ah, b.nominal_voltage,
       b.cell_count, dr.end_voltage_vpc, dr.duration_minutes, dr.amps,
       (dr.amps * dr.duration_minutes / 60.0) AS implied_ah,
       (dr.amps * dr.duration_minutes / 60.0) / b.nominal_capacity_ah AS ratio
  FROM batteries b JOIN discharge_rates dr ON dr.battery_id = b.id
  WHERE dr.duration_minutes = (SELECT MAX(d2.duration_minutes)
                                 FROM discharge_rates d2 WHERE d2.battery_id = b.id)
    AND b.nominal_capacity_ah > 0
  ORDER BY ratio DESC;

-- Q1b: is the ratio one constant (one systematic cause) or a spread (many)?
--      Grouped to test per-cell vs per-block and a rating-basis explanation.
SELECT dr.end_voltage_vpc, b.cell_count, b.nominal_voltage, COUNT(*) AS n,
       MIN(dr.ratio) AS min_ratio, MAX(dr.ratio) AS max_ratio, AVG(dr.ratio) AS avg_ratio
  FROM (SELECT dr.battery_id, dr.end_voltage_vpc,
               (dr.amps * dr.duration_minutes / 60.0) / b.nominal_capacity_ah AS ratio
          FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
          WHERE b.nominal_capacity_ah > 0) dr
  JOIN batteries b ON b.id = dr.battery_id
  GROUP BY dr.end_voltage_vpc, b.cell_count, b.nominal_voltage;

-- Q1c: the operator's worked example, in full.
SELECT b.model_name, b.nominal_capacity_ah, b.cell_count, b.nominal_voltage,
       dr.end_voltage_vpc, dr.duration_minutes, dr.amps
  FROM batteries b JOIN discharge_rates dr ON dr.battery_id = b.id
  WHERE b.model_name LIKE '%OPzV%1000%' ORDER BY dr.end_voltage_vpc, dr.duration_minutes;

-- Q3 duration span: tests DR-DUR-001's 480-minute cap against reality.
SELECT MIN(duration_minutes) AS min_dur, MAX(duration_minutes) AS max_dur,
       COUNT(DISTINCT duration_minutes) AS distinct_durations FROM discharge_rates;
SELECT COUNT(*) AS rows_over_480 FROM discharge_rates WHERE duration_minutes > 480;

-- Q4 chemistry-label integrity: any 'VRLA' model name suggesting another type
--    mislabelled by import-batteries.ts:202 (contaminates P15's VRLA curve).
SELECT model_name, product_range FROM batteries
  WHERE chemistry = 'VRLA' AND (model_name LIKE '%OPzS%' OR model_name LIKE '%GroE%'
     OR product_range LIKE '%flooded%') ORDER BY model_name;

-- Q5 (NEW, #702) synthesis signal: delivered Ah per (battery, EODV) series.
--    Synthetic C/t fill-in holds implied_ah CONSTANT; real cells show it RISE.
--    This is the export the Sprint 2 detector consumes; it decides nothing here.
--    (added) b.tenant_id so Sprint 2's classifier can exclude non-'ebatt' rows.
SELECT b.id, b.model_name, b.chemistry, b.tenant_id, b.nominal_capacity_ah,
       dr.end_voltage_vpc, dr.duration_minutes, dr.amps,
       (dr.amps * dr.duration_minutes / 60.0) AS implied_ah
  FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
  ORDER BY b.id, dr.end_voltage_vpc, dr.duration_minutes;

-- Q5b spread summary, per (battery, EODV): the detector's input in aggregate.
-- See the denominator caveat in the header before using relative_spread.
SELECT battery_id, model_name, chemistry, end_voltage_vpc, n,
       min_ah, max_ah, (max_ah - min_ah) / NULLIF(min_ah, 0) AS relative_spread
  FROM (SELECT dr.battery_id, b.model_name, b.chemistry, dr.end_voltage_vpc,
               COUNT(*) AS n,
               MIN(dr.amps * dr.duration_minutes / 60.0) AS min_ah,
               MAX(dr.amps * dr.duration_minutes / 60.0) AS max_ah
          FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
          GROUP BY dr.battery_id, dr.end_voltage_vpc)
  WHERE n >= 3 ORDER BY relative_spread ASC;

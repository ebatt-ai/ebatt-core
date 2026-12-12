-- EBATT-527 Sprint 2 — selector catalogue capture (READ-ONLY; SELECT only).
-- Run from the repo root, production read credentials, binding DB = ebatt-users-v6
-- (wrangler.jsonc:88-93):
--   node scripts/audit/EBATT-408-run-audit.mjs scripts/audit/EBATT-527-catalogue-capture.sql \
--     > scripts/audit/data/EBATT-527-catalogue-capture.json
-- Tenant 'ebatt' only: the shared catalogue is the population the PRD asks about, and no other
-- tenant's rows are copied into the repo (Q0c records their counts, nothing else).

-- Q0a population control: the JOIN matches getBatteries' own (queries.ts:140).
SELECT COUNT(*) AS batteries FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id
  WHERE b.tenant_id = 'ebatt';
-- Q0b rate-row control.
SELECT COUNT(*) AS rate_rows FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
  JOIN manufacturers m ON b.manufacturer_id = m.id WHERE b.tenant_id = 'ebatt';
-- Q0c tenants present (counts only).
SELECT tenant_id, COUNT(*) AS n FROM batteries GROUP BY tenant_id ORDER BY tenant_id;
-- Q0d capture time.
SELECT datetime('now') AS captured_at;
-- Q1 batteries: every column getBatteries / getBatteryById read (queries.ts:151-154, :185-189).
SELECT b.id, b.manufacturer_id, m.name AS manufacturer_name, b.tenant_id, b.deactivated_at,
       b.model_name, b.product_range, b.chemistry, b.nominal_voltage, b.cell_count,
       b.nominal_capacity_ah, b.weight_kg, b.length_mm, b.width_mm, b.height_mm,
       b.design_life_years
  FROM batteries b JOIN manufacturers m ON b.manufacturer_id = m.id
  WHERE b.tenant_id = 'ebatt' ORDER BY b.id;
-- Q2 discharge rates of those batteries.
SELECT dr.battery_id, dr.end_voltage_vpc, dr.duration_minutes, dr.amps
  FROM discharge_rates dr JOIN batteries b ON b.id = dr.battery_id
  JOIN manufacturers m ON b.manufacturer_id = m.id
  WHERE b.tenant_id = 'ebatt' ORDER BY dr.battery_id, dr.end_voltage_vpc, dr.duration_minutes;

-- Migration 0085: normalise "negative 48 VDC" to "-48 VDC" in global power_components names
-- (EBATT-BUGFIX-1657, ebatt#1657). Owner approval: dispatched under the owner's standing autonomy
-- grant (ebatt#1657, 2026-10-08). migrations/ is a frozen path: the deploy gate parks and the
-- operator approves under that ruling (0083/0084 precedent).
-- Scope: the name column only, and only global rows (tenant_id IS NULL); tenant-owned rows keep
-- their text. source_citation stays verbatim because it quotes the datasheet title; voltage_dc is
-- not touched. 0080 and docs/power-components/components.csv are deliberately unchanged: 0080 is
-- deployed and forward-only, and the generator test pins it byte-for-byte to the CSV.
-- Idempotent: once applied, no row matches the WHERE clause. No down file (repo convention).
UPDATE power_components SET name = replace(name, 'negative 48 VDC', '-48 VDC') WHERE tenant_id IS NULL AND name LIKE '%negative 48 VDC%';

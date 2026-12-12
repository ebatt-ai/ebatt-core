# ADR-080: Store printed lithium module datasheet values and tables in the battery catalogue

- **Status:** Accepted
- **Date:** 2026-12-09
- **Spec:** EBATT-940 — Catalogue columns and table store for lithium modules (program `lfp-followups-2026-12`, item `LFP_CAT_STORE`)

## Context

The 48 V rack module datasheets the owner supplied on 2026-12-08 print values the existing
catalogue cannot hold: series cells, module low-voltage disconnect, charge voltage, BMS discharge
cutoff, short-time peak power/current with a duration, charge current limit, charge and discharge
temperature windows, cycle life with its rate/temperature/depth/end-state-of-health basis, calendar
life, and constant-current / constant-power / energy tables by end voltage, duration, temperature
and life basis (SPEC §2.1). The extraction and the seven real products stay outside the repository;
no vendor or product name may enter code, migrations or tests (OD-53 g). The test fixture is a
fictional product, `RA940 Labs` / `RA940-LFP-230`.

`discharge_rates` (`migrations/0003_battery-tables.sql`) is the printed constant-current table for
lead-acid and NiCd and is keyed `(battery_id, end_voltage_vpc, duration_minutes)`; it has no
temperature, no life basis and one unit. A lithium module's table varies by kind (A / W / Wh) and
prints "N/A" cells where the BMS limit binds, so reusing it would invent a unit or a value. The
catalogue row contract is the hand-maintained Zod domain (`src/lib/batteries/schemas.ts`), and this
item adds no calculation-request key: the LFP-2 request (`lithium-schema.ts`) and every engine under
`src/lib/calculations/` are untouched.

ADR-062 pins the review surface: `batteries` has exactly 15 attested columns in the descriptor
(`src/lib/catalogue-review/descriptors/batteries.ts`), and `src/lib/datasheet-compare/fields.ts`
requires one comparison field per descriptor column. Extending the descriptor would mean recreating
the `0103` lapse trigger, widening the comparison fields and moving the 15-column pin. The spec's
decision was to keep the lithium columns outside that descriptor and protect them with a dedicated
lapse trigger, so extending the store does not silently widen the review surface.

## Decision

We will add the lithium module store additively and guard it separately from the ADR-062 review
descriptor.

1. **Columns.** Nineteen nullable columns on `batteries` (migration `0130`), all `REAL` or
   `INTEGER`, no default and no `NOT NULL`, so every existing row keeps `NULL` and no value is
   invented. The names carry the units (`_v`, `_a`, `_w`, `_seconds`, `_c`, `_pct`, `_cycles`,
   `_years`); the values are stored exactly as printed, with no conversion.
2. **Table.** `battery_module_tables` is `STRICT`, keyed `(battery_id, kind, end_voltage_v,
   duration_minutes, temperature_c, life_basis)`, with `FOREIGN KEY … ON DELETE CASCADE`, CHECKs for
   `kind IN ('CC','CP','energy')`, `life_basis IN ('BOL','EOL')`, positive end voltage, duration and
   value, and a lookup index on `(battery_id, kind, temperature_c, life_basis)`. `value` is
   unit-by-kind: CC is amperes, CP is watts, energy is watt-hours. The unit is never guessed from a
   magnitude, and a printed "N/A" is an absent row — never zero, never interpolated.
3. **Cycle life is basis-or-nothing.** The five `cycle_life_*` columns are one claim: cycles at a
   rate, temperature and depth to an end state of health. The validator refuses a partial group, so
   the catalogue cannot publish "6,000 cycles" with no basis. The short-time peak pairs have the same
   pairing rule, and temperature windows must remain ordered.
4. **Review guard.** The `batteries_lithium_module_lapse` trigger is `AFTER UPDATE OF` the 19
   columns; when a reviewed battery's lithium values change it writes one `catalogue_reviews` lapse,
   sets the battery (and its product, when one exists) to `unreviewed`, and leaves the status-only
   updates of the existing `0103` trigger alone (and vice versa). The 19 columns are not added to the
   ADR-062 descriptor in this item; the dedicated trigger covers every writer from one place.
5. **Write path.** `validateLithiumModuleWrite` is the single validation entry (Zod plus the
   cross-field rules). `writeLithiumModule` refuses a missing battery and any chemistry but
   `LiFePO4`, then runs the statements in one `db.batch`: one `UPDATE batteries` over all 19 columns,
   one `DELETE FROM battery_module_tables` for the battery, and one `INSERT` per table row. The write
   replaces the whole per-battery store, so a partial merge cannot leave a value from an earlier
   datasheet revision.
6. **Operator import.** `npx tsx scripts/import-lithium-modules.ts --csv <outside-repo path>` parses
   the one-CSV/two-record-type contract (`module` and `table` rows), resolves each
   `(manufacturer, model_name)` through a read-only wrangler query, refuses an unknown product or a
   non-`LiFePO4` battery, and prints the rendered SQL by default; `--apply` writes it through the
   operator's wrangler auth and deletes the temporary file. The script holds no credentials, the CSV
   is never committed, and it edits an existing base battery — it does not create catalogue rows.
7. **Read surfaces.** `BatteryRow` gains an optional `lithium_module` block that exists only when at
   least one of the 19 columns is non-NULL; the list and search SELECTs and the detail SELECT carry
   the 19 columns. The detail route additionally returns `module_tables` from
   `getBatteryModuleTables`. The reader returns rows in a fixed order (`kind`, temperature, life
   basis, end voltage DESC, duration ASC) and `getBatteryModuleTableSeries` filters one printed
   series; neither interpolates nor applies a tolerance, and a stored `kind`/`life_basis` outside the
   CHECK vocabulary throws rather than being coerced.
8. **No defaults, no engine edits.** No default is written, no calculation key is added, and no file
   under `src/lib/calculations/server/` is touched. The lead-acid and LFP answers are unchanged.

## Consequences

Positive: an imported 48 V module's printed values and tables are storable exactly as printed, with
"not printed" represented by absence rather than zero; the catalogue list, picker and detail payloads
publish the stored block and tables; a standing review lapses when a lithium value changes, so a
"verified" badge never silently covers a new BMS limit; the operator import is print-first and
refuses malformed rows before any SQL exists; and the store is additive, so the migration writes no
row and can be rolled back by D1 Time Travel.

Negative, stated so later work does not overclaim:

- **The production store is empty after this deploy.** The real datasheets stay outside the repo and
  the operator must run the import; the spec's read-only pre-import counts (`cells_in_series IS NOT
  NULL` → 0, `battery_module_tables` rows → 0, `chemistry = 'LiFePO4'` with `bms_discharge_cutoff_a
  IS NOT NULL` → 0) are the expectation before that run, and the §8.A probe only seeds a fictional
  product into a local preview D1. Neither the deploy nor the probe proves real data on production.
- **The review screen does not list the 19 columns.** Keeping them outside the ADR-062 descriptor
  means an operator reviewing a battery does not yet see these values as attested fields; the lapse
  trigger protects the review, but a descriptor extension is a separate review-surface change.
- **`cells_in_series` is independent of `cell_count`.** The writer does not copy one into the other
  and does not refuse a mismatch; both store what their own source prints (SPEC Decision 2.3.7).
- **The `battery_module_tables` reader trusts its caller for authorisation.** It filters by
  `battery_id` and does not apply tenant scoping itself; the detail route authorises the battery
  first, and a future `UPS_LOOKUP` caller must keep that order.
- **The vocabulary throw on a stored bad `kind`/`life_basis` has no dedicated unit test** (reviewer
  LOW-1); the database CHECK makes it unreachable through a supported write, but the branch is
  unexercised.

Deferred: extending the ADR-062 descriptor to the 19 columns; the downstream `UPS_LOOKUP`,
`LFP_CAT_FILL`, `LFP_RECHARGE` and `RAPS_METHOD` consumers; and any product or vendor name from the
datasheet set.

## Alternatives Considered

- **Reuse `discharge_rates` for the module tables.** It has no temperature, no life basis and one
  unit (`duration_minutes INTEGER`); a CC, CP and energy series cannot share it without inventing
  semantics.
- **Add the 19 columns to the ADR-062 descriptor now.** This would require recreating the `0103`
  lapse trigger, widening `src/lib/datasheet-compare/fields.ts` and moving the pinned 15-column
  count. That is a review-surface change, not a store, so it is deferred and the dedicated trigger
  guards the values in the meantime.
- **Store one row per module datasheet as JSON.** Querying a printed table by kind/temperature/life
  basis (the `UPS_LOOKUP` use) would then parse JSON in application code, and the database could not
  enforce the six-column key or the vocabulary CHECKs.
- **Let the import create missing base batteries.** The CSV does not carry the NOT NULL base fields
  (dimensions, nameplate), so creating rows would require inventing values; the operator adds the
  base rows through the existing catalogue import first.
- **Merge new values into the existing store.** A partial update could leave a stale figure from an
  earlier datasheet revision; replacing the whole per-battery store is idempotent and cannot.

## References

- Spec: `docs/agent-comms/EBATT-940/SPEC.md` (v2.0-schema-first), plan
  `docs/plans/EBATT-940-implementation-plan.md` §12 / §16.13.
- Migration `migrations/0130_lithium-catalogue-store.sql`; test
  `src/__tests__/migrations/0130-lithium-catalogue-store.test.ts`.
- ADR-062 (catalogue review records and reviewer action); ADR-049 (multi-tenancy isolation kernel
  and split triggers); ADR-077 (LFP standby sizing — a downstream consumer of stored lithium data).
- EBATT-938 (`LFP2_ENGINE`), EBATT-932 (`NICD_INGEST`, migration `0129`), EBATT-801 (additive
  `batteries` columns, migration `0107`), EBATT-715 (review guard, migration `0103`).
- Probe `scripts/verify-lithium-catalogue-store.ts`, RA leg
  `.github/ra-legs/5200-lithium-catalogue-store.sh`.

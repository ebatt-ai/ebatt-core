-- Migration 0102: catalogue review records and the database guard on review_status
-- (EBATT-711, mt-dv MT_DV_S4). OD-36, 02 I8, DV-2 (a review attests to values and lapses when
-- they change), DV-6 (no rise without a fresh operator review record), DV-16. ADR-062.
-- Additive: one CREATE TABLE, one index, two ADD COLUMNs, eleven triggers. No DROP, no rebuild,
-- no CHECK (vocabularies: src/lib/catalogue-review/types.ts). No row changes status here.
-- A trigger body is compiled when it fires, so every column it names must already exist:
-- batteries joins in MT_DV_S6 and dc_systems' own guards in MT_DV_S9, each by DROP + re-CREATE.
-- The *_review_lapse column lists are pinned to src/lib/catalogue-review/descriptors/.
-- migrations/ is a frozen path: the deploy gate parks and the operator approves (A10: the §4.1
-- read-only products query and a D1 Time Travel bookmark precede approval).
-- Rollback by Time Travel to that bookmark; no down migration (dropping the triggers re-opens the
-- writes this spec closes). The leg number and ADR-062 belong to Sprint 5 and the worker code to
-- Sprints 3-5; this file is additive and changes no row's status.

CREATE TABLE catalogue_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  spec_table TEXT NOT NULL,                             -- REVIEWABLE_TABLES
  spec_id TEXT NOT NULL,                                -- CAST(id AS TEXT) for INTEGER-keyed tables
  action TEXT NOT NULL,                                 -- REVIEW_ACTIONS: review | lapse
  status_before TEXT NOT NULL,
  status_after TEXT NOT NULL,                           -- REVIEW_STATUSES
  attested_json TEXT,                                   -- canonical JSON; NULL on a lapse
  attested_sha256 TEXT,
  evidence_title TEXT,
  evidence_document_date TEXT,                          -- YYYY-MM-DD
  evidence_source_url TEXT,
  evidence_sha256 TEXT,
  evidence_document_id TEXT REFERENCES product_documents(id),
  reviewer_user_id TEXT,                                -- NULL on a lapse
  reviewer_email TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_catalogue_reviews_row ON catalogue_reviews(spec_table, spec_id, id);

ALTER TABLE power_components ADD COLUMN last_review_id INTEGER;
ALTER TABLE cabinets ADD COLUMN last_review_id INTEGER;

-- (a) Append-only.
CREATE TRIGGER catalogue_reviews_no_update BEFORE UPDATE ON catalogue_reviews
BEGIN
  SELECT RAISE(ABORT, 'catalogue_reviews is append-only');
END;
CREATE TRIGGER catalogue_reviews_no_delete BEFORE DELETE ON catalogue_reviews
BEGIN
  SELECT RAISE(ABORT, 'catalogue_reviews is append-only');
END;

-- (b) Vocabulary; a lapse only lowers; a review names operator staff (review-queue.ts
-- OPERATOR_GUARD with ?1 = NEW.reviewer_user_id and ?3 = 'org_ebatt'); verified needs evidence.
CREATE TRIGGER catalogue_reviews_insert_guard BEFORE INSERT ON catalogue_reviews
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: unknown action or status')
  WHERE NEW.action NOT IN ('review', 'lapse') OR NEW.status_after NOT IN ('unreviewed', 'verified', 'flagged');
  SELECT RAISE(ABORT, 'catalogue review: a lapse only returns a row to unreviewed')
  WHERE NEW.action = 'lapse' AND NEW.status_after <> 'unreviewed';
  SELECT RAISE(ABORT, 'catalogue review: the reviewer is not operator staff')
  WHERE NEW.action = 'review' AND NOT (
    EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.reviewer_user_id AND u.role IN ('admin','super_admin'))
    AND EXISTS (SELECT 1 FROM memberships m JOIN organisations o ON o.id = m.org_id
      WHERE m.user_id = NEW.reviewer_user_id AND o.id = 'org_ebatt' AND o.kind = 'operator' AND o.status = 'active'));
  SELECT RAISE(ABORT, 'catalogue review: verified needs an evidence title, a document date and a source')
  WHERE NEW.action = 'review' AND NEW.status_after = 'verified' AND (
    trim(coalesce(NEW.evidence_title, '')) = '' OR trim(coalesce(NEW.evidence_document_date, '')) = ''
    OR (NEW.evidence_source_url IS NULL AND NEW.evidence_document_id IS NULL));
END;

-- (c) A status of verified or flagged is set, or its record changed, only together with this row's
-- newest record, which must be a review with that status_after. An old record cannot be replayed.
CREATE TRIGGER power_components_review_raise_guard
BEFORE UPDATE OF review_status, last_review_id ON power_components
WHEN NEW.review_status IN ('verified', 'flagged')
  AND (NEW.review_status IS NOT OLD.review_status OR NEW.last_review_id IS NOT OLD.last_review_id)
  AND NOT (NEW.last_review_id IS NOT OLD.last_review_id
    AND NEW.last_review_id IS NOT NULL
    AND NEW.last_review_id IS (SELECT MAX(r.id) FROM catalogue_reviews r
                               WHERE r.spec_table = 'power_components' AND r.spec_id = NEW.id)
    AND EXISTS (SELECT 1 FROM catalogue_reviews r WHERE r.id = NEW.last_review_id
                AND r.spec_table = 'power_components' AND r.spec_id = NEW.id
                AND r.action = 'review' AND r.status_after = NEW.review_status))
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a raised review_status needs a fresh review record');
END;
CREATE TRIGGER cabinets_review_raise_guard
BEFORE UPDATE OF review_status, last_review_id ON cabinets
WHEN NEW.review_status IN ('verified', 'flagged')
  AND (NEW.review_status IS NOT OLD.review_status OR NEW.last_review_id IS NOT OLD.last_review_id)
  AND NOT (NEW.last_review_id IS NOT OLD.last_review_id
    AND NEW.last_review_id IS NOT NULL
    AND NEW.last_review_id IS (SELECT MAX(r.id) FROM catalogue_reviews r
                               WHERE r.spec_table = 'cabinets' AND r.spec_id = NEW.id)
    AND EXISTS (SELECT 1 FROM catalogue_reviews r WHERE r.id = NEW.last_review_id
                AND r.spec_table = 'cabinets' AND r.spec_id = NEW.id
                AND r.action = 'review' AND r.status_after = NEW.review_status))
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a raised review_status needs a fresh review record');
END;

-- (d) A new row enters unreviewed with no record (the importers' inserts take the defaults).
CREATE TRIGGER power_components_review_insert_guard BEFORE INSERT ON power_components
WHEN NEW.review_status IS NOT 'unreviewed' OR NEW.last_review_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a new catalogue row enters unreviewed');
END;
CREATE TRIGGER cabinets_review_insert_guard BEFORE INSERT ON cabinets
WHEN NEW.review_status IS NOT 'unreviewed' OR NEW.last_review_id IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a new catalogue row enters unreviewed');
END;

-- (e) DV-2: an attested value changes on a row that is not unreviewed -> lapse record, row and
-- product back to unreviewed, last_review_id = the lapse record.
CREATE TRIGGER power_components_review_lapse AFTER UPDATE ON power_components
WHEN NEW.review_status IS NOT 'unreviewed' AND (
     NEW.manufacturer_id IS NOT OLD.manufacturer_id OR NEW.model_number IS NOT OLD.model_number
  OR NEW.component_type IS NOT OLD.component_type OR NEW.series IS NOT OLD.series
  OR NEW.u_height IS NOT OLD.u_height OR NEW.is_full_depth IS NOT OLD.is_full_depth
  OR NEW.airflow IS NOT OLD.airflow OR NEW.slot_width_units IS NOT OLD.slot_width_units
  OR NEW.height_mm IS NOT OLD.height_mm OR NEW.width_mm IS NOT OLD.width_mm
  OR NEW.depth_mm IS NOT OLD.depth_mm OR NEW.weight IS NOT OLD.weight
  OR NEW.weight_unit IS NOT OLD.weight_unit OR NEW.heat_load_w IS NOT OLD.heat_load_w
  OR NEW.voltage_dc IS NOT OLD.voltage_dc OR NEW.current_a IS NOT OLD.current_a
  OR NEW.power_w IS NOT OLD.power_w OR NEW.input_phase IS NOT OLD.input_phase
  OR NEW.efficiency_pct IS NOT OLD.efficiency_pct OR NEW.module_slots IS NOT OLD.module_slots
  OR NEW.accepts_module_series IS NOT OLD.accepts_module_series
  OR NEW.controller_provision IS NOT OLD.controller_provision
  OR NEW.breaking_capacity_ka IS NOT OLD.breaking_capacity_ka OR NEW.poles IS NOT OLD.poles
  OR NEW.trip_characteristic IS NOT OLD.trip_characteristic)
BEGIN
  INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note)
  VALUES ('power_components', NEW.id, 'lapse', NEW.review_status, 'unreviewed',
          'An attested value changed; the review lapsed (DV-2).');
  UPDATE power_components SET review_status = 'unreviewed',
    last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r
                      WHERE r.spec_table = 'power_components' AND r.spec_id = NEW.id)
  WHERE id = NEW.id;
  UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now')
  WHERE spec_table = 'power_components' AND spec_id = NEW.id;
END;

CREATE TRIGGER cabinets_review_lapse AFTER UPDATE ON cabinets
WHEN NEW.review_status IS NOT 'unreviewed' AND (
     NEW.manufacturer_id IS NOT OLD.manufacturer_id OR NEW.category IS NOT OLD.category
  OR NEW.width_mm IS NOT OLD.width_mm OR NEW.height_mm IS NOT OLD.height_mm
  OR NEW.depth_mm IS NOT OLD.depth_mm OR NEW.wall_thickness_mm IS NOT OLD.wall_thickness_mm
  OR NEW.door_type IS NOT OLD.door_type OR NEW.nema_rating IS NOT OLD.nema_rating
  OR NEW.ip_rating IS NOT OLD.ip_rating OR NEW.compartments IS NOT OLD.compartments
  OR NEW.divider_thickness_mm IS NOT OLD.divider_thickness_mm
  OR NEW.weight_capacity_per_shelf_kg IS NOT OLD.weight_capacity_per_shelf_kg
  OR NEW.max_total_load_kg IS NOT OLD.max_total_load_kg
  OR NEW.internal_width_mm IS NOT OLD.internal_width_mm OR NEW.internal_depth_mm IS NOT OLD.internal_depth_mm
  OR NEW.internal_height_mm IS NOT OLD.internal_height_mm OR NEW.plinth_height_mm IS NOT OLD.plinth_height_mm
  OR NEW.top_vent_height_mm IS NOT OLD.top_vent_height_mm
  OR NEW.electronics_height_mm IS NOT OLD.electronics_height_mm
  OR NEW.door_config IS NOT OLD.door_config OR NEW.mounting_type IS NOT OLD.mounting_type
  OR NEW.is_open_frame IS NOT OLD.is_open_frame OR NEW.tier_count IS NOT OLD.tier_count
  OR NEW.tier_spacing_mm IS NOT OLD.tier_spacing_mm OR NEW.tier_depth_positions IS NOT OLD.tier_depth_positions
  OR NEW.seismic_rating IS NOT OLD.seismic_rating OR NEW.max_load_per_tier_kg IS NOT OLD.max_load_per_tier_kg
  OR NEW.frame_material IS NOT OLD.frame_material OR NEW.frame_weight_kg IS NOT OLD.frame_weight_kg)
BEGIN
  INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, note)
  VALUES ('cabinets', NEW.id, 'lapse', NEW.review_status, 'unreviewed',
          'An attested value changed; the review lapsed (DV-2).');
  UPDATE cabinets SET review_status = 'unreviewed',
    last_review_id = (SELECT MAX(r.id) FROM catalogue_reviews r
                      WHERE r.spec_table = 'cabinets' AND r.spec_id = NEW.id)
  WHERE id = NEW.id;
  UPDATE products SET review_status = 'unreviewed', updated_at = datetime('now')
  WHERE spec_table = 'cabinets' AND spec_id = NEW.id;
END;

-- (f) A product holds exactly its source row's review_status. spec_table NULL (pending offer
-- product), 'batteries' (no column until MT_DV_S6) and any other value -> only NULL is allowed.
CREATE TRIGGER products_review_status_insert_guard BEFORE INSERT ON products
WHEN NEW.review_status IS NOT (CASE NEW.spec_table
  WHEN 'power_components' THEN (SELECT pc.review_status FROM power_components pc WHERE pc.id = NEW.spec_id)
  WHEN 'cabinets' THEN (SELECT c.review_status FROM cabinets c WHERE c.id = NEW.spec_id)
  WHEN 'dc_systems' THEN (SELECT d.review_status FROM dc_systems d WHERE d.id = CAST(NEW.spec_id AS INTEGER))
  END)
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a product review_status must equal its source row');
END;
CREATE TRIGGER products_review_status_update_guard
BEFORE UPDATE OF review_status, spec_table, spec_id ON products
WHEN (NEW.review_status IS NOT OLD.review_status OR NEW.spec_table IS NOT OLD.spec_table
      OR NEW.spec_id IS NOT OLD.spec_id)
  AND NEW.review_status IS NOT (CASE NEW.spec_table
  WHEN 'power_components' THEN (SELECT pc.review_status FROM power_components pc WHERE pc.id = NEW.spec_id)
  WHEN 'cabinets' THEN (SELECT c.review_status FROM cabinets c WHERE c.id = NEW.spec_id)
  WHEN 'dc_systems' THEN (SELECT d.review_status FROM dc_systems d WHERE d.id = CAST(NEW.spec_id AS INTEGER))
  END)
BEGIN
  SELECT RAISE(ABORT, 'catalogue review: a product review_status must equal its source row');
END;

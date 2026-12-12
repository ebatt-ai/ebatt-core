-- Migration 0083: system controllers in the power_components catalogue (EBATT-603 Sprint 2;
-- programme dsc-controller plan rev 1, item CTRLCAT). Owner approval (Vanya, 2026-10-05):
-- "Yes, go ahead with the Smartpack S catalogue/schema change." migrations/ is a frozen path:
-- the deploy gate parks and the operator approves under that ruling.
-- 1. controller_provision TEXT: 'integrated' | 'slot' | 'external' on sub-racks whose provision
--    is evidenced; NULL for every other row and for unknown cases. No CHECK (0063/0079 house
--    pattern): rowToComponentInput (src/lib/components/types.ts) narrows it on read against
--    CONTROLLER_PROVISIONS. Not in the 30-column CSV contract nor POWER_COMPONENT_COLUMNS, so no
--    writer sets or clears it.
-- 2. The 7 0080 sub-racks. Each value's evidence is on the vendor page already cited in that
--    row's source_citation (left unchanged); the evidence is quoted above each UPDATE.
-- 3. Three Eltek controllers, component_type 'controller', review_status 'unreviewed', vintage
--    'public-2026-10'. heat_load_w = the published power consumption (judgement: a controller
--    dissipates what it draws). weight is NULL: no source gives one (data gap; never invented).
--    series, voltage and price are NULL: not published on the cited pages. W x H x D maps to
--    width_mm, height_mm, depth_mm. Plain INSERT (0082 precedent): a pre-existing id fails loudly.
ALTER TABLE power_components ADD COLUMN controller_provision TEXT;

-- 241122.900: "controller slot (Smartpack S) + 5 rectifier positions"; chassis weight
-- "excluding rectifiers and controller".
UPDATE power_components SET controller_provision = 'slot' WHERE id = 'eltek-flatpack-s-shelf-1u-19in-5pos-ctrl';
-- 241122.901: "Controller | External controller" ("can be used with Compack, Smartpack S or
-- Smartpack2 controllers").
UPDATE power_components SET controller_provision = 'external' WHERE id = 'eltek-flatpack-s-shelf-1u-19in-6pos';
-- CTOS0201 / CTOS0301: "1 controller + 2/3 rectifiers"; weight "including controller".
UPDATE power_components SET controller_provision = 'integrated' WHERE id = 'eltek-flatpack-s-system-1u-19in-2pos';
UPDATE power_components SET controller_provision = 'integrated' WHERE id = 'eltek-flatpack-s-system-1u-19in-3pos';
-- MFGS0302.001 / .002: product name "…: Smartpack S, 10 x 2-pole load breakers…".
UPDATE power_components SET controller_provision = 'integrated' WHERE id = 'eltek-flatpack-s-24v-2u-19in-3pos-std';
UPDATE power_components SET controller_provision = 'integrated' WHERE id = 'eltek-flatpack-s-24v-2u-19in-3pos-lvbd';
-- CIO30402.4nnn: name "…Smartpack2 Touch controller…".
UPDATE power_components SET controller_provision = 'integrated' WHERE id = 'eltek-flatpack2-integrated-2u-19in-4pos';

INSERT INTO power_components (id, component_type, sector, tenant_id, manufacturer_id, model_number, name, width_mm, height_mm, depth_mm, weight, weight_unit, heat_load_w, source_citation, review_status, data_vintage) VALUES ('eltek-smartpack-s', 'controller', 'dc_power', NULL, (SELECT id FROM manufacturers WHERE name = 'Eltek'), '242100.410', 'Smartpack S controller (plug-in, occupies a Flatpack S shelf controller position)', 72.2, 43, 220.7, NULL, NULL, 3.1, 'https://www.delta-americas.com/en-US/products/eltek/smartpack-s (Smartpack S (Delta Americas product page): "Dimensions (W x H x D): 2.8 x 1.7 x 8.7 inch [72.2 x 43 x 220.7 mm]"; "Power Consumption: 3.1 W"; "Valid for part no. 242100.410M")', 'unreviewed', 'public-2026-10');
INSERT INTO power_components (id, component_type, sector, tenant_id, manufacturer_id, model_number, name, width_mm, height_mm, depth_mm, weight, weight_unit, heat_load_w, source_citation, review_status, data_vintage) VALUES ('eltek-smartpack-s-panelmount', 'controller', 'dc_power', NULL, (SELECT id FROM manufacturers WHERE name = 'Eltek'), '242100.415', 'Smartpack S Panel Mount controller', 232.2, 76.2, 33, NULL, NULL, 3.1, 'https://www.delta-americas.com/en-US/products/eltek/smartpack-s-panelmount (Smartpack S Panel Mount (Delta Americas product page): "[232.2 x 76.2 x 33 mm]"; "Power Consumption: 3.1 W"; "Valid for part no. 242100.415M")', 'unreviewed', 'public-2026-10');
INSERT INTO power_components (id, component_type, sector, tenant_id, manufacturer_id, model_number, name, width_mm, height_mm, depth_mm, weight, weight_unit, heat_load_w, source_citation, review_status, data_vintage) VALUES ('eltek-smartpack2-touch', 'controller', 'dc_power', NULL, (SELECT id FROM manufacturers WHERE name = 'Eltek'), '242100.510', 'Smartpack2 Touch controller', 174, 78, 41, NULL, NULL, 5.4, 'https://www.delta-americas.com/en-US/products/eltek/smartpack2-touch (Smartpack2 Touch (Delta Americas product page): "[174 x 78 x 41 mm]"; "Power Consumption: 5.4 W". The part number 242100.510 comes from the datasheet filename "…Smartpack2-Touch_242100.510.ds3…" and is not printed on the page)', 'unreviewed', 'public-2026-10');

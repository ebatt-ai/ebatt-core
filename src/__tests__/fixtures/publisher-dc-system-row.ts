/**
 * Shared DcSystemRow factory (EBATT-680 amendment A4). Every field the interface
 * requires is present, including `row_version`, so `tsc` fails if DcSystemRow
 * gains a field and a fixture forgets it. Later sprints reuse this factory.
 */
import type { DcSystemRow } from "@/lib/dc-systems/types";

export function makeDcSystemRow(overrides: Partial<DcSystemRow> = {}): DcSystemRow {
  return {
    id: 1,
    battery_voltage: 48,
    charger_amps: 50,
    battery_capacity_amp_hours: 200,
    charger_enclosure_height_mm: 500,
    charger_enclosure_width_mm: 400,
    charger_enclosure_depth_mm: 200,
    charger_enclosure_description: "Wall-mounted charger enclosure",
    battery_enclosure_height_mm: 600,
    battery_enclosure_width_mm: 500,
    battery_enclosure_depth_mm: 300,
    battery_enclosure_description: "Battery enclosure",
    charger_input_supply: 230,
    charger_input_mcb_poles_count: 2,
    charger_input_mcb_poles_rating: 32,
    vendor_description: "Fixture vendor description",
    country_of_origin: "NZ",
    origin_lat_lng: "1.342051, 103.942513",
    total_price: 1234,
    currency_type: "USD",
    review_status: "unreviewed",
    data_vintage: "2026-01-01",
    created_at: "2026-01-01T00:00:00.000Z",
    publisher_org_id: "org_kereru",
    manufacturer_id: null,
    system_code: "RA680-A",
    version: 1,
    status: "published",
    published_at: "2026-01-01T00:00:00.000Z",
    superseded_by: null,
    weight_kg: null,
    heat_output_w: null,
    battery_chemistry: null,
    battery_model: null,
    charger_model: null,
    market_countries: null,
    price_minor: null,
    row_version: 1,
    ...overrides,
  };
}

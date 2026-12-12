/**
 * Publisher single-row edit form mapping (EBATT-680 Sprint 5, spec §4.4).
 * Client-safe: no `server-only`. The route's parser does all coercion; this
 * module only turns a live row into text inputs and back.
 */
import { PUBLISHER_ROW_FIELDS, type PublisherDcSystemRow } from "./publisher-rows";
import type { DcSystemRow } from "./types";

export type PublisherRowField = (typeof PUBLISHER_ROW_FIELDS)[number];

/** Every schema field as a string input; "" = not stated (the parser maps it to undefined). */
export type PublisherRowFormValues = Record<PublisherRowField, string>;

/** Live row → form values. market_countries is stored as JSON text (types.ts:80-81,
 *  publisher-rows.ts:76-79) and edited as "AU; NZ", the CSV form the schema parses (:35-43). */
export function rowToFormValues(row: DcSystemRow): PublisherRowFormValues {
  const values = {} as PublisherRowFormValues;
  for (const field of PUBLISHER_ROW_FIELDS) {
    const raw = (row as unknown as Record<string, unknown>)[field];
    values[field] =
      field === "market_countries"
        ? marketCountriesText(row.market_countries)
        : raw == null
          ? ""
          : String(raw);
  }
  return values;
}

/** Stored `'["AU","NZ"]'` → `"AU; NZ"`; malformed or non-array JSON shows empty. */
function marketCountriesText(stored: string | null): string {
  if (stored === null) return "";
  try {
    const codes: unknown = JSON.parse(stored);
    return Array.isArray(codes)
      ? codes.filter((c): c is string => typeof c === "string").join("; ")
      : "";
  } catch (_error: unknown) {
    return ""; // malformed stored JSON: show empty, the preview's diff then names the field
  }
}

/** Form values → the JSON `row` body: every field as text (the route's parser does the coercion). */
export function formValuesToRow(values: PublisherRowFormValues): Record<string, string> {
  return Object.fromEntries(PUBLISHER_ROW_FIELDS.map((f) => [f, values[f]]));
}

/** Field labels in schema order; `system_code` is the match key and renders read-only. */
export const PUBLISHER_ROW_LABELS = {
  battery_voltage: "Battery voltage (V)",
  charger_amps: "Charger current (A)",
  battery_capacity_amp_hours: "Battery capacity (Ah)",
  charger_enclosure_height_mm: "Charger enclosure height (mm)",
  charger_enclosure_width_mm: "Charger enclosure width (mm)",
  charger_enclosure_depth_mm: "Charger enclosure depth (mm)",
  charger_enclosure_description: "Charger enclosure description",
  battery_enclosure_height_mm: "Battery enclosure height (mm)",
  battery_enclosure_width_mm: "Battery enclosure width (mm)",
  battery_enclosure_depth_mm: "Battery enclosure depth (mm)",
  battery_enclosure_description: "Battery enclosure description",
  charger_input_supply: "Charger input supply (phases, 1–3)",
  charger_input_mcb_poles_count: "Charger input MCB poles",
  charger_input_mcb_poles_rating: "Charger input MCB rating (A)",
  vendor_description: "Vendor description",
  country_of_origin: "Country of origin",
  origin_lat_lng: 'Origin "lat, lng"',
  total_price: "List price",
  currency_type: "Currency (USD or AUD)",
  capacity_rate_hours: "Capacity rating rate (h)",
  end_cell_voltage: "Capacity end voltage (V per cell)",
  capacity_ref_temp_c: "Capacity reference temperature (°C)",
  system_code: "System code",
  battery_chemistry: "Battery chemistry (optional)",
  battery_model: "Battery model (optional)",
  charger_model: "Charger model (optional)",
  weight_kg: "Weight (kg, optional)",
  heat_output_w: "Heat output (W, optional)",
  market_countries: "Market countries (e.g. AU; NZ, optional)",
} as const satisfies Record<keyof PublisherDcSystemRow, string>;

/** The edit form's field order: system_code first (read-only match key), then schema order. */
export const PUBLISHER_ROW_FORM_ORDER: readonly PublisherRowField[] = [
  "system_code",
  ...PUBLISHER_ROW_FIELDS.filter((field) => field !== "system_code"),
];

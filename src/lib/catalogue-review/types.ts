/**
 * EBATT-711 Sprint 2 (spec §4.2): the catalogue review module's vocabularies and shapes.
 *
 * Plain D1 plumbing — no `server-only` (the `src/lib/dc-systems/review-queue.ts` precedent). Module
 * types stay in the module; `generated/types.ts` and `schema/definitions.json` are not edited.
 *
 * Two pins hold this file to the database and to the app layer:
 * - `REVIEW_GUARD_MESSAGES` and `REVIEW_GUARD_TRIGGERS` are drift-tested against the RAISE texts and
 *   CREATE TRIGGER names of the three review migrations (`_catalogue-reviews.sql`, since EBATT-715
 *   `_battery-review-status.sql`, since EBATT-725 `_dc-systems-rating-basis.sql`) (drift case 4).
 *   `dc_systems_row_version` is created by the rating-basis migration too but is not a review guard,
 *   so the drift test sets it aside by name.
 * - `REVIEW_STATUSES` is parity-tested against `COMPONENT_REVIEW_STATUSES`,
 *   `CABINET_REVIEW_STATUSES` and `DC_SYSTEM_REVIEW_STATUSES` (drift case 5). MT_DV_S9 (dc_systems)
 *   closes this vocabulary in EBATT-725 Sprint 4.
 */

/** The tables the reviewer action covers (MT_DV_S9 adds dc_systems). */
export const REVIEWABLE_TABLES = ["power_components", "cabinets", "batteries", "dc_systems"] as const;
export type ReviewableTable = (typeof REVIEWABLE_TABLES)[number];

/** Equal to COMPONENT_REVIEW_STATUSES, CABINET_REVIEW_STATUSES and DC_SYSTEM_REVIEW_STATUSES (parity test). */
export const REVIEW_STATUSES = ["unreviewed", "verified", "flagged"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_ACTIONS = ["review", "lapse"] as const;
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

export type AttestedValue = string | number | null;
export type AttestedValues = Readonly<Record<string, AttestedValue>>;

/** One engineering value a datasheet states. `unit` null = unitless or carried by another column. */
export interface AttestedColumn {
  readonly column: string;
  readonly label: string;
  readonly unit: string | null;
  readonly kind: "number" | "text";
}

/**
 * A child table attested as a whole (EBATT-715, DV-2): a review compares the tuples the reviewer was
 * shown with the stored ones, in both directions. Every column is numeric; a tuple lists them in
 * `columns` order and its first `keyColumnCount` values identify it.
 */
export interface AttestedSet {
  /** Key under rows[].sets in the request and in attested_json. */
  readonly key: string;
  readonly table: string;
  readonly parentColumn: string;
  readonly columns: readonly AttestedColumn[];
  readonly keyColumnCount: number;
  readonly maxRows: number;
}
export type AttestedSetTuple = readonly number[];
export type AttestedSets = Readonly<Record<string, readonly AttestedSetTuple[]>>;

export interface ReviewableTableDescriptor {
  readonly table: ReviewableTable;
  readonly label: string;
  /** Product id = productIdPrefix + row id (migration 0097). */
  readonly productIdPrefix: string;
  readonly nameColumn: string;
  readonly columns: readonly AttestedColumn[];
  /** Child tables attested as sets (batteries: the discharge table). */
  readonly sets?: readonly AttestedSet[];
  /** Row ids are INTEGER keys sent as canonical decimal strings. */
  readonly integerIds?: boolean;
}

/** The RAISE texts of migration 0102; a drift test asserts each appears there verbatim. */
export const REVIEW_GUARD_MESSAGES = {
  appendOnly: "catalogue_reviews is append-only",
  vocabulary: "catalogue review: unknown action or status",
  lapseShape: "catalogue review: a lapse only returns a row to unreviewed",
  reviewer: "catalogue review: the reviewer is not operator staff",
  evidence: "catalogue review: verified needs an evidence title, a document date and a source",
  raise: "catalogue review: a raised review_status needs a fresh review record",
  newRow: "catalogue review: a new catalogue row enters unreviewed",
  product: "catalogue review: a product review_status must equal its source row",
} as const;

/** Every trigger the three review migrations create (the migrations-apply test and RA-711h read this). */
export const REVIEW_GUARD_TRIGGERS = [
  "catalogue_reviews_no_update",
  "catalogue_reviews_no_delete",
  "catalogue_reviews_insert_guard",
  "power_components_review_raise_guard",
  "power_components_review_insert_guard",
  "power_components_review_lapse",
  "cabinets_review_raise_guard",
  "cabinets_review_insert_guard",
  "cabinets_review_lapse",
  "batteries_review_raise_guard",
  "batteries_review_insert_guard",
  "batteries_review_lapse",
  "products_review_status_insert_guard",
  "products_review_status_update_guard",
  "dc_systems_review_raise_guard",
  "dc_systems_review_insert_guard",
  "dc_systems_review_lapse",
] as const;

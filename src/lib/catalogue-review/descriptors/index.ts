/**
 * EBATT-711 Sprint 2 (spec §4.3): the descriptor index the reviewer console (MT_DV_S5) and the
 * Sprint 3 writer read. EBATT-715 Sprint 3 adds `batteries` (mt-dv MT_DV_S6).
 * EBATT-725 Sprint 4 adds `dc_systems` (mt-dv MT_DV_S9).
 *
 * Table and column names reach SQL only from these literals — `attestedColumnNames` is the single
 * source a future statement builder may interpolate, and the drift test pins every descriptor to
 * the review migrations. MT_DV_S5 must not need to edit this file.
 */
import type { AttestedSet, ReviewableTable, ReviewableTableDescriptor } from "../types";
import { REVIEWABLE_TABLES } from "../types";
import { POWER_COMPONENTS_DESCRIPTOR } from "./power-components";
import { CABINETS_DESCRIPTOR } from "./cabinets";
import { BATTERIES_DESCRIPTOR } from "./batteries";
import { DC_SYSTEMS_DESCRIPTOR } from "./dc-systems";

export const REVIEW_DESCRIPTORS: Readonly<Record<ReviewableTable, ReviewableTableDescriptor>> = {
  power_components: POWER_COMPONENTS_DESCRIPTOR,
  cabinets: CABINETS_DESCRIPTOR,
  batteries: BATTERIES_DESCRIPTOR,
  dc_systems: DC_SYSTEMS_DESCRIPTOR,
};

export function isReviewableTable(value: string): value is ReviewableTable {
  return (REVIEWABLE_TABLES as readonly string[]).includes(value);
}

/** Column names in descriptor order. Table and column names reach SQL only from these literals. */
export function attestedColumnNames(table: ReviewableTable): readonly string[] {
  return REVIEW_DESCRIPTORS[table].columns.map((c) => c.column);
}

/** The sets attested for `table` (none for components and cabinets). */
export function attestedSets(table: ReviewableTable): readonly AttestedSet[] {
  return REVIEW_DESCRIPTORS[table].sets ?? [];
}

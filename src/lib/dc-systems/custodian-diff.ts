/**
 * Custodian catalogue diff (EBATT-717; DV-11; ADR-054 rule 2 as amended). Pure: the operator's file
 * against the live custodian rows, keyed on system_code. Reuses diffPublisherRows once per
 * data_vintage group with scope "rows", so every row's vintage is compared with its own live row's,
 * never with one upload-level value (publisher-diff.ts:89); a live code absent from the whole file
 * is withdrawn.
 */
import type { z } from "zod";
import type { dcSystemCsvRowObject } from "./csv-import";
import { diffPublisherRows, type PublisherDiff, type PublisherState } from "./publisher-diff";
import type { PublisherDcSystemRow } from "./publisher-rows";

export type CustodianRow = z.infer<typeof dcSystemCsvRowObject> & { system_code: string };

export interface CustodianDiff extends PublisherDiff {
  vintageByCode: ReadonlyMap<string, string>;
}

/** The fields diffPublisherRows compares: review_status is never compared, vintage is per group. */
function toDiffRow(row: CustodianRow): PublisherDcSystemRow {
  const { review_status: _reviewStatus, data_vintage: _dataVintage, ...compared } = row;
  return compared;
}

export function diffCustodianRows(
  incoming: readonly CustodianRow[],
  state: PublisherState,
): CustodianDiff {
  const groups = new Map<string, CustodianRow[]>();
  for (const row of incoming) groups.set(row.data_vintage, [...(groups.get(row.data_vintage) ?? []), row]);
  const diff: CustodianDiff = {
    new: [], changed: [], unchanged: [], withdrawn: [],
    vintageByCode: new Map(incoming.map((row) => [row.system_code, row.data_vintage])),
  };
  for (const [dataVintage, rows] of groups) {
    const part = diffPublisherRows(rows.map(toDiffRow), state, { scope: "rows", dataVintage });
    diff.new.push(...part.new);
    diff.changed.push(...part.changed);
    diff.unchanged.push(...part.unchanged);
  }
  const codes = new Set(incoming.map((row) => row.system_code));
  for (const live of state.live) {
    if (live.system_code !== null && live.status === "published" && !codes.has(live.system_code)) {
      diff.withdrawn.push({ systemCode: live.system_code, id: live.id, version: live.version });
    }
  }
  return diff;
}

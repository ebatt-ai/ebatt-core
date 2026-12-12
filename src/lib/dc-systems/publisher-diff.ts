/**
 * Pure publisher catalogue diff (EBATT-671 Sprint 2, spec §4.4): incoming
 * validated rows against the publisher's D1 state → new / changed /
 * unchanged / withdrawn. No D1, no `server-only`: this module never reads or
 * writes a database. Field comparison goes through PUBLISHER_ROW_FIELDS
 * (schema order) and marketCountriesToDb so the diff agrees byte-for-byte
 * with the Sprint 3 write. `hashPublisherDiff` (Sprint 4): SHA-256 over a
 * sorted, array-canonical form.
 */
import type { PublisherDcSystemRow } from "./publisher-rows";
import { marketCountriesToDb, PUBLISHER_ROW_FIELDS } from "./publisher-rows";
import type { DcSystemRow } from "./types";

/** "range": the upload is the publisher's whole range (CSV) → absent live codes are withdrawn.
 *  "rows": the upload names only these rows (form) → never withdraws. */
export type PublisherDiffScope = "range" | "rows";

/** The publisher's D1 state as loadPublisherState (§4.5) reads it. */
export interface PublisherState {
  /** Live rows (status pending_review | published, system_code NOT NULL). */
  live: DcSystemRow[];
  /** Highest version per system_code across every status. */
  maxVersionByCode: ReadonlyMap<string, number>;
  /** Any row of this org has ever had published_at set. */
  hasPublication: boolean;
}

export interface PublisherDiffNew {
  systemCode: string;
  version: number;
  row: PublisherDcSystemRow;
}

export interface PublisherDiffChanged {
  systemCode: string;
  fromId: number;
  fromVersion: number;
  fromStatus: LiveStatus;
  /** fromVersion when fromStatus is pending_review (rewritten in place), else max + 1. */
  version: number;
  /** Compared field names that differ, in publisherDcSystemRowSchema order, plus "data_vintage". */
  fields: string[];
  row: PublisherDcSystemRow;
}

export interface PublisherDiffWithdrawn {
  systemCode: string;
  id: number;
  version: number;
}

export interface PublisherDiff {
  new: PublisherDiffNew[];
  changed: PublisherDiffChanged[];
  unchanged: string[];
  withdrawn: PublisherDiffWithdrawn[];
}

type LiveStatus = "pending_review" | "published";

function isLiveStatus(status: string): status is LiveStatus {
  return status === "pending_review" || status === "published";
}

/** undefined ≡ NULL; market_countries compares through marketCountriesToDb. */
function sameValue(
  field: keyof PublisherDcSystemRow,
  incoming: PublisherDcSystemRow,
  live: DcSystemRow,
): boolean {
  if (field === "market_countries") {
    return marketCountriesToDb(incoming.market_countries) === live.market_countries;
  }
  const liveValue = live[field as keyof DcSystemRow];
  return (incoming[field] ?? null) === (liveValue ?? null);
}

/** Fields that differ, in schema order, plus data_vintage when the upload's differs. */
function changedFields(
  row: PublisherDcSystemRow,
  live: DcSystemRow,
  dataVintage: string,
): string[] {
  const fields: string[] = [];
  for (const field of PUBLISHER_ROW_FIELDS) {
    if (field === "system_code") continue; // the match key, always equal
    if (!sameValue(field, row, live)) fields.push(field);
  }
  if (live.data_vintage !== dataVintage) fields.push("data_vintage");
  return fields;
}

/** Pure. Compares every incoming field and data_vintage; range scope withdraws absent live codes. */
export function diffPublisherRows(
  incoming: readonly PublisherDcSystemRow[],
  state: PublisherState,
  options: { scope: PublisherDiffScope; dataVintage: string },
): PublisherDiff {
  const liveByCode = new Map<string, DcSystemRow>();
  for (const row of state.live) {
    if (row.system_code !== null && isLiveStatus(row.status)) liveByCode.set(row.system_code, row);
  }
  const diff: PublisherDiff = { new: [], changed: [], unchanged: [], withdrawn: [] };
  for (const row of incoming) {
    const live = liveByCode.get(row.system_code);
    const nextVersion = (state.maxVersionByCode.get(row.system_code) ?? 0) + 1;
    if (live === undefined) {
      diff.new.push({ systemCode: row.system_code, version: nextVersion, row });
      continue;
    }
    const fields = changedFields(row, live, options.dataVintage);
    if (fields.length === 0) {
      diff.unchanged.push(row.system_code);
      continue;
    }
    const fromStatus = live.status as LiveStatus;
    diff.changed.push({
      systemCode: row.system_code,
      fromId: live.id,
      fromVersion: live.version,
      fromStatus,
      version: fromStatus === "pending_review" ? live.version : nextVersion,
      fields,
      row,
    });
  }
  if (options.scope === "range") {
    const incomingCodes = new Set(incoming.map((row) => row.system_code));
    for (const live of state.live) {
      const code = live.system_code;
      if (code !== null && isLiveStatus(live.status) && !incomingCodes.has(code)) {
        diff.withdrawn.push({ systemCode: code, id: live.id, version: live.version });
      }
    }
  }
  return diff;
}

/** A row as the write stores it, in PUBLISHER_ROW_FIELDS order: key order in
 *  the caller's object cannot change the hash, and market_countries follows
 *  the same storage rule as the diff and the write. */
function canonicalRow(row: PublisherDcSystemRow): (string | number | null)[] {
  return PUBLISHER_ROW_FIELDS.map((field) =>
    field === "market_countries"
      ? marketCountriesToDb(row.market_countries)
      : row[field] ?? null,
  );
}

function bySystemCode<T extends { systemCode: string }>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) =>
    a.systemCode < b.systemCode ? -1 : a.systemCode > b.systemCode ? 1 : 0,
  );
}

/**
 * SHA-256 (lower-case hex) over the previewed diff and vintage, so a confirm
 * proves it writes the state the publisher saw. Each list is sorted by
 * system_code because `loadPublisherState`'s live SELECT has no ORDER BY, and
 * `unchanged` is excluded because it writes nothing.
 */
export async function hashPublisherDiff(
  diff: PublisherDiff,
  dataVintage: string,
): Promise<string> {
  const payload = JSON.stringify({
    dataVintage,
    new: bySystemCode(diff.new).map((entry) => [
      entry.systemCode,
      entry.version,
      canonicalRow(entry.row),
    ]),
    changed: bySystemCode(diff.changed).map((entry) => [
      entry.systemCode,
      entry.fromId,
      entry.fromVersion,
      entry.fromStatus,
      entry.version,
      entry.fields,
      canonicalRow(entry.row),
    ]),
    withdrawn: bySystemCode(diff.withdrawn).map((entry) => [
      entry.systemCode,
      entry.id,
      entry.version,
    ]),
  });
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(payload),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Queries for the publisher console (EBATT-677 Sprints 2–3, spec §4.3): the
 * console's reads and its one write. `publisher-queries.ts` is already over the
 * 300-line cap, so they live here instead of extending it. Client-safe plain
 * data plumbing, no `server-only` (the `queries.ts` precedent). No `users`
 * column is ever selected; the list is the caller's own rows, so no join is
 * needed either. The write goes only through `applyPublisherDiff`'s guarded
 * statement, and its count comes from `applyPublisherDiff` (A8).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import type { PublisherDiff } from "./publisher-diff";
import { applyPublisherDiff, loadPublisherState, type PublisherActor } from "./publisher-queries";
import { DC_SYSTEM_STATUSES, type DcSystemRow, type DcSystemStatus } from "./types";

/** "live" = pending_review + published; "all" = every status (version history). */
export type PublisherListStatus = "live" | "all" | DcSystemStatus;

/** The three filters the console list route accepts. */
export interface PublisherListFilter {
  status: PublisherListStatus;
  batteryVoltage?: number;
  systemCode?: string;
}

/** A publisher's range is capped at PUBLISHER_UPLOAD_MAX_ROWS (500,
 *  publisher-rows.ts:17) live rows; history can exceed it, so the list is
 *  bounded and reports truncation. */
export const PUBLISHER_LIST_LIMIT = 1000;

/** The bounded rows plus whether the bound cut the result. */
export interface PublisherListResult {
  rows: DcSystemRow[];
  truncated: boolean;
}

/** Resolve the status filter to concrete statuses. `null` means no clause
 *  ("all"); every element otherwise comes from DC_SYSTEM_STATUSES only, so the
 *  vocabulary cannot drift ("live" is pending_review + published). */
function statusesFor(status: PublisherListStatus): readonly DcSystemStatus[] | null {
  if (status === "live") return DC_SYSTEM_STATUSES.filter((s) => s === "pending_review" || s === "published");
  if (status === "all") return null;
  return [status];
}

/**
 * A publisher org's own rows: pending_review + published by default, every
 * version of a code with "all", optionally narrowed by voltage or code.
 * The SQL is built from fixed fragments only and every value is bound; A5's
 * `system_code IS NOT NULL` lets the partial owner index
 * (migrations/0090:42-43) apply, and custodian rows are NULL-coded.
 * `org_ebatt` is refused as defence in depth: the route already refuses the
 * custodian before this function, and its rows are not publisher rows.
 */
export async function listPublisherSystems(
  db: D1Database,
  orgId: string,
  filter: PublisherListFilter,
): Promise<PublisherListResult> {
  if (orgId === OPERATOR_ORG_ID) {
    throw new Error("listPublisherSystems: org_ebatt is the custodian, not a publisher");
  }

  const clauses = ["publisher_org_id = ?", "system_code IS NOT NULL"];
  const binds: (string | number)[] = [orgId];

  const statuses = statusesFor(filter.status);
  if (statuses !== null) {
    clauses.push(`status IN (${statuses.map(() => "?").join(", ")})`);
    binds.push(...statuses);
  }
  if (filter.batteryVoltage !== undefined) {
    clauses.push("battery_voltage = ?");
    binds.push(filter.batteryVoltage);
  }
  if (filter.systemCode !== undefined) {
    clauses.push("system_code = ?");
    binds.push(filter.systemCode);
  }

  const result = await db
    .prepare(
      `SELECT * FROM dc_systems WHERE ${clauses.join(" AND ")} ` +
        "ORDER BY system_code, version DESC LIMIT ?",
    )
    .bind(...binds, PUBLISHER_LIST_LIMIT + 1)
    .all<DcSystemRow>();
  const all = (result.results as DcSystemRow[]) ?? [];
  return {
    rows: all.slice(0, PUBLISHER_LIST_LIMIT),
    truncated: all.length > PUBLISHER_LIST_LIMIT,
  };
}

/** One withdrawn row; `rows` in the outcome is ordered highest version first. */
export interface PublisherWithdrawnRow {
  id: number;
  version: number;
}

/** Every result `withdrawPublisherSystem` can report (spec §4.3, A4). */
export type PublisherWithdrawOutcome =
  | { kind: "withdrawn"; systemCode: string; withdrawn: number; rows: PublisherWithdrawnRow[] }
  | { kind: "not_found" }                                   // no live row with that code in this org; nothing written
  | { kind: "forbidden" }                                   // actor guard failed; nothing written
  | { kind: "conflict"; reason: "state" | "unique" }        // status guard abort; nothing written
  | { kind: "not_applied" }                                 // batch committed, 0 rows changed; nothing written
  | { kind: "partial"; withdrawn: number; planned: number }; // batch committed, some rows changed

/**
 * Withdraw every live row of one system code through EBATT-671's guarded
 * withdraw UPDATE (A4: a partial upload can leave two live rows of a code).
 * The org always comes from the caller; a code of another org, an unknown code
 * and an already withdrawn/superseded-only code are all `not_found`.
 * `withdrawn` is `applyPublisherDiff`'s count, never `meta.changes` arithmetic
 * or `targets.length` (A8). Superseded history is untouched.
 */
export async function withdrawPublisherSystem(
  db: D1Database,
  actor: PublisherActor,
  systemCode: string,
): Promise<PublisherWithdrawOutcome> {
  const state = await loadPublisherState(db, actor.orgId); // throws for org_ebatt (defence in depth)
  const targets = state.live
    .filter((row) => row.system_code === systemCode)
    .sort((a, b) => b.version - a.version);
  if (targets.length === 0) return { kind: "not_found" };

  const diff: PublisherDiff = {
    new: [],
    changed: [],
    unchanged: [],
    withdrawn: targets.map((row) => ({ systemCode, id: row.id, version: row.version })),
  };
  // Neither option is read by the withdraw statement; both are required by the type.
  const outcome = await applyPublisherDiff(db, actor, diff, {
    dataVintage: targets[0].data_vintage,
    publish: state.hasPublication,
  });
  if (outcome.kind === "forbidden") return { kind: "forbidden" };
  if (outcome.kind === "conflict") return { kind: "conflict", reason: outcome.reason };
  const withdrawn = outcome.result.withdrawn;
  if (withdrawn === 0) return { kind: "not_applied" };
  if (!outcome.result.complete) {
    return { kind: "partial", withdrawn, planned: targets.length };
  }
  return {
    kind: "withdrawn",
    systemCode,
    withdrawn,
    rows: targets.map(({ id, version }) => ({ id, version })),
  };
}

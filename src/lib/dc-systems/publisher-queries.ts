/**
 * Publisher catalogue D1 read/write (EBATT-671 Sprint 3, spec §4.5 as amended
 * by A1/A4/A6/A10): load a publisher's versioned state in one batch and apply
 * a diff in one guarded, transactional batch. Client-safe plain data plumbing,
 * no `server-only` (the queries.ts precedent); its only runtime importer is
 * Sprint 4's upload route.
 *
 * A1: every statement carries the actor guard (owner/admin membership, active
 * C1 grant, active org) inside the write and writes its new status through
 * `CASE WHEN <guard> THEN <status> END` into the NOT NULL `status` column, so
 * a failed guard raises a constraint error and D1 rolls the whole batch back.
 * Counts come from each statement's `RETURNING id` rows, never from the diff. `meta.changes`
 * is not usable: on workerd D1 it also counts the 0092 `dc_systems_row_version` trigger's
 * write, so a one-row rewrite reports 2 and a three-row withdraw reports 6 (EBATT-676).
 */
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
} from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { dcSystemRegistryStatements } from "@/lib/products/registry-writer";
import type { PublisherDiff, PublisherDiffChanged, PublisherState } from "./publisher-diff";
import { marketCountriesToDb, type PublisherDcSystemRow } from "./publisher-rows";
import {
  INSERT_COLS,
  INSERT_FIELD_ORDER,
  toBindValues,
  type DcSystemInsertRow,
} from "./queries";
import type { DcSystemRow } from "./types";

/** A1: owner/admin member + active C1 grant + active org, evaluated inside every write. */
const ACTOR_GUARD =
  "EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ?1 AND m.org_id = ?2 AND m.role IN ('owner','admin')) " +
  "AND EXISTS (SELECT 1 FROM capability_grants g WHERE g.org_id = ?2 AND g.capability = 'C1' AND g.status = 'active') " +
  "AND EXISTS (SELECT 1 FROM organisations o WHERE o.id = ?2 AND o.status = 'active')";
const SHARED_BINDS = 3; // ?1 userId, ?2 orgId, ?3 status
const ROW_BINDS = 8; // publisher columns after INSERT_COLS: code, version + 6 fields
const PER_ROW_BINDS = INSERT_FIELD_ORDER.length + ROW_BINDS; // 32
const PUBLISHER_ROWS_PER_INSERT = 3; // 3 + 3 × 32 = 99 ≤ 100 (D1 bind limit, A4)
const ID_FIRST_PARAM = 3; // supersede/withdraw reuse ?1 userId and ?2 orgId
const ID_CHUNK = 98; // ?1 ?2 + 98 ids = 100 binds
const REWRITE_ID_PARAM = SHARED_BINDS + 1; // ?4
const REWRITE_FIRST_ROW_PARAM = SHARED_BINDS + 2; // ?5
const EXTRA_FIRST_PARAM = REWRITE_FIRST_ROW_PARAM + INSERT_FIELD_ORDER.length; // ?29 version
/** Highest version of the same (org, code) — the row the INSERT just wrote. */
const NEWER_ID =
  "(SELECT n.id FROM dc_systems n WHERE n.publisher_org_id = ?2 AND n.system_code = dc_systems.system_code " +
  "AND n.version = (SELECT MAX(x.version) FROM dc_systems x WHERE x.publisher_org_id = ?2 " +
  "AND x.system_code = dc_systems.system_code))";

/** A1 guard abort: "state" is the NOT NULL status lever, "unique" the index. */
type AbortKind = "state" | "unique";

/** A statement plus the row count it is planned to change (A1 `complete`). */
interface PlannedStatement {
  statement: D1PreparedStatement;
  group: "insert" | "rewrite" | "supersede" | "withdraw";
  planned: number;
}

export interface PublisherActor {
  orgId: string;
  userId: string;
}

export interface PublisherApplyResult {
  inserted: number;
  rewritten: number;
  superseded: number;
  withdrawn: number;
  writtenStatus: "pending_review" | "published";
  /** true only when every statement changed exactly the rows it planned (A1). */
  complete: boolean;
}

export type PublisherApplyOutcome =
  | { kind: "applied"; result: PublisherApplyResult }
  | { kind: "forbidden" } // actor guard failed; nothing written
  | { kind: "conflict"; reason: "state" | "unique" }; // status guard / unique index; nothing written

/** The custodian path owns org_ebatt rows; this module must never touch them. */
function assertNotCustodian(orgId: string): void {
  if (orgId === OPERATOR_ORG_ID) {
    throw new Error("publisher path never touches the operator custodian");
  }
}

/** The 24 base INSERT values with review_status/data_vintage merged in (A10). */
function insertValues(row: PublisherDcSystemRow, dataVintage: string): (string | number | null)[] {
  const base: Record<string, string | number> = {};
  for (const key of INSERT_FIELD_ORDER) {
    if (key === "review_status" || key === "data_vintage") continue;
    base[key] = (row as unknown as Record<string, string | number>)[key];
  }
  base.review_status = "unreviewed";
  base.data_vintage = dataVintage;
  return toBindValues(base as unknown as DcSystemInsertRow);
}

/** The 32 per-row bind values in INSERT order (A4): 24 base + code/version + 6 fields. */
function rowValues(row: PublisherDcSystemRow, version: number, dataVintage: string): unknown[] {
  return [
    ...insertValues(row, dataVintage),
    row.system_code,
    version,
    row.weight_kg ?? null,
    row.heat_output_w ?? null,
    row.battery_chemistry ?? null,
    row.battery_model ?? null,
    row.charger_model ?? null,
    marketCountriesToDb(row.market_countries),
  ];
}

/** One INSERT tuple for a row whose first bind is `first`; reuses ?1 ?2 ?3 and
 *  the row's own vendor_description/total_price indices (A10, no extra binds). */
function insertTuple(first: number): string {
  const base = Array.from({ length: INSERT_FIELD_ORDER.length }, (_, i) => `?${first + i}`).join(", ");
  const vendor = first + INSERT_FIELD_ORDER.indexOf("vendor_description");
  const total = first + INSERT_FIELD_ORDER.indexOf("total_price");
  const code = first + INSERT_FIELD_ORDER.length;
  const version = code + 1;
  const rest = [version + 1, version + 2, version + 3, version + 4, version + 5, version + 6];
  return (
    `(${base}, ?2, ?${code}, ?${version}, CASE WHEN ${ACTOR_GUARD} THEN ?3 END, ` +
    `CASE WHEN ?3 = 'published' THEN datetime('now') END, ` +
    `(SELECT mf.id FROM manufacturers mf WHERE mf.org_id = ?2 AND mf.name = ?${vendor}), ` +
    `CAST(ROUND(?${total} * 100) AS INTEGER), ${rest.map((n) => `?${n}`).join(", ")})`
  );
}

const INSERT_COLUMNS =
  `${INSERT_COLS}, publisher_org_id, system_code, version, status, published_at, ` +
  "manufacturer_id, price_minor, weight_kg, heat_output_w, battery_chemistry, " +
  "battery_model, charger_model, market_countries";

/** INSERT statements in chunks of PUBLISHER_ROWS_PER_INSERT (A4). */
function insertStatements(
  db: D1Database,
  actor: PublisherActor,
  entries: readonly { row: PublisherDcSystemRow; version: number }[],
  status: "pending_review" | "published",
  dataVintage: string,
): PlannedStatement[] {
  const out: PlannedStatement[] = [];
  for (let i = 0; i < entries.length; i += PUBLISHER_ROWS_PER_INSERT) {
    const chunk = entries.slice(i, i + PUBLISHER_ROWS_PER_INSERT);
    const tuples = chunk
      .map((_, index) => insertTuple(SHARED_BINDS + index * PER_ROW_BINDS + 1))
      .join(", ");
    const binds = [
      actor.userId,
      actor.orgId,
      status,
      ...chunk.flatMap((entry) => rowValues(entry.row, entry.version, dataVintage)),
    ];
    out.push({
      statement: db
        .prepare(`INSERT INTO dc_systems (${INSERT_COLUMNS}) VALUES ${tuples} RETURNING id`)
        .bind(...binds),
      group: "insert",
      planned: chunk.length,
    });
  }
  return out;
}

/** One pending-row rewrite (in place, version unchanged); `status` in the CASE
 *  reads the OLD value, which is what makes it a state guard. */
function rewriteStatement(
  db: D1Database,
  actor: PublisherActor,
  entry: PublisherDiffChanged,
  status: "pending_review" | "published",
  dataVintage: string,
): PlannedStatement {
  const values = rowValues(entry.row, entry.version, dataVintage);
  const perRow = [...values.slice(0, INSERT_FIELD_ORDER.length), ...values.slice(INSERT_FIELD_ORDER.length + 1)];
  const sets = INSERT_FIELD_ORDER.map((column, i) => `${column} = ?${REWRITE_FIRST_ROW_PARAM + i}`);
  const extra = ["version", "weight_kg", "heat_output_w", "battery_chemistry", "battery_model", "charger_model", "market_countries"]
    .map((column, i) => `${column} = ?${EXTRA_FIRST_PARAM + i}`);
  const vendor = REWRITE_FIRST_ROW_PARAM + INSERT_FIELD_ORDER.indexOf("vendor_description");
  const total = REWRITE_FIRST_ROW_PARAM + INSERT_FIELD_ORDER.indexOf("total_price");
  const sql =
    `UPDATE dc_systems SET ${[...sets, ...extra].join(", ")}, ` +
    `manufacturer_id = (SELECT mf.id FROM manufacturers mf WHERE mf.org_id = ?2 AND mf.name = ?${vendor}), ` +
    `price_minor = CAST(ROUND(?${total} * 100) AS INTEGER), ` +
    `status = CASE WHEN ${ACTOR_GUARD} AND status = 'pending_review' THEN ?3 END, ` +
    `published_at = CASE WHEN ?3 = 'published' THEN datetime('now') END ` +
    `WHERE id = ?${REWRITE_ID_PARAM} AND publisher_org_id = ?2 RETURNING id`;
  return {
    statement: db.prepare(sql).bind(actor.userId, actor.orgId, status, entry.fromId, ...perRow),
    group: "rewrite",
    planned: 1,
  };
}

/** Set-based UPDATE over id chunks of ID_CHUNK (A4). */
function idChunkStatements(
  db: D1Database,
  actor: PublisherActor,
  ids: readonly number[],
  sqlFor: (placeholders: string) => string,
  group: "supersede" | "withdraw",
): PlannedStatement[] {
  const out: PlannedStatement[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    const placeholders = chunk.map((_, index) => `?${ID_FIRST_PARAM + index}`).join(", ");
    out.push({
      statement: db.prepare(`${sqlFor(placeholders)} RETURNING id`).bind(actor.userId, actor.orgId, ...chunk),
      group,
      planned: chunk.length,
    });
  }
  return out;
}

/** A1 abort classification; `includes` because D1 prefixes the SQLite message. */
function isConstraintAbort(error: unknown): AbortKind | null {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("NOT NULL constraint failed: dc_systems.status")) return "state";
  if (message.includes("UNIQUE constraint failed")) return "unique";
  return null;
}

/** Two SELECTs in one db.batch (one consistent read). Throws for org_ebatt. */
export async function loadPublisherState(db: D1Database, orgId: string): Promise<PublisherState> {
  assertNotCustodian(orgId);
  const results = await db.batch([
    db
      .prepare(
        "SELECT * FROM dc_systems WHERE publisher_org_id = ? AND system_code IS NOT NULL " +
          "AND status IN ('pending_review', 'published')",
      )
      .bind(orgId),
    db
      .prepare(
        "SELECT system_code, MAX(version) AS max_version, MAX(published_at IS NOT NULL) AS ever_published " +
          "FROM dc_systems WHERE publisher_org_id = ? AND system_code IS NOT NULL GROUP BY system_code",
      )
      .bind(orgId),
  ]);
  const live = (results[0]?.results as DcSystemRow[] | undefined) ?? [];
  const versions = (results[1]?.results as { system_code: string; max_version: number; ever_published: number }[] | undefined) ?? [];
  return {
    live,
    maxVersionByCode: new Map(versions.map((row) => [row.system_code, Number(row.max_version)])),
    hasPublication: versions.some((row) => Number(row.ever_published) === 1),
  };
}

/** The A1 re-read: true only when the actor may still write this org's catalogue. */
export async function canWritePublisherCatalogue(db: D1Database, actor: PublisherActor): Promise<boolean> {
  const row = await db.prepare(`SELECT 1 AS ok WHERE ${ACTOR_GUARD}`).bind(actor.userId, actor.orgId).first();
  return row !== null;
}

/** One transactional db.batch; a guard/state/unique abort is classified, other errors rethrow. */
export async function applyPublisherDiff(
  db: D1Database,
  actor: PublisherActor,
  diff: PublisherDiff,
  options: { dataVintage: string; publish: boolean },
): Promise<PublisherApplyOutcome> {
  assertNotCustodian(actor.orgId);
  const status = options.publish ? "published" : "pending_review";
  const inserts = [
    ...diff.new.map((entry) => ({ row: entry.row, version: entry.version })),
    ...diff.changed
      .filter((entry) => entry.fromStatus === "published")
      .map((entry) => ({ row: entry.row, version: entry.version })),
  ];
  const plans: PlannedStatement[] = [
    ...insertStatements(db, actor, inserts, status, options.dataVintage),
    ...diff.changed
      .filter((entry) => entry.fromStatus === "pending_review")
      .map((entry) => rewriteStatement(db, actor, entry, status, options.dataVintage)),
    ...idChunkStatements(
      db,
      actor,
      diff.changed.filter((entry) => entry.fromStatus === "published").map((entry) => entry.fromId),
      (ph) =>
        `UPDATE dc_systems SET superseded_by = ${NEWER_ID}, status = CASE WHEN ${ACTOR_GUARD} ` +
        `AND status = 'published' AND ${NEWER_ID} IS NOT NULL AND ${NEWER_ID} <> id THEN 'superseded' END ` +
        `WHERE publisher_org_id = ?2 AND id IN (${ph})`,
      "supersede",
    ),
    ...idChunkStatements(
      db,
      actor,
      diff.withdrawn.map((entry) => entry.id),
      (ph) =>
        `UPDATE dc_systems SET status = CASE WHEN ${ACTOR_GUARD} ` +
        `AND status IN ('pending_review', 'published') THEN 'withdrawn' END ` +
        `WHERE publisher_org_id = ?2 AND id IN (${ph})`,
      "withdraw",
    ),
  ];
  const counts = { insert: 0, rewrite: 0, supersede: 0, withdraw: 0 };
  let complete = true;
  if (plans.length > 0) {
    let results: D1Result[];
    try {
      const codes = [...diff.new, ...diff.changed, ...diff.withdrawn].map((entry) => entry.systemCode);
      results = await db.batch([
        ...plans.map((plan) => plan.statement),
        ...dcSystemRegistryStatements(db, actor.orgId, codes),
      ]);
    } catch (error) {
      const abort = isConstraintAbort(error);
      if (abort === null) throw error;
      if (!(await canWritePublisherCatalogue(db, actor))) return { kind: "forbidden" };
      return { kind: "conflict", reason: abort };
    }
    plans.forEach((plan, index) => {
      const returned = results[index]?.results;
      const changes = Array.isArray(returned) ? returned.length : 0;
      counts[plan.group] += changes;
      if (changes !== plan.planned) complete = false;
    });
  }
  return {
    kind: "applied",
    result: {
      inserted: counts.insert,
      rewritten: counts.rewrite,
      superseded: counts.supersede,
      withdrawn: counts.withdraw,
      writtenStatus: status,
      complete,
    },
  };
}

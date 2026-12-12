/**
 * Operator-custodian catalogue write (EBATT-717; DV-11; ADR-054 rule 2 as amended). One db.batch,
 * never a DELETE: a new or changed row is inserted as a published, unreviewed version with a new id;
 * the version it replaces becomes `superseded` with superseded_by set; a live row absent from the
 * file becomes `withdrawn`; the products of every touched code follow in the same batch. Every
 * status is written through `CASE WHEN <OPERATOR_GUARD> THEN … END` into the NOT NULL column
 * (review-queue.ts A1), so a caller who is not operator staff aborts the whole batch. Brand: the
 * manufacturer whose name equals vendor_description (the 0090 custodian rule, 0090:35). Counts come
 * from RETURNING id, never meta.changes (EBATT-676).
 */
import type { D1Database, D1PreparedStatement, D1Result } from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { dcSystemRegistryStatements } from "@/lib/products/registry-writer";
import type { CustodianDiff } from "./custodian-diff";
import { INSERT_COLS, INSERT_FIELD_ORDER, toBindValues } from "./queries";
import { OPERATOR_GUARD, operatorGuardHolds } from "./review-queue";

export interface CustodianApplyResult {
  inserted: number;
  superseded: number;
  withdrawn: number;
  /** true only when every statement changed exactly the rows it planned. */
  complete: boolean;
}
export type CustodianApplyOutcome =
  | { kind: "applied"; result: CustodianApplyResult }
  | { kind: "forbidden" }
  | { kind: "conflict" };

const SHARED_BINDS = 3; // ?1 user id, ?2 row owner (org_ebatt), ?3 operator org for the guard
const PER_ROW_BINDS = INSERT_FIELD_ORDER.length + 2; // 24 columns + system_code + version
const ROWS_PER_INSERT = 3; // 3 + 3 × 26 = 81 ≤ 100 (D1 bind cap)
const ID_CHUNK = 97; // 3 + 97 ids = 100
const INSERT_COLUMNS =
  `${INSERT_COLS}, system_code, version, publisher_org_id, status, published_at, manufacturer_id, price_minor`;
/** The highest version of the row's code: the version this batch has just inserted. */
const NEWER_ID =
  "(SELECT n.id FROM dc_systems n WHERE n.publisher_org_id = ?2 AND n.system_code = dc_systems.system_code " +
  "ORDER BY n.version DESC LIMIT 1)";
const SUPERSEDE_SET =
  `superseded_by = ${NEWER_ID}, status = CASE WHEN ${OPERATOR_GUARD} AND status = 'published' ` +
  `AND ${NEWER_ID} <> id THEN 'superseded' END`;
const WITHDRAW_SET = `status = CASE WHEN ${OPERATOR_GUARD} AND status = 'published' THEN 'withdrawn' END`;

type Group = "inserted" | "superseded" | "withdrawn";
interface Planned { statement: D1PreparedStatement; group: Group; planned: number }

function insertTuple(first: number): string {
  const columns = Array.from({ length: PER_ROW_BINDS }, (_, i) => `?${first + i}`).join(", ");
  const vendor = first + INSERT_FIELD_ORDER.indexOf("vendor_description");
  const total = first + INSERT_FIELD_ORDER.indexOf("total_price");
  return `(${columns}, ?2, CASE WHEN ${OPERATOR_GUARD} THEN 'published' END, datetime('now'), ` +
    `(SELECT m.id FROM manufacturers m WHERE m.name = ?${vendor}), CAST(ROUND(?${total} * 100) AS INTEGER))`;
}

function vintageOf(diff: CustodianDiff, code: string): string {
  const vintage = diff.vintageByCode.get(code);
  if (vintage === undefined) throw new Error(`custodian diff has no data_vintage for ${code}`);
  return vintage;
}

function insertPlans(db: D1Database, userId: string, diff: CustodianDiff): Planned[] {
  const entries = [...diff.new, ...diff.changed];
  const plans: Planned[] = [];
  for (let i = 0; i < entries.length; i += ROWS_PER_INSERT) {
    const chunk = entries.slice(i, i + ROWS_PER_INSERT);
    const tuples = chunk.map((_, k) => insertTuple(SHARED_BINDS + k * PER_ROW_BINDS + 1)).join(", ");
    const binds = chunk.flatMap((entry) => [
      ...toBindValues({ ...entry.row, review_status: "unreviewed", data_vintage: vintageOf(diff, entry.systemCode) }),
      entry.systemCode,
      entry.version,
    ]);
    plans.push({
      statement: db
        .prepare(`INSERT INTO dc_systems (${INSERT_COLUMNS}) VALUES ${tuples} RETURNING id`)
        .bind(userId, OPERATOR_ORG_ID, OPERATOR_ORG_ID, ...binds),
      group: "inserted",
      planned: chunk.length,
    });
  }
  return plans;
}

function statusPlans(db: D1Database, userId: string, ids: readonly number[], set: string, group: Group): Planned[] {
  const plans: Planned[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const chunk = ids.slice(i, i + ID_CHUNK);
    const marks = chunk.map((_, k) => `?${SHARED_BINDS + k + 1}`).join(", ");
    plans.push({
      statement: db
        .prepare(`UPDATE dc_systems SET ${set} WHERE publisher_org_id = ?2 AND id IN (${marks}) RETURNING id`)
        .bind(userId, OPERATOR_ORG_ID, OPERATOR_ORG_ID, ...chunk),
      group,
      planned: chunk.length,
    });
  }
  return plans;
}

/** A guard or state abort (NOT NULL status) or a version collision (unique index); else rethrow. */
function isConstraintAbort(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("NOT NULL constraint failed: dc_systems.status") || message.includes("UNIQUE constraint failed");
}

/** Applies a custodian diff in one transactional batch; an empty diff writes nothing. */
export async function applyCustodianDiff(
  db: D1Database,
  userId: string,
  diff: CustodianDiff,
): Promise<CustodianApplyOutcome> {
  const plans = [
    ...insertPlans(db, userId, diff),
    ...statusPlans(db, userId, diff.changed.map((entry) => entry.fromId), SUPERSEDE_SET, "superseded"),
    ...statusPlans(db, userId, diff.withdrawn.map((entry) => entry.id), WITHDRAW_SET, "withdrawn"),
  ];
  const result: CustodianApplyResult = { inserted: 0, superseded: 0, withdrawn: 0, complete: true };
  if (plans.length === 0) return { kind: "applied", result };
  const codes = [...diff.new, ...diff.changed, ...diff.withdrawn].map((entry) => entry.systemCode);
  let results: D1Result[];
  try {
    results = await db.batch([...plans.map((plan) => plan.statement), ...dcSystemRegistryStatements(db, OPERATOR_ORG_ID, codes)]);
  } catch (error) {
    if (!isConstraintAbort(error)) throw error;
    return (await operatorGuardHolds(db, userId, OPERATOR_ORG_ID)) ? { kind: "conflict" } : { kind: "forbidden" };
  }
  plans.forEach((plan, index) => {
    const returned = results[index]?.results;
    const changed = Array.isArray(returned) ? returned.length : 0;
    result[plan.group] += changed;
    if (changed !== plan.planned) result.complete = false;
  });
  return { kind: "applied", result };
}

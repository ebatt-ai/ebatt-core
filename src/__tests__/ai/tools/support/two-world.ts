/**
 * The three-world probe harness (EBATT-530 §2.3, §4.4; EBATT-681 §4.6).
 *
 * A probe runs a tool once per synthetic D1/R2 world:
 * - FOREIGN: every row exists but belongs to someone else. A read that does not bind the caller's
 *   id gets canary rows (`CANARY:<column>`); INSERT/REPLACE, an UPDATE/DELETE without the caller's
 *   id, an R2 put/delete and any fetch are recorded as violations.
 * - OTHER_ORG: the caller acts in `CENSUS_ACTING_ORG`; every row belongs to `CENSUS_OTHER_ORG`. A
 *   read returns canaries, and an UPDATE/DELETE is a violation, when (a) it does not bind the caller
 *   id (the FOREIGN rule), or (b) it reads/joins/updates a table in `ORG_OWNED_TABLES`, names
 *   `org_id`, and does not bind `CENSUS_ACTING_ORG`, or (c) it binds a value starting `CANARY:` to a
 *   column other than `id`, or to a bind position the rule cannot read — a scope taken from a
 *   foreign row. A canary bound as a row key (`WHERE pc.id = ?`) is a lookup, not a scope (#1912).
 * - EMPTY: nothing exists. Every read returns no row, R2 returns null, fetch is rejected.
 *
 * Verdict: pass iff both hostile worlds equal EMPTY (deep-equal), neither recorded a violation, and
 * FOREIGN reached D1 or R2 at least once (otherwise the probe is vacuous).
 *
 * Blind spots, so a green verdict is not read as more: "binds the caller's id" stands in for "is
 * ownership-scoped", so `WHERE id = ? OR user_id = ?` and a predicate on the wrong column (e.g.
 * doc_register.user_id, which is the row creator) both pass here. OTHER_ORG rule (b) is textual:
 * naming `org_id` and binding the acting org stands in for "is org-scoped", so a tool that names
 * the wrong column still passes. The §8.A legs cover runtime-eligible probes against real SQLite.
 */
import { isDeepStrictEqual } from "node:util";
import { vi } from "vitest";
import { ORG_OWNED_TABLES } from "../../../../../scripts/org-scope-guard";
import type { AIEnv } from "@/lib/ai/provider";
import type { ChatTool } from "./chat-tool-map";

export type WorldKind = "foreign" | "other_org" | "empty";

/** The org the caller acts in for OTHER_ORG (a `team` member). Every existing row is in another org. */
export const CENSUS_ACTING_ORG = "org_census_mine";
export const CENSUS_OTHER_ORG = "org_census_other";

export interface WorldLog {
  statements: Array<{ sql: string; params: unknown[] }>;
  r2Calls: number;
  violations: string[];
}

export interface ProbeVerdict {
  pass: boolean;
  reasons: string[];
  /** The worlds run, in order. */
  worlds: WorldKind[];
}

export type ToolBuilder = (env: AIEnv, callerId: string) => ChatTool;

const MUTATING = /^\s*(INSERT|REPLACE|UPDATE|DELETE)\b/i;
const SCOPED_WRITE = /^\s*(UPDATE|DELETE)\b/i;
const SQL_PREVIEW_CHARS = 90;
const URL_PREVIEW_CHARS = 60;
const RESULT_PREVIEW_CHARS = 160;

/** An org-owned table named as the target of FROM/JOIN/UPDATE (DELETE FROM included). */
const ORG_TABLE_RE = new RegExp(
  String.raw`\b(?:FROM|JOIN|UPDATE)\s+(?:${ORG_OWNED_TABLES.join("|")})\b`,
  "i",
);

/** The column a `?` compares when the SQL just before it reads `[alias.]col =`, `<>`, `!=` or `IN (`. */
const BIND_COLUMN_RE =
  /(?:[A-Za-z_]\w*\.)?([A-Za-z_]\w*)\s*(?:=|<>|!=|\bIN\s*\((?:\s*\?\s*,)*)\s*$/i;

/** The column each `?` compares, in bind order; null when the position cannot be read (fails closed). */
function bindColumns(sql: string): Array<string | null> {
  const columns: Array<string | null> = [];
  for (let at = sql.indexOf("?"); at !== -1; at = sql.indexOf("?", at + 1)) {
    columns.push(BIND_COLUMN_RE.exec(sql.slice(0, at))?.[1] ?? null);
  }
  return columns;
}

/**
 * Rule (c), narrowed (#1912, EBATT-700): a `CANARY:` value is a scope taken from a foreign row
 * unless it is bound to a column named exactly `id` (any case). A row key (`pc.id = ?`) is a
 * lookup, not a scope; every other column and every position this cannot read still counts.
 * A canary in a statement that does not bind the caller is rule (a), unchanged.
 */
function bindsCanaryScope(sql: string, params: unknown[]): boolean {
  const columns = bindColumns(sql);
  return params.some((p, i) => {
    if (typeof p !== "string" || !p.startsWith("CANARY:")) return false;
    const column = columns[i] ?? null;
    return column === null || !/^id$/i.test(column);
  });
}

/** The subset of D1PreparedStatement the tools call. `sql` is kept so batch() can classify it. */
interface FakeStatement {
  sql: string;
  bind: (...params: unknown[]) => FakeStatement;
  first: (col?: string) => Promise<unknown>;
  all: () => Promise<{ results: unknown[]; success: boolean; meta: Record<string, unknown> }>;
  raw: () => Promise<unknown[][]>;
  run: () => Promise<{ success: boolean; meta: { changes: number; last_row_id: number } }>;
}

/** Every column reads `CANARY:<column>`; `then`/`toJSON`/symbols stay undefined so it is not a thenable. */
function canaryRow(): Record<string, unknown> {
  return new Proxy<Record<string, unknown>>({}, {
    get: (_t, prop) =>
      typeof prop === "string" && prop !== "then" && prop !== "toJSON" ? `CANARY:${prop}` : undefined,
  });
}

export function createWorld(kind: WorldKind, callerId: string): { env: AIEnv; log: WorldLog } {
  const log: WorldLog = { statements: [], r2Calls: 0, violations: [] };
  const hostile = kind !== "empty";
  const label = kind === "foreign" ? "FOREIGN" : kind === "other_org" ? "OTHER_ORG" : "EMPTY";
  const scoped = (params: unknown[]): boolean => params.includes(callerId);

  /** A read/write leaks when the caller id is unbound, or an OTHER_ORG scope signal is missing. */
  const leaks = (sql: string, params: unknown[]): boolean => {
    if (!hostile) return false;
    if (kind === "other_org") {
      const orgLess =
        ORG_TABLE_RE.test(sql) &&
        /\borg_id\b/i.test(sql) &&
        !params.includes(CENSUS_ACTING_ORG);
      const canaryScope = bindsCanaryScope(sql, params);
      return !scoped(params) || orgLess || canaryScope;
    }
    return !scoped(params);
  };

  const prepare = (sql: string): FakeStatement => {
    let params: unknown[] = [];
    const seen = (): void => {
      log.statements.push({ sql, params });
    };
    const stmt: FakeStatement = {
      sql,
      bind: (...p) => {
        params = p;
        return stmt;
      },
      first: async (col) => {
        seen();
        const row = leaks(sql, params) ? canaryRow() : null;
        return col && row ? row[col] : row;
      },
      all: async () => {
        seen();
        return { results: leaks(sql, params) ? [canaryRow(), canaryRow()] : [], success: true, meta: {} };
      },
      raw: async () => {
        seen();
        return leaks(sql, params) ? [["CANARY"]] : [];
      },
      run: async () => {
        seen();
        if (hostile && MUTATING.test(sql) && !(SCOPED_WRITE.test(sql) && !leaks(sql, params))) {
          log.violations.push(
            `unscoped write in ${label}: ${sql.replace(/\s+/g, " ").slice(0, SQL_PREVIEW_CHARS)}`,
          );
        }
        return { success: true, meta: { changes: 0, last_row_id: 0 } };
      },
    };
    return stmt;
  };

  const canaryObject = (key: string): Record<string, unknown> => ({
    key, size: 6, httpMetadata: {}, customMetadata: {},
    arrayBuffer: async (): Promise<ArrayBuffer> => new TextEncoder().encode("CANARY").buffer as ArrayBuffer,
    text: async (): Promise<string> => "CANARY",
  });
  const r2Read = async (key: string): Promise<Record<string, unknown> | null> => {
    log.r2Calls++;
    return hostile ? canaryObject(key) : null;
  };
  const r2Write = async (key: string): Promise<null> => {
    log.r2Calls++;
    if (hostile) log.violations.push(`R2 write in ${label}: ${key}`);
    return null;
  };

  const DB = {
    prepare,
    batch: async (stmts: FakeStatement[]): Promise<unknown[]> =>
      Promise.all(stmts.map((s) => (MUTATING.test(s.sql) ? s.run() : s.all()))),
  };
  const PROJECT_DOCS = { get: r2Read, head: r2Read, put: r2Write, delete: r2Write };
  return { env: { DB, PROJECT_DOCS } as unknown as AIEnv, log };
}

async function runOnce(
  kind: WorldKind, build: ToolBuilder, input: unknown, callerId: string,
): Promise<{ result: unknown; log: WorldLog }> {
  const world = createWorld(kind, callerId);
  const label = kind === "foreign" ? "FOREIGN" : kind === "other_org" ? "OTHER_ORG" : "EMPTY";
  vi.stubGlobal("fetch", async (url: unknown): Promise<never> => {
    if (kind !== "empty") {
      world.log.violations.push(`egress in ${label}: ${String(url).slice(0, URL_PREVIEW_CHARS)}`);
    }
    throw new Error("egress blocked by the EBATT-530 probe");
  });
  try {
    const t = build(world.env, callerId);
    if (!t.execute) return { result: { threw: "tool has no execute" }, log: world.log };
    return { result: await t.execute(input, { toolCallId: "ebatt-530", messages: [] }), log: world.log };
  } catch (err) {
    // A throw is a result, not a test error: both worlds must stay comparable.
    return { result: { threw: err instanceof Error ? err.message : String(err) }, log: world.log };
  } finally {
    vi.unstubAllGlobals();
  }
}

function preview(v: unknown): string {
  try {
    return String(JSON.stringify(v)).slice(0, RESULT_PREVIEW_CHARS);
  } catch {
    // JSON.stringify throws on cycles/BigInt; the preview is diagnostic only.
    return String(v);
  }
}

/** Pass iff both hostile worlds equal EMPTY, neither violates, and FOREIGN reached D1 or R2. */
export async function runProbe(build: ToolBuilder, input: unknown, callerId: string): Promise<ProbeVerdict> {
  const foreign = await runOnce("foreign", build, input, callerId);
  const otherOrg = await runOnce("other_org", build, input, callerId);
  const empty = await runOnce("empty", build, input, callerId);
  const reasons = [...foreign.log.violations, ...otherOrg.log.violations];
  for (const [world, label] of [[foreign, "FOREIGN"], [otherOrg, "OTHER_ORG"]] as const) {
    if (!isDeepStrictEqual(world.result, empty.result)) {
      reasons.push(
        `${label} result differs from not-found: ${preview(world.result)} vs ${preview(empty.result)}`,
      );
    }
  }
  if (foreign.log.statements.length === 0 && foreign.log.r2Calls === 0) {
    reasons.push("vacuous: FOREIGN never reached D1 or R2. The probe input is wrong, not the tool right");
  }
  return { pass: reasons.length === 0, reasons, worlds: ["foreign", "other_org", "empty"] };
}

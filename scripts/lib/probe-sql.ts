/**
 * SQL literals for the §8.A probes' local-D1 seeds (EBATT-712, decision PK-3).
 *
 * 41 probes copied `SQL_SAFE` (`/^[A-Za-z0-9@._-]{1,128}$/`) and a `lit()` that REFUSES a value
 * outside it (scripts/verify-mt-p1b-org-projects.ts:83 and :130-133), so a fixture with a space
 * or a slash aborted `seed()` before any leg ran (EBATT-672, EBATT-673 twice, EBATT-678). A
 * SQLite string literal has one escape — a single quote is written twice; a backslash is an
 * ordinary character — so `sqlLit` quotes any text and refuses only what a fixture never needs:
 * C0 control characters (NUL included) and DEL, and values longer than SQL_LIT_MAX_CHARS.
 */

/** Longest value `sqlLit` accepts; a longer fixture string is a mistake, not data. */
export const SQL_LIT_MAX_CHARS = 4096;
/** Below U+0020 is a C0 control character. */
const FIRST_PRINTABLE = 0x20;
const DEL = 0x7f;

/** Index of the first control character in `value`, or -1. */
function firstControlChar(value: string): number {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < FIRST_PRINTABLE || code === DEL) return i;
  }
  return -1;
}

/**
 * `value` as a single-quoted SQLite literal; embedded single quotes are doubled.
 *
 * The literal is safe only when the SQL reaches SQLite without a shell (`runSqlite`, `execSqlOn`,
 * `openSqlite`, or a `--file`). Never put it inside a shell-quoted `--command` string.
 */
export function sqlLit(value: string): string {
  if (typeof value !== "string") throw new TypeError(`sqlLit: expected a string, got ${typeof value}`);
  if (value.length > SQL_LIT_MAX_CHARS) {
    throw new RangeError(`sqlLit: ${value.length} chars is over the ${SQL_LIT_MAX_CHARS}-char limit`);
  }
  const at = firstControlChar(value);
  if (at !== -1) {
    const hex = `000${value.charCodeAt(at).toString(16).toUpperCase()}`.slice(-4);
    throw new RangeError(`sqlLit: control character U+${hex} at index ${at}`);
  }
  return `'${value.replace(/'/g, "''")}'`;
}

/** `value` as a SQL integer literal; throws unless it is a safe integer. */
export function sqlInt(value: number): string {
  if (!Number.isSafeInteger(value)) throw new RangeError(`sqlInt: ${String(value)} is not a safe integer`);
  return String(value);
}

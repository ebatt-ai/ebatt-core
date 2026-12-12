/**
 * EBATT-712 Sprint 2 (decision PK-4, amendments A2/A3/A8): a probe that is not in
 * scripts/lib/probe-kit-legacy.json records its legs with ./lib/probe-kit and builds SQL literals
 * with ./lib/probe-sql. The list names every probe that existed when the guard landed and may only
 * shrink; a new spec never edits it.
 *
 * A2: the guard applies to probes only, so a path is in scope when it matches `VERIFY_PROBE`.
 * `scripts/org-membership.ts` is out of scope and not on the list: it uses `SQL_SAFE` to build a
 * `wrangler d1 execute --command "…"` line an operator pastes into a shell.
 *
 * A8: the guard REQUIRES every probe not on the list to record legs through the kit and FORBIDS a
 * local `SQL_SAFE` or `lit()` in it. It does not detect an escape under another name.
 *
 * Static source only (`node:fs` + regex), the sibling convention: no vitest mock, no network.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const LEGACY_FILE = "scripts/lib/probe-kit-legacy.json";
/** A2: only probes are in scope. */
const VERIFY_PROBE = /^scripts\/verify-[^/]+\.ts$/;
const KIT_IMPORT = /from\s+["']\.\/lib\/probe-kit["']/;
const FINISH_CALL = /\.finish\(\)/;
const SQL_SAFE_REF = /\bSQL_SAFE\b/;
const LOCAL_LIT = /\bfunction\s+lit\s*\(|\b(?:const|let|var)\s+lit\s*=/;
/**
 * The count P1's generator produced on this sprint's base (268 `scripts/verify-*.ts` at
 * `ccdbb0ec4`), plus `scripts/verify-interview-bank.ts`, which EBATT-710 sprint 5 landed on
 * `main` (b636bbe08) before this guard did — regenerated under amendment A3. A later commit
 * that deletes a name lowers it in the same commit.
 */
const LEGACY_CEILING = 269;
const HOW = `${LEGACY_FILE} names only probes that predate the kit; never add a name to it`;

/** Lines that are not comments, so prose about SQL_SAFE cannot trip the guard. */
function codeOnly(src: string): string {
  return src
    .split("\n")
    .filter((l) => !/^\s*(?:\/\/|\/\*|\*)/.test(l))
    .join("\n");
}

/**
 * What `path` must change to pass; empty when it is on the legacy list or already compliant.
 * A2 scopes every finding to probes; A3 makes a listed probe that has migrated fail so that the
 * list cannot keep a name it no longer needs.
 */
function adoptionFindings(path: string, src: string, legacy: ReadonlySet<string>): string[] {
  if (!VERIFY_PROBE.test(path)) return [];
  const code = codeOnly(src);
  const migrated = KIT_IMPORT.test(code) && FINISH_CALL.test(code);
  if (legacy.has(path)) {
    return migrated ? [`${path}: migrated: delete the name from the list`] : [];
  }
  const out: string[] = [];
  if (!KIT_IMPORT.test(code)) {
    out.push(`${path}: import createProbe from "./lib/probe-kit" and record every leg through it (${HOW})`);
  }
  if (!FINISH_CALL.test(code)) {
    out.push(`${path}: end the probe with probe.finish(), which owns the exit status (${HOW})`);
  }
  if (SQL_SAFE_REF.test(code)) out.push(`${path}: delete SQL_SAFE; quote values with sqlLit() from "./lib/probe-sql"`);
  if (LOCAL_LIT.test(code)) out.push(`${path}: delete the local lit(); use sqlLit()/sqlInt() from "./lib/probe-sql"`);
  return out;
}

/** `path`'s source, read from the workspace root. */
function read(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf-8");
}

/** The shrink-only legacy list as it is committed. */
function legacyList(): string[] {
  return JSON.parse(read(LEGACY_FILE)) as string[];
}

/** Every top-level `scripts/*.ts`, as repo-relative paths. */
function topLevelScripts(): string[] {
  return readdirSync(join(process.cwd(), "scripts"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => `scripts/${f}`);
}

/** A source that carries all four findings and records its own exit, as a copied old probe does. */
const BAD_SOURCE = [
  'import { describe, expect, it } from "vitest";',
  "const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;",
  "function lit(value: string): string {",
  "  if (!SQL_SAFE.test(value)) throw new Error(`unsafe: ${value}`);",
  "  return `'${value}'`;",
  "}",
  'console.log(`rows=${lit("Workspace 1")}`);',
  "process.exit(1);",
].join("\n");

/** A source built the way the kit's usage shape builds one. */
const KIT_SOURCE = [
  'import { createProbe, errorText } from "./lib/probe-kit";',
  'const probe = createProbe("EBATT-NNN scratch");',
  'probe.check("a", true, "");',
  "probe.finish();",
].join("\n");

describe("scripts/lib/probe-kit-legacy.json", () => {
  it("should be a sorted, duplicate-free array of probe paths (case 21)", () => {
    const list = legacyList();
    expect(Array.isArray(list)).toBe(true);
    expect(list.length).toBeGreaterThan(0);
    expect(list.filter((name) => !VERIFY_PROBE.test(name))).toEqual([]);
    expect(list).toEqual([...list].sort());
    expect(new Set(list).size).toBe(list.length);
  });

  it("should name only probes that still exist (case 22)", () => {
    const missing = legacyList().filter((name) => !existsSync(join(process.cwd(), name)));
    expect(
      missing,
      `${missing[0] ?? ""} is in ${LEGACY_FILE} but no longer exists — delete the name from the list`,
    ).toEqual([]);
  });

  it("should only shrink, never grow (A3a)", () => {
    expect(
      legacyList().length,
      `${LEGACY_FILE} may only shrink; build the new probe on the kit instead of listing it`,
    ).toBeLessThanOrEqual(LEGACY_CEILING);
  });
});

describe("adoptionFindings", () => {
  it("should report nothing for a probe built on the kit (case 25b)", () => {
    expect(adoptionFindings("scripts/verify-scratch.ts", KIT_SOURCE, new Set())).toEqual([]);
  });

  it("should report nothing for the same bad source when its path is on the list (case 25b)", () => {
    const legacy = new Set(["scripts/verify-scratch.ts"]);
    expect(adoptionFindings("scripts/verify-scratch.ts", BAD_SOURCE, legacy)).toEqual([]);
  });

  it("should report nothing for SQL_SAFE named only in a comment (case 25b)", () => {
    const source = `// SQL_SAFE was removed here; values go through sqlLit()\n${KIT_SOURCE}`;
    expect(adoptionFindings("scripts/verify-scratch.ts", source, new Set())).toEqual([]);
  });

  it("should flag an unconverted probe once per rule (case 25a)", () => {
    const findings = adoptionFindings("scripts/verify-scratch.ts", BAD_SOURCE, new Set());
    expect(findings).toHaveLength(4);
    expect(findings[0]).toContain("import createProbe");
    expect(findings[1]).toContain("probe.finish()");
    expect(findings[2]).toContain("delete SQL_SAFE");
    expect(findings[3]).toContain("delete the local lit()");
  });

  it("should fail a listed probe that has migrated (A3b)", () => {
    const findings = adoptionFindings("scripts/verify-interview-gate.ts", KIT_SOURCE, new Set(legacyList()));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("migrated: delete the name from the list");
  });

  it("should ignore a path that is not a probe (A2)", () => {
    expect(adoptionFindings("scripts/org-membership.ts", BAD_SOURCE, new Set())).toEqual([]);
    expect(adoptionFindings("scripts/lib/probe-kit.ts", BAD_SOURCE, new Set())).toEqual([]);
  });
});

describe("the live sweep over scripts/", () => {
  it("should report no finding for any top-level scripts/*.ts (case 23)", () => {
    const legacy = new Set(legacyList());
    const findings = topLevelScripts().flatMap((path) => adoptionFindings(path, read(path), legacy));
    expect(findings.join("\n")).toBe("");
  });

  it("should sweep a non-legacy probe, so a green run is not vacuous (case 24)", () => {
    const legacy = new Set(legacyList());
    const nonLegacyProbes = topLevelScripts().filter((path) => VERIFY_PROBE.test(path) && !legacy.has(path));
    expect(nonLegacyProbes).toContain("scripts/verify-probe-kit.ts");
    expect(legacyList().length).toBeGreaterThan(0);
  });
});

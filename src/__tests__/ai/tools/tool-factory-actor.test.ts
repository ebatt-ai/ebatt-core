/**
 * EBATT-683 Sprint 5 — no AI tool factory may default a tenant (ADR-051 rule 1).
 * Static source scan: src/lib/ai/tools/*.ts only, no compiler API.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const TOOLS_DIR = join(process.cwd(), "src/lib/ai/tools");
/** A parameter default naming a tenant: `tenantId: string = 'ebatt'`, `_tenantId = "x"`, `= 'ebatt'`. */
const TENANT_DEFAULT = /\b_?tenantId\s*(?::\s*string\s*)?=|=\s*['"]ebatt['"]/;
/** The signature of an exported factory: `export function createX(...)` up to the body brace. */
const FACTORY_SIGNATURE = /export function (create\w+)\s*\(([\s\S]*?)\)\s*(?::[^{]*)?\{/g;
/** Fewer sources or factories than this means the scan itself is broken, not the code clean. */
const MIN_SOURCES = 30;
const MIN_FACTORIES = 30;

function factorySources(): Array<{ file: string; text: string }> {
  return readdirSync(TOOLS_DIR)
    .filter((f) => f.endsWith(".ts"))
    .map((f) => ({ file: f, text: readFileSync(join(TOOLS_DIR, f), "utf8") }));
}

describe("AI tool factories take the tenant from a ToolActor (EBATT-683 S5)", () => {
  it("T5-1: should find no tenant default anywhere in src/lib/ai/tools", () => {
    const sources = factorySources();
    expect(sources.length).toBeGreaterThanOrEqual(MIN_SOURCES);
    const offenders = sources.flatMap(({ file, text }) =>
      text
        .split("\n")
        .map((line, i) => ({ line, lineNo: i + 1 }))
        .filter(({ line }) => TENANT_DEFAULT.test(line))
        .map(({ line, lineNo }) => `${file}:${lineNo}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });

  it("T5-2: should match tenant defaults and not the ToolActor destructure", () => {
    expect(TENANT_DEFAULT.test("tenantId: string = 'ebatt',")).toBe(true);
    expect(TENANT_DEFAULT.test("_tenantId: string = 'ebatt',")).toBe(true);
    expect(TENANT_DEFAULT.test('tenantId = "acme"')).toBe(true);
    expect(TENANT_DEFAULT.test("const { userId, tenantId } = ctx;")).toBe(false);
    expect(TENANT_DEFAULT.test("tenantId: string,")).toBe(false);
  });

  it("T5-3: should find no create* factory that takes a tenantId parameter", () => {
    const signatures = factorySources().flatMap(({ file, text }) =>
      [...text.matchAll(FACTORY_SIGNATURE)].map((m) => ({ file, name: m[1], params: m[2] })),
    );
    expect(signatures.length).toBeGreaterThanOrEqual(MIN_FACTORIES);
    const offendingNames = signatures
      .filter(({ params }) => /\b_?tenantId\b/.test(params))
      .map(({ file, name }) => `${file}: ${name}`);
    expect(offendingNames).toEqual([]);
  });
});

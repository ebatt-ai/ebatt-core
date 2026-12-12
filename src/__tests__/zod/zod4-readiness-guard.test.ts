/**
 * EBATT-744 (programme a9g-deps, D1): no zod-3-only construct may land before D6 bumps zod to 4.6.6.
 * D1 rewrote every one into a form zod 3.25.76 and 4.6.6 both accept; specs running in parallel
 * could add a new one. Scans src/ and scripts/ with comments blanked.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["src", "scripts"] as const;
const SELF = join("src", "__tests__", "zod", "zod4-readiness-guard.test.ts");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && path !== SELF ? [path] : [];
  });
}

/** Comments replaced by spaces (newlines kept, so line numbers hold); a `//` after `:` (a URL) stays. */
function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function lineOf(text: string, offset: number): number {
  return text.slice(0, offset).split("\n").length;
}

/** Offsets of `z.record(` calls with exactly one top-level argument. */
function oneArgRecords(text: string): number[] {
  const hits: number[] = [];
  for (const match of text.matchAll(/\bz\s*\.record\(/g)) {
    const start = match.index ?? 0;
    let depth = 1;
    let commas = 0;
    for (let i = start + match[0].length; i < text.length && depth > 0; i++) {
      const ch = text[i];
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      else if (ch === ")" || ch === "]" || ch === "}") depth--;
      else if (ch === "," && depth === 1 && !/^\s*\)/.test(text.slice(i + 1, i + 200))) commas++;
    }
    if (commas === 0) hits.push(start);
  }
  return hits;
}

/** zod-3-only constructs; each sprint of EBATT-744 appends the ones it removed. */
const BANNED: ReadonlyArray<{ id: string; pattern: RegExp }> = [
  { id: "AnyZodObject", pattern: /\bAnyZodObject\b/ },
  { id: "ZodEffects", pattern: /(?<!["'`])\bZodEffects\b/ },
  { id: "ZodNativeEnum", pattern: /\bZodNativeEnum\b/ },
  { id: "valueSchema", pattern: /\.valueSchema\b/ },
  { id: "innerType()", pattern: /\.innerType\(\)/ },
  { id: "ZodTypeDef", pattern: /\bZodTypeDef\b/ },
  { id: "RefinementCtx", pattern: /\bRefinementCtx\b/ },
  { id: "error.errors", pattern: /\berror\.errors\b/ },
  { id: "errorMap", pattern: /\berrorMap\s*:/ },
  { id: "required_error", pattern: /\brequired_error\b/ },
  { id: "invalid_type_error", pattern: /\binvalid_type_error\b/ },
  { id: "ZodEnum tuple", pattern: /ZodEnum<\[/ },
];

const FILES = ROOTS.flatMap((root) => sourceFiles(root)).map((path) => ({
  path,
  text: code(readFileSync(path, "utf8")),
}));

describe("zod 4 readiness guard (EBATT-744)", () => {
  it("has no one-argument z.record() in src/ or scripts/", () => {
    const found = FILES.flatMap(({ path, text }) =>
      oneArgRecords(text).map((at) => `${path}:${lineOf(text, at)}`),
    );
    expect(found).toEqual([]);
  });

  it("has no construct listed in BANNED", () => {
    const found = BANNED.flatMap(({ id, pattern }) => {
      const global = new RegExp(pattern.source, "g");
      return FILES.flatMap(({ path, text }) =>
        [...text.matchAll(global)].map((m) => `${id} ${path}:${lineOf(text, m.index ?? 0)}`),
      );
    });
    expect(found).toEqual([]);
  });
});

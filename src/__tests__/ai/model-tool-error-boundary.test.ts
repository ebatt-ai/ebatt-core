/**
 * EBATT-983 (#2404): the source-scan guard. A model-calling chat tool must never put
 * a caught error's own text into its tool result — that result enters the model's
 * context and is persisted (#1125). The guard fails when a protected tool file
 * returns a raw `err.message` / `String(err)` / `extraction.error` under `error:`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const TOOLS_DIR = join(process.cwd(), "src/lib/ai/tools");

/** A runtime model-call symbol; a file importing one of these is model-calling. */
const MODEL_CALL_SYMBOLS = [
  "generateObject",
  "generateText",
  "streamText",
  "createProvider",
  "extractBatterySpecs",
] as const;

/** The six files that import a model-call symbol (SPEC §4.5); a rename must fail here. */
const EXPECTED_MODEL_CALLING = [
  "clarifying-tools.ts",
  "datasheet-tools.ts",
  "project-tools.ts",
  "recommendation-tools.ts",
  "risk-tools.ts",
  "user-battery-tools.ts",
];

/** The plan names these two catches; the file makes no model call, so it is added explicitly. */
const EXTRA_PROTECTED = ["quote-tools.ts"];

/** A tool result that carries the caught error's own text. */
const RAW_ERROR_PATTERNS: readonly RegExp[] = [
  /\berror:\s*[^\n]*\berr(?:or)?\.message\b/,
  /\berror:\s*[^\n]*\bString\(\s*(?:err|error)\s*\)/,
  /\berror:\s*[^\n]*\bextraction\.error\b/,
  /\berror:\s*(?:message|text)\b/,
];

function toolSources(): Map<string, string> {
  return new Map(
    readdirSync(TOOLS_DIR)
      .filter((file) => file.endsWith(".ts"))
      .map((file) => [file, readFileSync(join(TOOLS_DIR, file), "utf8")]),
  );
}

/** Import statements only: a whole-line comment cannot make a file look model-calling. */
function importedSymbols(source: string): Set<string> {
  const importLines = source
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .filter((line) => /^import\b/.test(line));
  const symbols = new Set<string>();
  for (const symbol of MODEL_CALL_SYMBOLS) {
    if (importLines.some((line) => new RegExp(`\\b${symbol}\\b`).test(line))) {
      symbols.add(symbol);
    }
  }
  return symbols;
}

function modelCallingFiles(sources: Map<string, string>): string[] {
  return [...sources.entries()]
    .filter(([, source]) => importedSymbols(source).size > 0)
    .map(([file]) => file)
    .sort();
}

function rawErrorLines(source: string): string[] {
  return source
    .split("\n")
    .filter((line) => RAW_ERROR_PATTERNS.some((pattern) => pattern.test(line)));
}

describe("model-calling tool files", () => {
  it("detects exactly the six files that import a model-call symbol", () => {
    expect(modelCallingFiles(toolSources())).toEqual(EXPECTED_MODEL_CALLING);
  });

  it("protects quote-tools.ts, which the plan names but the import rule cannot detect", () => {
    const detected = modelCallingFiles(toolSources());
    expect(detected).not.toContain("quote-tools.ts");
    expect([...detected, ...EXTRA_PROTECTED].sort()).toContain("quote-tools.ts");
  });

  it("fails on any protected file that returns raw caught text", () => {
    const sources = toolSources();
    const protectedFiles = [...modelCallingFiles(sources), ...EXTRA_PROTECTED].sort();
    const offenders = protectedFiles.flatMap((file) =>
      rawErrorLines(sources.get(file) ?? "").map((line) => `${file}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});

describe("guard matcher", () => {
  it("matches the raw return the guard exists to stop", () => {
    expect(rawErrorLines("return { error: err.message };")).toHaveLength(1);
    expect(rawErrorLines("return { error: String(err) };")).toHaveLength(1);
    expect(rawErrorLines("return { error: `Extraction failed: ${extraction.error}` };")).toHaveLength(1);
    expect(rawErrorLines("const message = err.message; return { error: message };")).toHaveLength(1);
  });

  it("allows the helper's operator log line", () => {
    expect(rawErrorLines('console.error(JSON.stringify({ detail: err.message }));')).toEqual([]);
  });
});

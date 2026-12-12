/**
 * EBATT-722 Sprint 5 (SPEC §5 S5's architecture fence): the interview AI surface is exactly the
 * chat route plus the thirteen `src/lib/interviews/ai/` modules. A static source scan — no D1, no
 * mocks — pins which files may import the model SDK, the AI SDK package and `@/lib/ai/`, and which
 * names they may take from it.
 *
 * This is a pin: it fails loudly if a later change widens the AI surface inside the interview
 * routes, and it must not be relaxed. It scans IMPORT STATEMENTS (not prose: the shipped docblocks
 * mention `getAIEnv`, `createProvider` and `console.log`, D5-F) and comment-stripped source for the
 * `console.log` call check. No pattern from this file is ever copied into `src/app/`.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const AI_DIR = "src/lib/interviews/ai";
const INTERVIEWS_DIR = "src/lib/interviews";
const ROUTES_DIR = "src/app/api/v1/interviews";
const CHAT_ROUTE = "src/app/api/v1/interviews/me/chat/route.ts";
const READ_MESSAGE = "src/lib/interviews/ai/read-message.ts";
const RUN_TURN = "src/lib/interviews/ai/run-turn.ts";

/** One import statement: its specifier and the identifiers it names (empty for default/side-effect). */
interface ImportEntry {
  specifier: string;
  names: string[];
}

/** Every `.ts` file under `dir`, repo-relative, sorted. */
function tsFilesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...tsFilesUnder(path));
    else if (entry.name.endsWith(".ts")) found.push(relative(ROOT, join(ROOT, path)).split(sep).join("/"));
  }
  return found.sort();
}

/** The `route.ts` files under `dir` (the sibling census's walker). */
function routesUnder(dir: string): string[] {
  return tsFilesUnder(dir).filter((path) => path.endsWith("/route.ts"));
}

/** Lines that are not comments, so the shipped docblocks cannot trip a code check (D5-F). */
function codeOnly(source: string): string {
  return source
    .split("\n")
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line))
    .join("\n");
}

/**
 * `import [type] { a, b as c } from "spec"` / `export … from "spec"` (across newlines, never past
 * the statement's `;`) and the side-effect `import "spec"`.
 */
const IMPORT_STATEMENT = /(?:^|\n)[ \t]*(?:import|export)[^;]*?\bfrom\s*["']([^"']+)["']/g;
const SIDE_EFFECT_IMPORT = /(?:^|\n)[ \t]*import\s+["']([^"']+)["']/g;
/** The named bindings of one matched statement, without `type` markers or local aliases. */
const NAMED_BINDINGS = /\{([^}]*)\}/;

/** The identifiers one import clause names, without `type` markers or local aliases. */
function bindingsOf(statement: string): string[] {
  const bindings = NAMED_BINDINGS.exec(statement);
  if (bindings === null) return [];
  return bindings[1]
    .split(",")
    .map((part) => part.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim())
    .filter((name) => name !== "");
}

/** Parse the file's import statements into `{ specifier, names }` records. */
function importsOf(source: string): ImportEntry[] {
  const code = codeOnly(source);
  const entries: ImportEntry[] = [...code.matchAll(IMPORT_STATEMENT)]
    .map((match) => ({ specifier: match[1], names: bindingsOf(match[0]) }));
  for (const match of code.matchAll(SIDE_EFFECT_IMPORT)) {
    entries.push({ specifier: match[1], names: [] });
  }
  return entries;
}

const SOURCE_FILES = [
  ...tsFilesUnder(INTERVIEWS_DIR),
  ...routesUnder(ROUTES_DIR),
].sort();

/** The repo-relative files whose source imports `specifier`. */
function importersOf(files: readonly string[], specifier: string): string[] {
  return files.filter((file) => importsOf(readFileSync(join(ROOT, file), "utf-8"))
    .some((entry) => entry.specifier === specifier)).sort();
}

/** The named bindings `file` takes from `specifier`, across every statement that names it. */
function namesFrom(file: string, specifier: string): string[] {
  return importsOf(readFileSync(join(ROOT, file), "utf-8"))
    .filter((entry) => entry.specifier === specifier)
    .flatMap((entry) => entry.names)
    .sort();
}

describe("EBATT-722 Sprint 5 — the interview AI surface (SPEC §5 S5)", () => {
  it("scans the thirteen interview AI modules and the seven respondent routes", () => {
    expect(SOURCE_FILES.filter((file) => file.startsWith(AI_DIR)).length).toBe(13);
    expect(routesUnder(ROUTES_DIR)).toHaveLength(7);
    expect(SOURCE_FILES).toContain(CHAT_ROUTE);
  });

  it("imports @ai-sdk/anthropic from the chat route and no other file", () => {
    expect(importersOf(SOURCE_FILES, "@ai-sdk/anthropic")).toEqual([CHAT_ROUTE]);
  });

  it("imports @/lib/ai/ from the chat route only", () => {
    const importers = SOURCE_FILES.filter((file) => importsOf(
      readFileSync(join(ROOT, file), "utf-8"),
    ).some((entry) => entry.specifier.startsWith("@/lib/ai/")));
    expect(importers.sort()).toEqual([CHAT_ROUTE]);

    expect(namesFrom(CHAT_ROUTE, "@/lib/ai/provider")).toEqual(["INTERVIEWER_MODEL"]);
  });

  it("takes no assistant-lane constant into any interview file (EBATT-928)", () => {
    const assistantLaneNames = ["DEFAULT_MODEL", "FAST_MODEL", "UTILITY_MODEL"];
    const leaks = SOURCE_FILES
      .filter((file) => file !== CHAT_ROUTE)
      .flatMap((file) => namesFrom(file, "@/lib/ai/provider")
        .filter((name) => assistantLaneNames.includes(name))
        .map((name) => `${file} imports ${name}`));
    expect(leaks).toEqual([]);
  });

  it("imports the ai package from the reader and the turn only", () => {
    expect(importersOf(SOURCE_FILES, "ai")).toEqual([READ_MESSAGE, RUN_TURN].sort());
  });

  it("never reaches the tags, the product tools, getAIEnv or createProvider from the ai modules", () => {
    const modules = SOURCE_FILES.filter((file) => file.startsWith(AI_DIR));
    const forbiddenSpecifiers = [/content\/question-tags/, /^@\/lib\/ai\/tools/];
    const forbiddenNames = new Set(["getAIEnv", "createProvider"]);
    const findings = modules.flatMap((file) => importsOf(readFileSync(join(ROOT, file), "utf-8"))
      .flatMap((entry) => [
        ...forbiddenSpecifiers
          .filter((pattern) => pattern.test(entry.specifier))
          .map((pattern) => `${file} imports ${entry.specifier} (${String(pattern)})`),
        ...entry.names
          .filter((name) => forbiddenNames.has(name))
          .map((name) => `${file} imports ${name}`),
      ]));
    expect(findings).toEqual([]);
  });

  it("calls no console.log in any ai module (console.error is required by A4)", () => {
    const callers = SOURCE_FILES
      .filter((file) => file.startsWith(AI_DIR))
      .filter((file) => /console\.log\s*\(/.test(codeOnly(readFileSync(join(ROOT, file), "utf-8"))));
    expect(callers).toEqual([]);
  });
});

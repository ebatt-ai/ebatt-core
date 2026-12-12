/**
 * EBATT-446 Sprint 6 / EBATT-447 (P26) — per-class Kt envelope wiring guard.
 *
 * WHAT THIS CATCHES. EBATT-446 (P25) shipped a per-class conservative Kt
 * envelope (`kt-class-envelope.ts`, `kt-class-envelope-resolve.ts`) as
 * evidence-only library code, inert until P26 wired it in deliberately.
 * EBATT-447 (P26) is that wire-up: `engine-ieee485.ts`'s `resolveKtAt` now
 * consumes `resolveClassEnvelopeKt` for the sub-hour VRLA band. Cases 1 and 2
 * below now pin the wiring's SHAPE — the engine is the one additional
 * consumer, and it reaches the envelope only through the resolver, never the
 * raw per-class table — rather than the wiring's absence. A future edit that
 * imports the envelope into a THIRD module, or that quietly redefines
 * `inferConstructionClass` a second time (diverging the offline audit
 * script's classification from any future engine consumer), would move a
 * customer-visible number with no test in the existing suite going red —
 * most existing engine tests exercise `resolveKtAt`'s values, not the shape
 * of what may reach it. This guard makes that silent drift fail the build.
 *
 * CONTENT, NEVER LINE NUMBER. Every assertion matches on file content, per
 * this guard family's established convention
 * (`ieee485-standard-attribution-guard.test.ts`,
 * `ieee485-long-end-notice-surface-guard.test.ts`) — this item's own spec
 * line anchors have already drifted since authoring.
 *
 * STATIC-SOURCE ONLY. No `vi.mock`, no engine invocation, no component
 * import — this guard only reads source text with `readFileSync` /
 * `readdirSync` / `statSync`, the same idiom
 * `ieee485-standard-attribution-guard.test.ts` uses (not the
 * `calculateIEEE485BatterySize`-invoking long-end-notice guard, which needs
 * `vi.mock("server-only", ...)` because it actually runs the engine).
 *
 * SIBLING OF RA-5, NOT A DUPLICATE. This guard proves inertness statically
 * at build time; `scripts/verify-ebatt-442-class-envelope-runtime.ts`'s RA-5
 * proves the same claim at runtime against a real Workers preview (the one
 * thing this guard cannot do) — same sibling relationship as EBATT-445's
 * guard/probe pair (SPEC.md §4.4).
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.cwd();

const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const ENGINE_MODULE = "src/lib/calculations/server/engine-ieee485.ts";
const KT_FLOOR_MODULE = "src/lib/calculations/server/tables/kt-floor-lead-acid.ts";
const CONSTRUCTION_CLASS_MODULE = "src/lib/calculations/shared/construction-class.ts";
const AUDIT_SCRIPT = "scripts/audit/EBATT-420-capacity-fraction.ts";
const IEEE485_ROUTE = "src/app/api/v1/calculate/ieee485/route.ts";

/** The two Sprint 2/3 envelope table modules. */
const ENVELOPE_TABLE_FILES = [
  "src/lib/calculations/server/tables/kt-class-envelope.ts",
  "src/lib/calculations/server/tables/kt-class-envelope-resolve.ts",
];

/**
 * EBATT-447 (P26): the engine is now an authorized consumer of the envelope
 * table modules — this item is the authorization. `ALLOWED_ENVELOPE_FILES`
 * is deliberately a second constant rather than a mutation of
 * `ENVELOPE_TABLE_FILES`, which case 2 below still uses to mean "the two
 * table files" specifically.
 */
const ALLOWED_ENVELOPE_FILES = [
  ...ENVELOPE_TABLE_FILES,
  "src/lib/calculations/server/engine-ieee485.ts",
];

/** Recursively collect `.ts`/`.tsx` file paths (repo-relative) under `dir`. */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const relPath = `${dir}/${entry}`;
    const full = join(ROOT, relPath);
    if (statSync(full).isDirectory()) {
      walkSourceFiles(relPath, found);
    } else if (extname(full) === ".ts" || extname(full) === ".tsx") {
      found.push(relPath);
    }
  }
  return found;
}

/**
 * Strip block comments (`/* ... *\/`) and whole-line `//` comments, so a
 * negative content assertion cannot be defeated by prose that quotes the
 * searched-for syntax inside a docblock. `construction-class.ts`'s own
 * header legitimately writes the string `` `import 'server-only'` `` as
 * explanatory prose (documenting its ABSENCE) — a bare substring search
 * would find that prose and misreport the file as importing it.
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

describe("EBATT-446 Sprint 6 / EBATT-447 (P26) — per-class Kt envelope wiring (static guard)", () => {
  it("case 1 — only the two envelope table files and the engine name kt-class-envelope under src/lib/", () => {
    const files = walkSourceFiles("src/lib");
    // Non-vacuity first: an absence check over a walk that scanned nothing proves nothing.
    expect(
      files.length,
      "the src/lib walk found no .ts/.tsx files — this guard is scanning nothing",
    ).toBeGreaterThan(50);

    const offenders: string[] = [];
    for (const file of files) {
      if (ALLOWED_ENVELOPE_FILES.includes(file)) continue;
      if (read(file).includes("kt-class-envelope")) offenders.push(file);
    }
    expect(
      offenders,
      "a file under src/lib/ other than the two envelope table modules and " +
        `the engine references "kt-class-envelope":\n${offenders.join("\n")}\n` +
        "EBATT-447 (P26) authorizes exactly one additional consumer, the " +
        "engine — a further file needs its own authorizing item.",
    ).toEqual([]);
  });

  it("case 2 — engine-ieee485.ts consumes the envelope through resolveClassEnvelopeKt, never the raw table", () => {
    const src = read(ENGINE_MODULE);
    for (const needle of [
      "kt-class-envelope",
      "kt-class-envelope-resolve",
      "resolveClassEnvelopeKt",
      "monotone: true",
    ]) {
      expect(
        src.includes(needle),
        `${ENGINE_MODULE} does not contain "${needle}" — EBATT-447 (P26) ` +
          "wires the per-class envelope into the engine's sub-hour VRLA " +
          "branch, mandatorily with the monotone repair (SPEC.md §3.2).",
      ).toBe(true);
    }
    expect(
      src.includes("CLASS_ENVELOPE"),
      `${ENGINE_MODULE} contains "CLASS_ENVELOPE" — the engine must consume ` +
        "the envelope only through resolveClassEnvelopeKt, never the raw " +
        "per-class table.",
    ).toBe(false);
  });

  it("case 3 — the engine no longer imports applySubHourFloor; the envelope resolves the whole band", () => {
    const src = read(ENGINE_MODULE);

    const floorImport = src.match(
      /import\s*\{([^}]*)\}\s*from\s*"\.\/tables\/kt-floor-lead-acid"/,
    );
    expect(floorImport, `${ENGINE_MODULE} no longer imports from kt-floor-lead-acid`).not.toBeNull();

    // EBATT-448 Sprint 3 retires the floor from the live path (DP-66). The
    // disclosure and the chemistry gate stay — only the resolver goes.
    expect(floorImport![1]).not.toContain("applySubHourFloor");
    expect(floorImport![1]).toContain("FLOORED_CHEMISTRIES");
    expect(floorImport![1]).toContain("SUB_HOUR_FLOOR_NOTE");

    // Bound resolveKtAt's own span by the next function/export declaration
    // that follows it, per this guard family's content-over-line-number
    // convention (precedent: ieee485-long-end-notice-surface-guard.test.ts).
    const fnStart = src.indexOf("function resolveKtAt(");
    expect(fnStart, `${ENGINE_MODULE} no longer declares resolveKtAt`).toBeGreaterThan(-1);
    const nextFnOffset = src.slice(fnStart + 1).search(/\n(export )?function /);
    const fnEnd = nextFnOffset === -1 ? src.length : fnStart + 1 + nextFnOffset;
    const body = src.slice(fnStart, fnEnd);
    expect(body.includes("resolveClassEnvelopeKt(")).toBe(true);
    expect(body.includes("applySubHourFloor(")).toBe(false);
  });

  it("case 4 — the EBATT-419 floor table is unchanged: vrla-only, 60-min boundary, ADR-016-pending note", () => {
    const src = read(KT_FLOOR_MODULE);

    const flooredMatch = src.match(/FLOORED_CHEMISTRIES\s*=\s*\[([^\]]*)\]/);
    expect(flooredMatch, `${KT_FLOOR_MODULE} no longer declares FLOORED_CHEMISTRIES`).not.toBeNull();
    // EBATT-804 amendment 9: `vla` is the sanctioned second entry (DP-39 was
    // lifted for the envelope gate only). The membership check stays exact, so
    // a third chemistry, or dropping either sanctioned one, still fails.
    expect(flooredMatch![1]).toContain('"vrla"');
    expect(flooredMatch![1]).toContain('"vla"');
    expect(
      flooredMatch![1].match(/"[a-z]+"/g),
      "FLOORED_CHEMISTRIES must name exactly vrla and vla — the floor's " +
        "chemistry scope has changed outside EBATT-804's remit.",
    ).toEqual(['"vrla"', '"vla"']);

    expect(
      src.includes("SUB_HOUR_BOUNDARY_MINUTES = 60"),
      `${KT_FLOOR_MODULE}'s sub-hour boundary is no longer 60 minutes.`,
    ).toBe(true);

    expect(
      src.includes("ratified by ADR-016 (ruling l.i)"),
      `${KT_FLOOR_MODULE}'s SUB_HOUR_FLOOR_NOTE no longer discloses that the ` +
        "bound is an interim conservative bound ratified by ADR-016 — this " +
        "note is what tells the customer the value is interim and not a " +
        "cell-specific manufacturer value.",
    ).toBe(true);
  });

  it("case 5 — inferConstructionClass is declared exactly once, and the audit script only re-exports it", () => {
    const declarationSites: string[] = [];
    for (const dir of ["src", "scripts"]) {
      for (const file of walkSourceFiles(dir)) {
        if (/\bfunction inferConstructionClass\(/.test(read(file))) {
          declarationSites.push(file);
        }
      }
    }
    expect(
      declarationSites,
      "inferConstructionClass must be declared exactly once across src/ and " +
        "scripts/ — a second declaration risks the offline audit's " +
        "classification diverging from any future engine consumer (P26).",
    ).toEqual([CONSTRUCTION_CLASS_MODULE]);

    const auditSrc = read(AUDIT_SCRIPT);
    expect(
      auditSrc.includes("export { inferConstructionClass }"),
      `${AUDIT_SCRIPT} no longer re-exports inferConstructionClass from ` +
        `${CONSTRUCTION_CLASS_MODULE}.`,
    ).toBe(true);
    expect(
      /\bfunction inferConstructionClass\(/.test(auditSrc),
      `${AUDIT_SCRIPT} now redefines inferConstructionClass instead of ` +
        `re-exporting the single definition in ${CONSTRUCTION_CLASS_MODULE}.`,
    ).toBe(false);
  });

  it("case 6 — construction-class.ts stays free of an actual server-only import", () => {
    const codeOnly = stripComments(read(CONSTRUCTION_CLASS_MODULE));
    for (const form of ['import "server-only"', "import 'server-only'"]) {
      expect(
        codeOnly.includes(form),
        `${CONSTRUCTION_CLASS_MODULE} now contains ${form} — this module must ` +
          "stay importable from a plain tsx process (the offline audit " +
          "script's runtime), where server-only resolves to the throwing " +
          "build.",
      ).toBe(false);
    }
  });

  /**
   * EBATT-452 (P23b1) shipped the first leg below, pinning the engine's
   * inert default. EBATT-454 (P23b3) is the item that wires a production
   * caller and INVERTS the second leg — see the leg's own comment.
   */
  it('case 7 — the class parameter defaults to "unknown", and the calculate route is its one production supplier', () => {
    const src = read(ENGINE_MODULE);

    // The parameter exists and defaults to the aggregate branch.
    expect(
      /cls:\s*EnvelopeClass\s*=\s*"unknown"/.test(src),
      `${ENGINE_MODULE} no longer defaults resolveKtAt's class parameter to ` +
        '"unknown" — EBATT-452 (P23b1) threads the parameter INERT; the ' +
        "default is what keeps every existing caller byte-identical.",
    ).toBe(true);

    // EBATT-454 (P23b3) INVERTED THIS LEG. Until this item, route.ts named
    // neither needle and the class parameter was inert. It is now WIRED: the
    // route resolves a construction class from the selected catalogue model and
    // forwards it. This leg is now a forward fence — it goes red if the wiring
    // is reverted or refactored out of route.ts.
    const route = read(IEEE485_ROUTE);
    for (const needle of ["resolveConstructionClass", "class-resolution"]) {
      expect(
        route.includes(needle),
        `route.ts no longer contains "${needle}" — EBATT-454 (P23b3) wires ` +
          "server-side class resolution into the calculate route; losing it " +
          "silently reverts every selected-model calculation to the aggregate " +
          "envelope with no disclosure.",
      ).toBe(true);
    }
  });
});

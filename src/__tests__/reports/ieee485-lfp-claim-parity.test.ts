/**
 * EBATT-913 Sprint 3 — claim parity guard for the LFP report section.
 *
 * The shipped LFP section must not resurrect any generic-estimate claim (no
 * Peukert exponent, no efficiency row, no Max DoD, no IEEE 485 citation, no
 * Lithium-Ion label, no electrolyte) and must not re-type an engine figure:
 * every working line is interpolated from the engine's `working.*` strings, so
 * the arithmetic has one source of truth.
 *
 * Static source only (`readFileSync` + regex) — the same convention as
 * `src/__tests__/tools/ieee485-pdf-claim-parity.test.ts`. This guard reads code
 * AND comments: a prose "IEEE 485" in a comment is the same false citation as
 * one in a rendered string.
 *
 * The rendered-text absence of the same tokens is independently pinned by the
 * `BANNED` guard at `ieee485-lfp-report.test.tsx:100`. This file is the source
 * half; that file is the customer-visible half.
 *
 * The L2 contract identifiers `IEEE485LithiumSizing` / `IEEE485LithiumReportSection`
 * are mandated by spec §4.1 and necessarily contain "IEEE485". They are stripped
 * before the source sweep so the guard forbids the prose citation while
 * permitting the type names.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const COMPONENT = "src/components/tools/IEEE485LithiumReportSection.tsx";

/** Generic-estimate claims and the IEEE 485 citation the LFP body must not make. */
const BANNED = /Peukert|Efficiency|Max DoD|IEEE\s*485|Lithium-Ion|electrolyte/i;

/** Figures the engine computes; re-typing one here would fork the arithmetic. */
const ENGINE_FIGURES = ["333.4", "482.5", "300.0", "330.0"] as const;

function readOrFail(rel: string): string {
  const path = join(ROOT, rel);
  expect(existsSync(path), `${rel} is missing`).toBe(true);
  return readFileSync(path, "utf-8");
}

const source = readOrFail(COMPONENT);

describe("EBATT-913 — the LFP report section makes no generic claim", () => {
  it("reads the component non-vacuously and interpolates the working lines", () => {
    expect(source.length, `${COMPONENT} read empty`).toBeGreaterThan(2000);
    expect(source).toContain("Sized by:");
    expect(source).toContain("working.sizedBy");
    expect(source).toContain("working.ampereHours");
    expect(source).toContain("working.current");
    expect(source).toContain("lithium.headlineAh");
  });

  it("contains no generic-lithium token or IEEE 485 citation, comments included", () => {
    // Strip only the mandated contract identifiers (`IEEE485LithiumSizing`,
    // `IEEE485LithiumReportSection`, …) and the import path that carries the
    // same token (`@/lib/calculations/shared/ieee485-lithium-result`); a prose
    // "IEEE 485" — spaced, as the spec's citation regex means it — still fails.
    // `i` and `-` are required: the module specifier is lower-case and hyphenated.
    const prose = source.replace(/\bIEEE485[A-Za-z-]*/gi, "");
    expect(prose, `${COMPONENT} reintroduced a generic claim`).not.toMatch(BANNED);
  });

  it.each(ENGINE_FIGURES)("does not re-type the engine figure %s", (figure) => {
    expect(source, `${COMPONENT} re-typed the engine figure "${figure}"`).not.toContain(figure);
  });
});

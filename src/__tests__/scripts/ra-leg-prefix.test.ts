/**
 * #945 (EBATT-706): the §8.A leg floor counts only `PASS  RA-` / `FAIL  RA-`
 * (scripts/ra-floor-guard.sh). Every probe listed here prints its legs through a
 * printer that prefixes `RA-`, so deleting or unregistering it lowers the floor's
 * count. A printer that loses the prefix makes its legs invisible to the floor again.
 * EBATT-708 (P07) appended leg files 0330 onward; 0480 is pinned by the mixed-probe case below.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const RA_PREFIXED_PROBES: readonly string[] = [
  "scripts/verify-preview-origin-posture.ts",
  "scripts/verify-expert-authz-origin.ts",
  "scripts/verify-expert-reply-runtime.ts",
  "scripts/verify-ebatt-363-anon-quota-runtime.ts",
  "scripts/verify-ieee485-baseline-runtime.ts",
  "scripts/verify-ieee485-longduration-runtime.ts",
  "scripts/verify-ebatt-416-provenance-runtime.ts",
  "scripts/verify-ebatt-409-inverter-efficiency-runtime.ts",
  "scripts/verify-ebatt-412-methodology-runtime.ts",
  "scripts/verify-calcom-webhook-runtime.ts",
  "scripts/verify-expert-confirmation-runtime.ts",
  "scripts/verify-admin-expert-requests-runtime.ts",
  "scripts/verify-expert-queue-runtime.ts",
  "scripts/verify-expert-reply-page-gate.ts",
  "scripts/verify-admin-role-update-runtime.ts",
  "scripts/verify-design-studio-runtime.ts",
  "scripts/verify-candidate-cards-runtime.ts",
  "scripts/verify-placement-overrides-runtime.ts",
  "scripts/verify-measure-tool-runtime.ts",
  "scripts/verify-walkthrough-runtime.ts",
  "scripts/verify-dc-send-runtime.ts",
  "scripts/verify-atlas-promotion.ts",
  "scripts/verify-dc-calculate-runtime.ts",
  "scripts/verify-dc-configurator-runtime.ts",
  "scripts/verify-ebatt-496-dc-labels-runtime.ts",
  "scripts/verify-charger-envelope-runtime.ts",
  "scripts/verify-dxf-export-runtime.ts",
  "scripts/verify_dxf_roundtrip.py",
  "scripts/verify-h2-venting-bugfix-510-runtime.ts",
  "scripts/verify-ebatt-419-sub-hour-floor-runtime.ts",
  "scripts/verify-ebatt-424-provenance-runtime.ts",
  "scripts/verify-ebatt-418-clause-citation-runtime.ts",
  "scripts/verify-ebatt-434-tool-payload-unit-runtime.ts",
  "scripts/verify-ebatt-477-assistant-model-runtime.ts",
  "scripts/verify-ebatt-438-out-of-range-runtime.ts",
  "scripts/verify-ebatt-478-h2-anon-runtime.ts",
  "scripts/verify-rack-catalog-runtime.ts",
  "scripts/verify-rack-optimize-runtime.ts",
  "scripts/verify-rack-mode-runtime.ts",
  "scripts/verify-rack-drawings-runtime.ts",
  "scripts/verify-floor-loading-runtime.ts",
  "scripts/verify-ebatt-386-anon-optimize-runtime.ts",
  "scripts/verify-dc-recommend-runtime.ts",
  "scripts/verify-ebatt-391-runtime.ts",
  "scripts/verify-ebatt-332-packages-runtime.ts",
  "scripts/verify-atlas-lifecycle.ts",
  "scripts/verify-booking-flag-inlined.ts",
  "scripts/verify-dr-mon-002-runtime.ts",
  "scripts/verify-ebatt-413-aging-factor-runtime.ts",
];

/** A line that prints a leg marker: the `"PASS" : "FAIL"` ternary, or a literal `PASS  ` / `FAIL  ` in a string. */
const PRINTER = /(["'])PASS\1 : \1FAIL\1|["'`]\s*(?:PASS|FAIL) {2}/;
/** The marker is followed by `RA-`: `}  RA-${name}` for the ternary, `PASS  RA-` / `FAIL  RA-` for a literal. */
const PREFIXED = /(?:\}|PASS|FAIL) {2}RA-/;

function printerLines(path: string): string[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => PRINTER.test(line));
}

describe("§8.A legs print under the RA- floor (#945)", () => {
  it.each(RA_PREFIXED_PROBES)("%s has at least one leg printer", (path) => {
    expect(printerLines(path).length).toBeGreaterThan(0);
  });

  it.each(RA_PREFIXED_PROBES)("%s prefixes RA- at every leg printer", (path) => {
    const unprefixed = printerLines(path).filter((line) => !PREFIXED.test(line));
    expect(unprefixed).toEqual([]);
  });
});

/**
 * The mixed probe (leg 0480): its legs carry `RA-` at each `check(` call site,
 * so its shared printer stays unprefixed (prefixing it would print `RA-RA-`).
 * Every literal or template label passed to check() must start with `RA-`.
 */
const MIXED_PROBE = "scripts/verify-ebatt-415-section-method-runtime.ts";

describe("§8.A legs of the mixed probe carry RA- at the call site (#945)", () => {
  it(`${MIXED_PROBE} passes only RA- labels to check()`, () => {
    const src = readFileSync(MIXED_PROBE, "utf8");
    const labels = [...src.matchAll(/\bcheck\(\s*(["`])([^"`]{0,8})/g)].map((m) => m[2]);
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.filter((l) => !l.startsWith("RA-"))).toEqual([]);
  });
});

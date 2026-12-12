/**
 * EBATT-402 — fail-loud pin for the ebatt-33x §8.A probes' authenticated block.
 *
 * The authenticated block used to be gated on `EBATT_33*_…` credential
 * variables that nothing set, so it printed a skip notice and exited 0. Once a
 * workflow step makes one of these probes a required context, that exit 0 is a
 * false green. This file pins the two properties that close it: credentials
 * resolve from the seed's `FIXTURE`, and required mode asserts that every
 * authenticated assertion was evaluated.
 *
 * Static-source only: `readFileSync` + regex, no network and no `tsx` — the
 * sibling convention in this directory. Both probes are covered: the first
 * describe pins the ebatt-333 probe, the second pins the ebatt-334 probe and
 * the cross-probe parity of the SUMMARY grammar.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PROBE_333 = "scripts/verify-ebatt-333-schedules-runtime.ts";
const PROBE_334 = "scripts/verify-ebatt-334-runtime.ts";
const PROBES = [PROBE_333, PROBE_334] as const;

/** Every stable assertion id the ebatt-333 probe must carry (SPEC §4.6): 12
 *  unauthenticated + 8 authenticated. `A0a` is the required-mode armed marker,
 *  not a tallied assertion, so it is deliberately absent. */
const IDS_333 = [
  "U1a",
  "U1b",
  "U2a",
  "U2b",
  "U3a",
  "U3b",
  "U4a",
  "U4b",
  "U5a",
  "U5b",
  "U6a",
  "U6b",
  "A1a",
  "A1b",
  "A2a",
  "A2b",
  "A3a",
  "A4a",
  "A4b",
  "A5a",
] as const;

/** Every stable assertion id the ebatt-334 probe must carry (SPEC §4.6): 4
 *  unauthenticated + 4 authenticated. `A0a` is the required-mode armed marker,
 *  not a tallied assertion, so it is deliberately absent. */
const IDS_334 = [
  "U1a",
  "U1b",
  "U2a",
  "U2b",
  "A1a",
  "A2a",
  "A2b",
  "A3a",
] as const;

function readProbe(rel: string): string {
  const path = join(process.cwd(), rel);
  // Fail loudly rather than silently passing on a renamed/removed file.
  expect(existsSync(path), `${rel} is missing`).toBe(true);
  return readFileSync(path, "utf-8");
}

describe("EBATT-402: the ebatt-333 §8.A probe is fail-loud, not self-skipping", () => {
  it("resolves credentials from the ebatt-333 seed's FIXTURE", () => {
    expect(
      readProbe(PROBE_333),
      "the probe must import FIXTURE from ./seed-ebatt-333-schedules-e2e — a " +
        "rename of that seed must update this import, not silently drop it",
    ).toMatch(
      /import \{ FIXTURE \} from ['"]\.\/seed-ebatt-333-schedules-e2e['"]/,
    );
  });

  it("declares required mode as EBATT_333_REQUIRE_AUTH === '1'", () => {
    expect(
      readProbe(PROBE_333),
      "required mode must be opt-in via EBATT_333_REQUIRE_AUTH=1",
    ).toMatch(/process\.env\.EBATT_333_REQUIRE_AUTH === ['"]1['"]/);
  });

  it("pins the authenticated assertion count at 8", () => {
    expect(
      readProbe(PROBE_333),
      "AUTH_ASSERTIONS_EXPECTED is the post-condition's yardstick; the " +
        "ebatt-333 §8.A block has eight authenticated assertions",
    ).toMatch(/const AUTH_ASSERTIONS_EXPECTED = 8;/);
  });

  it("exits 1 under required mode when the executed count falls short", () => {
    const src = readProbe(PROBE_333);
    expect(
      src,
      "required mode must compare the executed count against " +
        "AUTH_ASSERTIONS_EXPECTED",
    ).toMatch(/executed !== AUTH_ASSERTIONS_EXPECTED/);
    // The comparison is only meaningful if it can end the process.
    const guardIndex = src.indexOf("executed !== AUTH_ASSERTIONS_EXPECTED");
    expect(
      src.indexOf("process.exit(1)", guardIndex),
      "the executed-count comparison must be followed by process.exit(1) — a " +
        "shortfall that only logs is still a false green",
    ).toBeGreaterThan(guardIndex);
  });

  it.each(IDS_333)(
    "carries the stable assertion id %s exactly once",
    (id) => {
      const src = readProbe(PROBE_333);
      expect(
        src.match(new RegExp(`"${id}"`, "g")) ?? [],
        `assertion id ${id} must appear exactly once as a quoted literal — a ` +
          "renumber breaks the transcripts P07 quotes verbatim",
      ).toHaveLength(1);
    },
  );

  it("mentions REQUIRE_AUTH before any SKIP literal", () => {
    const src = readProbe(PROBE_333);
    const firstRequireAuth = src.indexOf("REQUIRE_AUTH");
    expect(
      firstRequireAuth,
      "the probe must mention REQUIRE_AUTH at all",
    ).toBeGreaterThanOrEqual(0);
    // Deliberately weak: a regex cannot decide reachability. This asserts only
    // the textual ordering — that no SKIP literal appears above the first
    // REQUIRE_AUTH mention. The real proof that the skip path is closed is the
    // §8.A runtime-acceptance run, not this test.
    const skipIndices: number[] = [];
    for (let i = src.indexOf("SKIP"); i !== -1; i = src.indexOf("SKIP", i + 1)) {
      skipIndices.push(i);
    }
    for (const index of skipIndices) {
      expect(
        index,
        "a SKIP literal appears before any REQUIRE_AUTH mention (typically a " +
          "docblock line describing the old self-skipping behaviour)",
      ).toBeGreaterThan(firstRequireAuth);
    }
  });

  it("still satisfies the EBATT-400 probeFetch pins", () => {
    const src = readProbe(PROBE_333);
    expect(
      src,
      "the probe must keep importing the bounded helper from ./lib/probe-fetch",
    ).toMatch(/import \{ probeFetch \} from ['"]\.\/lib\/probe-fetch['"]/);
    expect(
      src.match(/await fetch\(|= fetch\(/g) ?? [],
      "the probe must not reintroduce Node's unbounded fetch (#557)",
    ).toHaveLength(0);
    expect(
      src.match(/\.clone\(\)/g) ?? [],
      "probeFetch already buffered the body — a clone is a second, unbounded pass",
    ).toHaveLength(0);
    expect(
      src,
      "the probe must parse the buffered text rather than re-reading a stream",
    ).toContain("JSON.parse(res.text)");
  });

  it("gates the authenticated block on required mode, not raw credential presence", () => {
    const src = readProbe(PROBE_333);
    expect(
      src,
      "the block must run when required mode is on OR explicit credentials " +
        "were supplied — FIXTURE supplies the values, it does not decide " +
        "whether the block runs",
    ).toContain("const runAuth = REQUIRE_AUTH ||");
    expect(
      src,
      "the old `if (!ownerCookie || …)` gate must be gone: with FIXTURE " +
        "fallbacks it is permanently false, which would fire the authenticated " +
        "assertions at production on every default invocation",
    ).not.toContain("if (!ownerCookie ||");
  });
});

describe("EBATT-402: the ebatt-334 §8.A probe is fail-loud, and both probes share one grammar", () => {
  it("resolves credentials from the ebatt-333 seed's FIXTURE", () => {
    expect(
      readProbe(PROBE_334),
      "the ebatt-334 probe must import FIXTURE from " +
        "./seed-ebatt-333-schedules-e2e — the vendor principals and the orphan " +
        "RFQ live in the 333 seed, so a rename of THAT seed must update this " +
        "import rather than silently dropping the orphan RFQ",
    ).toMatch(
      /import \{ FIXTURE \} from ['"]\.\/seed-ebatt-333-schedules-e2e['"]/,
    );
  });

  it("declares required mode as EBATT_334_REQUIRE_AUTH === '1'", () => {
    expect(
      readProbe(PROBE_334),
      "required mode must be opt-in via EBATT_334_REQUIRE_AUTH=1",
    ).toMatch(/process\.env\.EBATT_334_REQUIRE_AUTH === ['"]1['"]/);
  });

  it("pins the authenticated assertion count at 4", () => {
    expect(
      readProbe(PROBE_334),
      "AUTH_ASSERTIONS_EXPECTED is the post-condition's yardstick; the " +
        "ebatt-334 §8.A block has four authenticated assertions",
    ).toMatch(/const AUTH_ASSERTIONS_EXPECTED = 4;/);
  });

  it("exits 1 under required mode when the executed count falls short", () => {
    const src = readProbe(PROBE_334);
    expect(
      src,
      "required mode must compare the executed count against " +
        "AUTH_ASSERTIONS_EXPECTED",
    ).toMatch(/executed !== AUTH_ASSERTIONS_EXPECTED/);
    // The comparison is only meaningful if it can end the process.
    const guardIndex = src.indexOf("executed !== AUTH_ASSERTIONS_EXPECTED");
    expect(
      src.indexOf("process.exit(1)", guardIndex),
      "the executed-count comparison must be followed by process.exit(1) — a " +
        "shortfall that only logs is still a false green",
    ).toBeGreaterThan(guardIndex);
  });

  it.each(IDS_334)("carries the stable assertion id %s exactly once", (id) => {
    const src = readProbe(PROBE_334);
    expect(
      src.match(new RegExp(`"${id}"`, "g")) ?? [],
      `assertion id ${id} must appear exactly once as a quoted literal — a ` +
        "renumber breaks the transcripts P07 quotes verbatim",
    ).toHaveLength(1);
  });

  it("mentions REQUIRE_AUTH before any SKIP literal", () => {
    const src = readProbe(PROBE_334);
    const firstRequireAuth = src.indexOf("REQUIRE_AUTH");
    expect(
      firstRequireAuth,
      "the probe must mention REQUIRE_AUTH at all",
    ).toBeGreaterThanOrEqual(0);
    // Deliberately weak: a regex cannot decide reachability. This asserts only
    // the textual ordering — that no SKIP literal appears above the first
    // REQUIRE_AUTH mention. The real proof that the skip path is closed is the
    // §8.A runtime-acceptance run, not this test.
    const skipIndices: number[] = [];
    for (let i = src.indexOf("SKIP"); i !== -1; i = src.indexOf("SKIP", i + 1)) {
      skipIndices.push(i);
    }
    for (const index of skipIndices) {
      expect(
        index,
        "a SKIP literal appears before any REQUIRE_AUTH mention (typically a " +
          "docblock line describing the old self-skipping behaviour)",
      ).toBeGreaterThan(firstRequireAuth);
    }
  });

  it("still satisfies the EBATT-400 probeFetch pins", () => {
    const src = readProbe(PROBE_334);
    expect(
      src,
      "the probe must keep importing the bounded helper from ./lib/probe-fetch",
    ).toMatch(/import \{ probeFetch \} from ['"]\.\/lib\/probe-fetch['"]/);
    expect(
      src.match(/await fetch\(|= fetch\(/g) ?? [],
      "the probe must not reintroduce Node's unbounded fetch (#557)",
    ).toHaveLength(0);
    expect(
      src.match(/\.clone\(\)/g) ?? [],
      "probeFetch already buffered the body — a clone is a second, unbounded pass",
    ).toHaveLength(0);
    expect(
      src,
      "the probe must parse the buffered text rather than re-reading a stream",
    ).toContain("JSON.parse(res.text)");
  });

  it("gates the authenticated block on required mode, not raw credential presence", () => {
    const src = readProbe(PROBE_334);
    expect(
      src,
      "the block must run when required mode is on OR explicit credentials " +
        "were supplied — FIXTURE supplies the values, it does not decide " +
        "whether the block runs",
    ).toContain("const runAuth = REQUIRE_AUTH ||");
    expect(
      src,
      "the old `if (!ownerCookie || …)` gate must be gone: with FIXTURE " +
        "fallbacks it is permanently false, which would fire the authenticated " +
        "assertions at production on every default invocation",
    ).not.toContain("if (!ownerCookie ||");
  });

  it("pins exactly the two probes this spec makes fail-loud", () => {
    // Mirrors ebatt-33x-probe-fetch-guard.test.ts:30-35 — an emptied list would
    // make every it.each below vacuous and pass silently.
    expect(
      PROBES,
      "the probe list went vacuous — a rename must update it, not empty it",
    ).toHaveLength(2);
  });

  it.each(PROBES)("%s emits the shared SUMMARY grammar", (probe) => {
    const src = readProbe(probe);
    // The two probes deliberately duplicate the emitter rather than share a
    // module (SPEC §10 caps the file list); this case is what keeps the
    // duplicates in step, so P07 can transcribe both with one grep.
    expect(
      src,
      `${probe} must emit a terminal SUMMARY line whose mode is interpolated`,
    ).toMatch(/SUMMARY mode=\$\{/);
    for (const field of ["unauth=", "auth=", "executed=", "failed="]) {
      expect(
        src,
        `${probe}'s SUMMARY line must carry the ${field} field`,
      ).toContain(field);
    }
  });
});

/**
 * EBATT-400 — probeFetch conversion pin for the two EBATT-33x §8.A probes.
 *
 * `preview-liveness-ci-guard.test.ts` sweeps only probes the acceptance workflow
 * NAMES (`invokedProbes()` regexes the workflow text). EBATT-403 wired both
 * probes below into `ebatt-269-runtime` in required mode, so that sweep now
 * reaches them; this file additionally pins the single-buffered-read idiom the
 * workflow guard does not check.
 *
 * Static-source only: `readFileSync` + regex, no network and no `tsx` — the
 * sibling convention in this directory.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PROBES = [
  "scripts/verify-ebatt-333-schedules-runtime.ts",
  "scripts/verify-ebatt-334-runtime.ts",
] as const;

function readProbe(rel: string): string {
  const path = join(process.cwd(), rel);
  // Fail loudly rather than silently passing on a renamed/removed file.
  expect(existsSync(path), `${rel} is missing`).toBe(true);
  return readFileSync(path, "utf-8");
}

describe("EBATT-400: the ebatt-33x runtime probes are bound by probeFetch (#557)", () => {
  it("pins exactly the two probes this spec converts", () => {
    expect(
      PROBES,
      "the probe list went vacuous — a rename must update it, not empty it",
    ).toHaveLength(2);
  });

  it.each(PROBES)("%s uses probeFetch and no bare fetch(", (probe) => {
    const src = readProbe(probe);
    // Mirrors preview-liveness-ci-guard.test.ts so the two agree once P06 wires
    // these probes and both are asserting the same property.
    expect(
      src.match(/await fetch\(|= fetch\(/g) ?? [],
      `${probe} still calls Node's unbounded fetch — a stalled preview hangs it ~300 s (#557)`,
    ).toHaveLength(0);
    expect(
      src,
      `${probe} must import the bounded helper from ./lib/probe-fetch`,
    ).toMatch(/import \{ probeFetch \} from ['"]\.\/lib\/probe-fetch['"]/);
  });

  it.each(PROBES)("%s reads the body once, from the buffered text", (probe) => {
    const src = readProbe(probe);
    // probeFetch buffers inside the armed window and hands back `text`; a
    // surviving `res.clone()` means a second pass the timeout does not cover.
    expect(
      src.match(/\.clone\(\)/g) ?? [],
      `${probe} still clones the response — probeFetch already buffered it`,
    ).toHaveLength(0);
    expect(
      src,
      `${probe} must parse the buffered text rather than re-reading a stream`,
    ).toContain("JSON.parse(res.text)");
  });
});

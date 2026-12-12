/**
 * Guard for the guard. The failure this protects against — an unpatched
 * middleware-manifest getter shipping to Workers — has taken the whole site
 * down at least three times (EBATT-315 S3, EBATT-316 S1, EBATT-336), so the
 * detector itself needs to be provably correct in both directions.
 *
 * The signatures asserted here were verified against a real
 * `opennextjs-cloudflare build` output (17.6MB handler.mjs: 1 patched getter,
 * 0 unpatched survivors), cross-checked with an independent grep, and match
 * what pipeline deployers have recorded by hand in
 * docs/architecture-status/EBATT-{318-Sprint3,319-Sprint2,322-Sprint1,330-Sprint2}.md
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  judgeBundle,
  checkBuiltBundle,
  PATCHED,
  UNPATCHED,
} from "../../../scripts/opennext-patch-guard";

/**
 * Both fixtures use literals VERIFIED against a real build, not paraphrased
 * from prose. The healthy form is `getMiddlewareManifest(){return null}` — an
 * earlier draft of this file guessed `get middlewareManifest()` (a spaced
 * getter, as the incident write-ups describe it in words) and these tests
 * correctly failed, which is the reason the distinction is called out here.
 */
const HEALTHY = `var e={};getMiddlewareManifest(){return null}`;
/**
 * The survivor that ships a site-wide 500. `require(this.middlewareManifestPath)`
 * is the verified-fatal substring; the surrounding syntax is not asserted
 * because no unpatched bundle was available to observe (every build inspected
 * had 0 survivors), and inventing that context is what broke the fixture above.
 */
const BROKEN = `var e={};getMiddlewareManifest(){return require(this.middlewareManifestPath)}`;

describe("signature regexes", () => {
  it("matches the real patched getter emitted by a healthy build", () => {
    PATCHED.lastIndex = 0;
    expect(PATCHED.test("getMiddlewareManifest(){return null}")).toBe(true);
  });

  it("tolerates whitespace variation without depending on exact spacing", () => {
    for (const v of [
      "getMiddlewareManifest(){return null}",
      "getMiddlewareManifest() { return null }",
      "getMiddlewareManifest ( ) {\n  return null;\n}",
    ]) {
      PATCHED.lastIndex = 0;
      expect(PATCHED.test(v), v).toBe(true);
    }
  });

  it("matches the unpatched survivor that kills the site", () => {
    UNPATCHED.lastIndex = 0;
    expect(UNPATCHED.test("require(this.middlewareManifestPath)")).toBe(true);
  });

  it("is stateless across calls despite the /g flag", () => {
    // A /g regex carries lastIndex; a leak here would make the guard
    // non-deterministic — passing or failing depending on call order.
    for (let i = 0; i < 3; i++) {
      expect(judgeBundle(HEALTHY).ok, `iteration ${i}`).toBe(true);
      expect(judgeBundle(BROKEN).ok, `iteration ${i}`).toBe(false);
    }
  });
});

describe("judgeBundle", () => {
  it("passes a healthy bundle", () => {
    const v = judgeBundle(HEALTHY);
    expect(v.ok).toBe(true);
    expect(v.patched).toBe(1);
    expect(v.unpatched).toBe(0);
  });

  it("fails a bundle with a surviving unpatched require", () => {
    const v = judgeBundle(BROKEN);
    expect(v.ok).toBe(false);
    expect(v.unpatched).toBe(1);
    expect(v.reason).toMatch(/unpatched/i);
  });

  it("fails when the patch simply did not apply (no getter at all)", () => {
    const v = judgeBundle("var e={};// nothing relevant here");
    expect(v.ok).toBe(false);
    expect(v.patched).toBe(0);
    expect(v.reason).toMatch(/did not apply/i);
  });

  it("prioritises the unpatched survivor in its diagnosis", () => {
    // Both present: the survivor is the one that actually 500s, so it must be
    // the reported cause even though a patched getter also exists.
    const v = judgeBundle(HEALTHY + "\n" + BROKEN);
    expect(v.ok).toBe(false);
    expect(v.patched).toBeGreaterThan(0);
    expect(v.reason).toMatch(/unpatched/i);
  });
});

describe("checkBuiltBundle", () => {
  it("throws rather than passing vacuously when the bundle is absent", () => {
    // A guard that goes green because it found nothing to inspect is worse
    // than no guard — it reads as proof. This is the regression test for that.
    expect(() => checkBuiltBundle("/nonexistent/handler.mjs")).toThrow(
      /bundle not found/i,
    );
  });

  it("reads and judges a real file from disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "opennext-guard-"));
    try {
      const p = join(dir, "handler.mjs");
      writeFileSync(p, HEALTHY, "utf8");
      expect(checkBuiltBundle(p).ok).toBe(true);
      writeFileSync(p, BROKEN, "utf8");
      expect(checkBuiltBundle(p).ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

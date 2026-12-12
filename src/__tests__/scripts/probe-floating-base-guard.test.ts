/**
 * #986 guard — a probe must not assert a property of an ambient git range.
 *
 * WHY. A probe that builds a range from `GITHUB_BASE_REF`, `HEAD`, `@` or `merge-base` asserts
 * something about *whatever branch the suite runs on*, not about the spec it names. The pre-#985
 * RA-502d did exactly that (`git show 6759c6e7e:scripts/verify-ebatt-502-bugfix13-scope-runtime.ts`
 * lines 285-287 and 306); it held on its own PR and then red-flagged the next spec that touched
 * `src/`.
 *
 * SCOPE — DELIBERATELY WIDER THAN THE PRD WORDING (amendment N6). The PRD asks for "the range
 * computation and the spec-scoped assertion together". This guard flags EVERY git range that
 * mentions an ambient ref, because deciding mechanically whether a claim is spec-scoped is the
 * judgement that failed in the first place; failing safe beats failing clever. The single exemption
 * is a source line of the form `// floating-base: repo-wide invariant — <reason>`. A REVIEWER MUST
 * REJECT that line on any claim that concerns a single spec; it exists only for a probe that
 * genuinely asserts a repo-wide property.
 *
 * Static-source only: `readFileSync` + regex, the convention of the sibling guards in this
 * directory. Comment lines are stripped before matching, so prose ABOUT the defect cannot trip it.
 *
 * AUDIT AT HEAD c30e79b1b (2026-11-14, planner dispatch): 263 `scripts/verify-*.ts`. Exactly two
 * spawn git — `verify-ebatt-502-bugfix13-scope-runtime.ts` (pinned SHAs since #985; clean) and
 * `verify-ebatt-627-distswmodel.ts` (`rev-parse --short HEAD` for a label, no range; clean).
 * Expected findings: 0.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A git subprocess: execFileSync("git", …), execSync(`git …`), spawnSync("git", …), etc. */
const GIT_CALL = /\b(?:execFileSync|execSync|spawnSync|execFile|exec|spawn)\(\s*["'`]git\b/;
/** A subcommand that consumes a commit range. */
const RANGE_SUBCOMMAND = /["'`](?:diff|log|rev-list|shortlog|cherry)["'`]|\bgit\s+(?:diff|log|rev-list|shortlog|cherry)\b/;
/** An ambient ref. `HEAD` is the tell (#986); a bare `origin/main` is deliberately NOT matched. */
const AMBIENT_REF = /\bGITHUB_(?:BASE|HEAD)_REF\b|(?<![\w/])(?:HEAD|FETCH_HEAD|ORIG_HEAD)(?!\w)|["'`]@["'`]|\bmerge-base\b/;
/** The escape hatch for a claim that really is meant to hold on every branch. */
const JUSTIFIED = /^\s*\/\/\s*floating-base: repo-wide invariant — \S/m;

/** Lines that are not comments (`//`, `/*`, ` *`), so prose ABOUT the defect cannot trip the guard. */
function codeOnly(src: string): string {
  return src.split("\n").filter((l) => !/^\s*(?:\/\/|\/\*|\*)/.test(l)).join("\n");
}

/** Null when clean; otherwise the reason. */
function floatingBaseFinding(src: string): string | null {
  const code = codeOnly(src);
  if (!GIT_CALL.test(code) || !RANGE_SUBCOMMAND.test(code)) return null;
  const ref = AMBIENT_REF.exec(code);
  if (!ref || JUSTIFIED.test(src)) return null;
  return `diffs a range from the ambient ref "${ref[0]}" — pin SHAs, or justify with a "// floating-base: repo-wide invariant — " line stating the reason`;
}

/** The pre-#985 RA-502d shape (`git show 6759c6e7e:scripts/verify-ebatt-502-bugfix13-scope-runtime.ts:285-306`). */
const PRE_985_SHAPE = [
  "function git(args: string[]): string {",
  '  return execFileSync("git", args, { encoding: "utf8" }).trim();',
  "}",
  "function checkScopeFence() {",
  "  const baseRef =",
  "    process.env.EBATT_502_BASE_REF ??",
  "    (process.env.GITHUB_BASE_REF",
  "      ? `origin/${process.env.GITHUB_BASE_REF}`",
  '      : "origin/main");',
  '  const baseSha = git(["rev-parse", "--verify", `${baseRef}^{commit}`]);',
  '  const changed = git(["diff", "--name-only", `${baseSha}...HEAD`]);',
  "}",
].join("\n");

/** Today's pinned-endpoint shape (`verify-ebatt-502-bugfix13-scope-runtime.ts:306-330`). */
const PINNED_SHAPE = [
  "function git(args: string[]): string {",
  '  return execFileSync("git", args, { encoding: "utf8" }).trim();',
  "}",
  'const EBATT_502_BASE = "abe6e470f0274fad252cab727174b6d75a25bfdb";',
  'const EBATT_502_HEAD = "16c7d7d5c2631ec16d8fbfbbda7e2c3387b213e9";',
  "function checkScopeFence() {",
  '  const baseSha = git(["rev-parse", "--verify", `${EBATT_502_BASE}^{commit}`]);',
  '  const changed = git(["diff", "--name-only", `${baseSha}...${EBATT_502_HEAD}`]);',
  "}",
].join("\n");

/** The label-only shape of `verify-ebatt-627-distswmodel.ts:116-122`: HEAD, but no range subcommand. */
const LABEL_ONLY_SHAPE =
  'const sha = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();';

describe("#986 — no probe asserts a property of an ambient git range", () => {
  it("(a) flags the pre-#985 RA-502d shape", () => {
    expect(floatingBaseFinding(PRE_985_SHAPE)).toContain("GITHUB_BASE_REF");
  });

  it("(b) accepts the same probe with pinned endpoint SHAs", () => {
    expect(floatingBaseFinding(PINNED_SHAPE)).toBeNull();
  });

  it("(c) accepts a justified repo-wide invariant", () => {
    expect(
      floatingBaseFinding(
        PRE_985_SHAPE +
          "\n// floating-base: repo-wide invariant — no probe may assert a range on behalf of a single spec",
      ),
    ).toBeNull();
  });

  it("(d) accepts the label-only rev-parse shape (no range subcommand)", () => {
    expect(floatingBaseFinding(LABEL_ONLY_SHAPE)).toBeNull();
  });

  it("(e) ignores an ambient ref that appears only in a comment", () => {
    expect(
      floatingBaseFinding(
        PINNED_SHAPE + "\n// the original diffed `${baseSha}...HEAD` from GITHUB_BASE_REF",
      ),
    ).toBeNull();
  });

  it("(f) sweeps every scripts/verify-*.ts clean, and reaches a real git-diffing probe", () => {
    const dir = join(process.cwd(), "scripts");
    const files = readdirSync(dir).filter((f) => /^verify-.*\.ts$/.test(f));
    expect(files.length, "the verify-* sweep looks empty").toBeGreaterThan(200);

    // Non-vacuity: the same detector reaches a probe that really does spawn git and diff a range.
    const real = readFileSync(join(dir, "verify-ebatt-502-bugfix13-scope-runtime.ts"), "utf8");
    expect(GIT_CALL.test(codeOnly(real)), "the 502 probe no longer spawns git").toBe(true);
    expect(RANGE_SUBCOMMAND.test(codeOnly(real)), "the 502 probe no longer diffs a range").toBe(true);

    const findings = files
      .map((f) => ({ file: f, reason: floatingBaseFinding(readFileSync(join(dir, f), "utf8")) }))
      .filter((x): x is { file: string; reason: string } => x.reason !== null);
    expect(findings, findings.map((x) => `${x.file}: ${x.reason}`).join("\n")).toEqual([]);
  });
});

/**
 * Guard: no superlative marketing claim ships from src/ (SITE-07; EBATT-572, programme
 * eboss-site-2026-10 item P11; two pattern alternatives added by EBATT-583, item P08).
 *
 * ONE RETAINED CLAIM. "The world's first AI-powered battery quote engine" is kept by owner
 * decision of 3 October 2026, and that decision is the only reason ALLOWLIST is not empty.
 * The substantiation basis is held OUTSIDE this repository, in
 * open-source-2026/33-world-first-claim-substantiation.md: it is not tracked here and cannot
 * be opened from a checkout. ALLOWLIST must not grow without a further owner decision. Every
 * other match fails, including a new "world's first" anywhere else under src/.
 *
 * The published basis page (OD-W4, docs/prds/EBATT-WORLD-FIRST-EVIDENCE-PRD-2026-11-24.md) adds the
 * fifth entry: the one line of src/app/trust/first-claim/content.ts that quotes the claim, kind
 * "evidence page". The dated basis is now docs/evidence/world-first-claim-2026-11-24.md, published at
 * /trust/first-claim.
 *
 * LINES, NOT FILES. An entry names a file and one whole trimmed source line, and excuses that
 * line in that file only: LegacyHomePage.tsx holds excused lines beside lines that must fail.
 * Each entry must match exactly one line of the real tree, so an entry left behind after its
 * site is retired fails too, and the length test catches a silent addition or removal.
 *
 * TRACKED FILES, NOT THE DISK. The list comes from `git ls-files` (the index), as in
 * src/__tests__/scripts/eslint-generated-output-ignores-guard.test.ts, and the real-tree case
 * first proves the list holds both home pages, so the guard cannot pass by scanning nothing.
 * SELF is the only path not scanned: this file has to spell the pattern and its fixtures.
 *
 * LINE BY LINE. A claim split across a JSX line break is not matched here. The served-HTML
 * probe, scripts/verify-ebatt-567-claims-retired-runtime.ts, reads the joined text and carries
 * the same pattern literal; change both or neither. ("567" there is a file-name slug fixed by
 * the programme plan, not a spec number.)
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

/**
 * The programme brief's pattern plus two alternatives, `no other platform` and `built the
 * category`, added by P08 (EBATT-583) at the operator's instruction when it retired the Legacy
 * "First to Market" card. `first to market` is deliberately not one: the owner retains a "first"
 * claim, so a ban on "first" wording would contradict that decision, and the bare word "First"
 * (the Legacy stats tile) would match ordinary prose across src/. `.{0,8}` spans the apostrophe
 * in every form the source and the served HTML use: ', ’, &apos; and React's &#x27;. No /g flag,
 * so .test() carries no lastIndex from one call to the next.
 */
const SUPERLATIVE_CLAIM =
  /world.{0,8}s first|first web-based|no competitor|only platform|industry[- ]?first|no other platform|built the category/i;

/** This file: the only tracked path under src/ that is not scanned. */
const SELF = "src/__tests__/guards/no-superlative-claims.test.ts";

interface AllowlistEntry {
  file: string;
  /** The whole source line, trimmed, exactly as it stands in `file`. */
  text: string;
  /** A served claim, a test line that pins one, or the evidence page that quotes the claim. */
  kind: "served claim" | "test pin" | "evidence page";
}

/** The retained claim, by owner decision of 3 October 2026. Five lines; see the header. */
const ALLOWLIST: readonly AllowlistEntry[] = [
  // Cosmic <h1>, first line.
  { file: "src/app/CosmicHomePage.tsx", text: "The world&apos;s first AI-powered", kind: "served claim" },
  // homepageJsonLd.description: serialised as JSON-LD on both home pages.
  {
    file: "src/lib/seo/calculator-offer.ts",
    text: '"The world\'s first AI-powered battery quote engine. Size, select, and procure industrial battery systems with IEEE 485 and EN 50272-2 compliance.",',
    kind: "served claim",
  },
  // Legacy <h1>, first line, inside <span className="text-gradient">.
  { file: "src/app/LegacyHomePage.tsx", text: "The world&apos;s first AI-powered", kind: "served claim" },
  // The published basis page: the one sentence that quotes the claim (OD-W4).
  {
    file: "src/app/trust/first-claim/content.ts",
    text: 'export const CLAIM_PARAGRAPH = `The eBatt.ai home page calls the platform "the world\'s first AI-powered battery quote engine". A superlative is only as good as the record behind it on the day someone asks, so this page sets out that record: what the claim covers, what we searched, what came closest, and where the search stops.`;',
    kind: "evidence page",
  },
  // "renders h1 with byte-equivalent headline copy" pins the Cosmic <h1>.
  {
    file: "src/__tests__/landing/cosmic-home-hero.test.tsx",
    text: 'expect(h1.textContent).toContain("The world\'s first AI-powered");',
    kind: "test pin",
  },
];

interface Hit {
  file: string;
  line: number;
  text: string;
}

/** Every line of `content` that matches, with its 1-based line number and trimmed text. */
function scanText(file: string, content: string): Hit[] {
  const hits: Hit[] = [];
  content.split("\n").forEach((text, i) => {
    if (SUPERLATIVE_CLAIM.test(text)) hits.push({ file, line: i + 1, text: text.trim() });
  });
  return hits;
}

/** True only when an entry names this hit's file AND its exact trimmed line. */
const isExcused = (hit: Hit): boolean =>
  ALLOWLIST.some((entry) => entry.file === hit.file && entry.text === hit.text);

/** Files tracked in git under src/, per the index (independent of what is on disk). */
const trackedUnderSrc = (): string[] =>
  execFileSync("git", ["ls-files", "--", "src"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);

const read = (file: string): string => readFileSync(join(ROOT, file), "utf8");

describe("SUPERLATIVE_CLAIM", () => {
  it("matches each banned claim in every spelling the source or served HTML uses", () => {
    const offenders = [
      "The world's first AI-powered",
      "The world&apos;s first AI-powered",
      "The world&#x27;s first AI-powered",
      "The world’s first AI-powered",
      "THE WORLD'S FIRST",
      "The first web-based EN&nbsp;50272-2 / IEC&nbsp;62485-2",
      "no competitor offers this",
      "the only platform that combines",
      "an industry-first method",
      "an industry first",
      // P08 (EBATT-583): the retired Legacy card, in its old spellings.
      "No other platform combines AI-powered battery sizing, 3D room",
      "We built the category.",
    ];
    for (const line of offenders) {
      expect(SUPERLATIVE_CLAIM.test(line), line).toBe(true);
    }
  });

  it("does not match the hydrogen sentence that replaces the retired one", () => {
    const clean = [
      // The new sentence, as the source spells it.
      "Hydrogen venting calculated to EN&nbsp;50272-2 and IEC&nbsp;62485-2.",
      // Its two wrapped source lines, trimmed, as both home pages carry them.
      "Hydrogen venting calculated to EN&nbsp;50272-2 and",
      "IEC&nbsp;62485-2. Stop guessing ventilation",
      // As served: JSX joins the lines with a space, and each &nbsp; arrives as U+00A0.
      "Hydrogen venting calculated to EN\u00a050272-2 and IEC\u00a062485-2. Stop guessing ventilation requirements",
    ];
    for (const line of clean) {
      expect(SUPERLATIVE_CLAIM.test(line), line).toBe(false);
    }
  });

  it("does not match the Legacy card copy that replaces the retired one (P08)", () => {
    const clean = [
      "End-to-End",
      // The new body as served (JSX joins the wrapped lines with a space), then its two source lines, trimmed.
      "IEEE 485 sizing, battery selection, 3D room layout and quoting in one workflow, with a published adjudication trail.",
      "IEEE 485 sizing, battery selection, 3D room layout and",
      "quoting in one workflow, with a published adjudication trail.",
    ];
    for (const line of clean) {
      expect(SUPERLATIVE_CLAIM.test(line), line).toBe(false);
    }
  });
});

describe("scanText", () => {
  it("reports the file and 1-based line of each hit, trimmed", () => {
    expect(scanText("src/app/page.tsx", "ok\n  The first web-based EN&nbsp;50272-2\nok")).toEqual([
      { file: "src/app/page.tsx", line: 2, text: "The first web-based EN&nbsp;50272-2" },
    ]);
  });

  it("returns nothing for clean text", () => {
    const wrapped = "  Hydrogen venting calculated to EN&nbsp;50272-2 and\n  IEC&nbsp;62485-2. Stop guessing ventilation\n";
    expect(scanText("src/app/page.tsx", wrapped)).toEqual([]);
  });
});

describe("ALLOWLIST excuses one line in one file", () => {
  it("still reports an unlisted claim in a file that has an excused line", () => {
    const legacy = "  The world&apos;s first AI-powered\n  The first web-based EN&nbsp;50272-2 / IEC&nbsp;62485-2";
    expect(scanText("src/app/LegacyHomePage.tsx", legacy).filter((hit) => !isExcused(hit))).toEqual([
      { file: "src/app/LegacyHomePage.tsx", line: 2, text: "The first web-based EN&nbsp;50272-2 / IEC&nbsp;62485-2" },
    ]);
  });

  it("does not excuse an allowlisted line in another file", () => {
    const hits = scanText("src/app/page.tsx", "  The world&apos;s first AI-powered");
    expect(hits.filter((hit) => !isExcused(hit))).toHaveLength(1);
  });
});

describe("no superlative claims under src/ (the real tree)", () => {
  it("allowlists exactly five lines: three served claims, one evidence page and one test pin", () => {
    expect(ALLOWLIST).toHaveLength(5);
    expect(ALLOWLIST.filter((entry) => entry.kind === "test pin")).toHaveLength(1);
    expect(ALLOWLIST.filter((entry) => entry.kind === "evidence page")).toHaveLength(1);
  });

  it("allowlists only lines the pattern matches", () => {
    for (const entry of ALLOWLIST) {
      expect(SUPERLATIVE_CLAIM.test(entry.text), `${entry.file}: ${entry.text}`).toBe(true);
    }
  });

  it("finds each allowlisted line exactly once in its own file", () => {
    for (const entry of ALLOWLIST) {
      const count = read(entry.file).split("\n").filter((line) => line.trim() === entry.text).length;
      expect(count, `${entry.file}: ${entry.text}`).toBe(1);
    }
  });

  it("scans the real tracked tree, not an empty list", () => {
    const files = trackedUnderSrc();
    expect(files).toContain("src/app/CosmicHomePage.tsx");
    expect(files).toContain("src/app/LegacyHomePage.tsx");
  });

  it("finds no unexcused claim in any tracked file under src/ except this one", () => {
    const hits = trackedUnderSrc()
      .filter((file) => file !== SELF)
      .flatMap((file) => scanText(file, read(file)))
      .filter((hit) => !isExcused(hit));
    expect(hits).toEqual([]);
  });
});

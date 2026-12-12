#!/usr/bin/env node
/**
 * pdf-wrap-guard.ts
 *
 * Static guard for the two @react-pdf pagination failure modes EBATT-429 was
 * opened for. Both ship green under vitest — a PDF component renders fine in a
 * mock and loses content only in a real paginated render — so a static check on
 * the source is the only cheap oracle this repo has.
 *
 * RULE A — `clamp-over-map`. A `wrap={false}` element that ENCLOSES a `.map(`
 *   pins an unbounded list to one page. @react-pdf does not shrink or continue
 *   it; it draws the overflow off the page edge and the content is silently
 *   gone (see the Sprint 4 measurement quoted in
 *   `src/lib/reports/components.tsx`: a 60-row table clamped this way rendered
 *   19 of 60 rows across 4 pages, 3 of them blank). The correct shape is the
 *   opposite nesting: `wrap={false}` on each MAPPED ITEM, never on the
 *   container.
 *
 * RULE B — `missing-table-wrap`. `ReportTable` (`src/lib/reports/components.tsx`)
 *   must keep `wrap={false}` on BOTH its header row and its data row. The data
 *   row's removal is measured (it reddens
 *   `src/__tests__/reports/report-section-landscape.test.ts`); the header row's
 *   is NOT — no render test exercises it, which is precisely why it needs a
 *   static assertion that it is still there.
 *
 * WHAT THIS GUARD DOES AND DOES NOT ESTABLISH
 *   It is a PRESENCE / SHAPE guard, not a behaviour guard. RULE B proves the
 *   prop is written in the source. It does NOT prove the prop prevents a
 *   rendered defect — a 19-position A/B sweep (Sprint 7) never reproduced a
 *   loss on the header row. Do not cite this guard as evidence of a rendered
 *   outcome.
 *
 * KNOWN LIMITS (all four are real; none is a bug to be filed)
 *   1. Block extraction — and RULE B's enclosing-tag binding — are
 *      INDENTATION-SCOPED. They assume conventional JSX indentation: a child
 *      indented past its parent, siblings at equal indent. That convention is
 *      NOT mechanically enforced here — measured 2026-08-20: this repo has no
 *      Prettier dependency, config, `format` script, CI step or eslint-prettier
 *      integration, and `npx prettier --check` already fails on the committed
 *      version of this file. (An earlier revision of this limit claimed
 *      "enforced repo-wide"; that was wrong.) `npm run lint` is eslint only and
 *      does not check layout. Unusually formatted JSX may therefore be
 *      misjudged, and nothing but review will catch it.
 *   2. It cannot tell a BOUNDED `.map` from an unbounded one. That is what
 *      ACKNOWLEDGED_SITES — and reading the producer before adding to it — are
 *      for.
 *   3. FALSE NEGATIVE: a `.map` living in a named builder called from the JSX
 *      body (`<View wrap={false}><Rows items={buildRows(x)} /></View>`) is
 *      invisible to a JSX-scoped scan. Pinned by case 7 of
 *      `src/__tests__/scripts/pdf-wrap-guard.test.ts` so nobody reads this
 *      guard's green as coverage of that shape.
 *   4. FALSE NEGATIVE (row exemption): the atomic-row exemption below reads the
 *      STYLE PROP'S OWN VALUE, brace-balanced, and looks for a `row` IDENTIFIER
 *      SEGMENT (`\brow` or `[a-z]Row`), not the substring. THREE shapes are
 *      therefore still exempt although their children may be stacked blocks.
 *      All three are measured, not hypothesised:
 *        a. a row-NAMED style over stacked children —
 *           `<View wrap={false} style={s.rowWrapper}>{sections.map(…)}</View>`
 *           (case 10);
 *        b. an inline `flexDirection: 'row'` in the style value;
 *        c. an inline `rowGap:` in the style value.
 *      What it does NOT exempt, each pinned because an earlier revision DID
 *      exempt it and this limit understated the hole at the time:
 *        - styles that merely CONTAIN the letters r-o-w — `flexGrow`,
 *          `narrowBox` and `arrowPanel` all FIRE (case 13);
 *        - a `row` segment in any OTHER prop on the same tag —
 *          `<View wrap={false} style={s.section} minPresenceAhead={rowHeight}>`
 *          FIRES (case 19). The window used to run from `style={` to the tag's
 *          first `>`, which swallowed it.
 *
 * Usage:
 *   npm run guard:pdf-wrap
 *   npx tsx scripts/pdf-wrap-guard.ts
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/** Trees scanned by RULE A, relative to the repo root. */
export const SCAN_DIRS = ["src/components", "src/lib/reports"] as const;

/** The file RULE B asserts against, relative to the repo root. */
export const REPORT_TABLE_FILE = "src/lib/reports/components.tsx" as const;

/** Hard cap on how far the block walker will look for a closing line. */
const MAX_BLOCK_LINES = 400;
/**
 * Hard cap on how far back an opening tag may be from its `wrap={false}`.
 * 24, not 8: `IEEE485PDFReport.tsx`'s accuracy-notice `<View>` carries an
 * 11-line inline style object between the tag name and the prop.
 */
const MAX_TAG_LOOKBACK = 24;
/** Hard cap on how many lines one opening tag may span. */
const MAX_TAG_LINES = 12;

export interface WrapHit {
  /** Repo-relative path. */
  file: string;
  /** 1-indexed line of the offending `wrap={false}` / assertion site. */
  line: number;
  rule: "clamp-over-map" | "missing-table-wrap";
  why: string;
  /** The offending source line, trimmed. */
  text: string;
  /**
   * For `clamp-over-map`, the source of the offending block (opening tag
   * through closing line). ACKNOWLEDGED_SITES markers are matched against THIS,
   * not against the whole file — an unrelated hit in an allowlisted file must
   * not inherit that file's acknowledgement. Empty for `missing-table-wrap`.
   */
  block: string;
}

export interface AcknowledgedSite {
  /** Repo-relative path. */
  file: string;
  /**
   * A stable literal that occurs INSIDE the offending block. Matching is by
   * file + marker, NEVER by line number — line anchors have already drifted
   * twice in this spec.
   */
  marker: string;
  why: string;
}

/**
 * Pre-existing RULE A sites accepted as non-blocking, each justified by reading
 * the producer of the mapped array.
 *
 * THIS LIST MAY ONLY EVER SHRINK. Do not add an entry to silence a fresh
 * violation — a fresh violation is a live clamp on a rendered document, and the
 * fix is to move `wrap={false}` onto the mapped item.
 *
 * OPEN CAVEAT (EBATT-429 R-7), applies to ALL THREE entries: each bound below
 * is a count of ARRAY ENTRIES, which is not the unit that decides page fit. All
 * three sites render PROSE, and a bullet at >=120 chars occupies several
 * rendered lines; 25 prose bullets were measured needing two pages. "<=9
 * entries" therefore does NOT prove "fits one page", and a text-presence oracle
 * cannot detect a prose clamp at any magnitude. Closing R-7 needs a per-surface
 * page-count differential, which no sprint of this spec has run.
 */
export const ACKNOWLEDGED_SITES: readonly AcknowledgedSite[] = [
  {
    file: "src/components/tools/IEEE485PDFReport.tsx",
    marker: "ieee485Result.complianceNotes.map(",
    why: "`complianceNotes` is 3-5 entries — `src/lib/calculations/server/engine-ieee485.ts` pushes 3 unconditionally plus 2 conditionally, with no map over user data. Bound is in ENTRIES, not rendered LINES (R-7).",
  },
  {
    file: "src/components/tools/HydrogenVentingPDFReport.tsx",
    marker: "results.recommendations.map(",
    why: "`results.recommendations` is 0-8 entries — `src/lib/calculations/server/engine-h2-venting.ts` has 8 conditional pushes and no unbounded source. Bound is in ENTRIES, not rendered LINES (R-7).",
  },
  {
    file: "src/components/sds/SafetyDataSheetPDF.tsx",
    marker: "section.content.map(",
    why: "`section.content` is <=9 entries from a 4-way chemistry switch over literals. INHERITED BOUND — traced by Sprint 8's planner, NOT re-traced in Sprint 9 (R-8). Bound is in ENTRIES, not rendered LINES (R-7).",
  },
];

const CLAMP_WHY =
  "A `wrap={false}` element that encloses a `.map(` clamps an unbounded list to one page; @react-pdf draws the overflow off the page edge and the content is silently lost. Put `wrap={false}` on the MAPPED ITEM instead (see `ReportTable` in src/lib/reports/components.tsx), or bound the list and add it to ACKNOWLEDGED_SITES only after reading its producer.";

/**
 * Per-line "this line is comment prose" mask, so the heavy `wrap={false}` /
 * `.map(` prose in these files does not false-positive.
 *
 * A single-line `isCommentLine` is NOT enough here: this repo's JSX block
 * comments are written `{/* Method. ...` with CONTINUATION lines that start
 * with an ordinary word, and one of them literally contains the phrase
 * "`wrap={false}` section to a single page" (IEEE485ComplianceCert.tsx). That
 * line was flagged by the first run of this guard. The mask is therefore
 * stateful across the file.
 *
 * Limit: `/*` inside a string literal would open a phantom comment block. No
 * such line exists in the scanned trees; a future one would show up as a
 * missing detection, not a false alarm.
 */
export function commentMask(lines: string[]): boolean[] {
  const mask: boolean[] = new Array(lines.length).fill(false);
  let inBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (inBlock) {
      mask[i] = true;
      if (line.includes("*/")) inBlock = false;
      continue;
    }
    if (line.trim().startsWith("//")) {
      mask[i] = true;
      continue;
    }
    const open = line.indexOf("/*");
    if (open !== -1 && line.indexOf("*/", open + 2) === -1) {
      inBlock = true;
      // Comment-ONLY line when nothing but `{` or whitespace precedes the `/*`.
      mask[i] = line.slice(0, open).trim().replace(/^\{$/, "").length === 0;
    }
  }
  return mask;
}

function walk(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      results.push(...walk(full));
    } else if (/\.tsx$/.test(entry.name) && !/\.(test|spec)\.tsx$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** True for a line that opens a JSX element (`<View`, `<Text`, …). */
function isOpeningTagLine(line: string): boolean {
  return /^\s*<[A-Z][A-Za-z0-9]*/.test(line);
}

/** One opening tag, delimited at its own closing `>`. */
interface TagSpan {
  /** Source from `<Element` through the closing `>`, children EXCLUDED. */
  text: string;
  /** Line holding the closing `>`. */
  endIdx: number;
  /** Column just past that `>` — where the tag's BODY begins on `endIdx`. */
  endCol: number;
  /** True when the tag closed as `/>`. */
  selfClosing: boolean;
}

/**
 * Collect one opening tag's own source, from its `<Element` up to and including
 * the `>` that closes THAT TAG. Shared by RULE A (which asks what props the
 * enclosing tag carries) and RULE B (which asks whether a SPECIFIC tag carries
 * `wrap={false}`).
 *
 * Termination is CHARACTER-level, not "a line that ends with `>`". The line-end
 * form was measured to fold up to `MAX_TAG_LINES` lines of a tag's CHILDREN into
 * `text` whenever a child or a `.map(` shared the opening tag's line, and every
 * consumer then read a child's props as the tag's own:
 *   - RULE B's HEADER assertion was satisfied by a `<Text wrap={false}>`
 *     produced by `columns.map(` with the header <View>'s own prop deleted
 *     (case 23), and its DATA assertion likewise (case 24) — the header half is
 *     that prop's only coverage in this repo;
 *   - RULE A read a mapped child's `key=` or row-named style as an exemption
 *     (case 21) and, worse, advanced `endIdx` past the child so a `.map(` on the
 *     tag's own line was never searched at all (case 22).
 *
 * `{}` depth is tracked so a `>` inside `style={{ a: b > c }}` or an `=>` arrow
 * in a prop value does not close the tag early, and quoted spans are skipped so
 * `title=">"` does not either.
 *
 * Unterminated within `MAX_TAG_LINES` (or an in-tag `//` comment carrying a
 * depth-0 `>`, which is not modelled): falls back to the collected text with
 * `selfClosing: false`. That over-reads exactly as the old form did, so it can
 * only produce the same false green on a pathological >12-line tag — never a
 * new one.
 */
function collectTagText(lines: string[], openIdx: number): TagSpan {
  let text = "";
  let depth = 0;
  let quote: string | null = null;
  const lastIdx = Math.min(lines.length - 1, openIdx + MAX_TAG_LINES - 1);

  for (let t = openIdx; t <= lastIdx; t++) {
    const line = lines[t];
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      text += ch;
      if (quote !== null) {
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") quote = ch;
      else if (ch === "{") depth++;
      else if (ch === "}") depth = Math.max(0, depth - 1);
      else if (ch === ">" && depth === 0)
        return { text, endIdx: t, endCol: c + 1, selfClosing: line[c - 1] === "/" };
    }
    text += "\n";
    // A prop value may span lines, but a quoted attribute may not.
    quote = null;
  }

  return {
    text,
    endIdx: lastIdx,
    endCol: lines[lastIdx].length,
    selfClosing: false,
  };
}

/**
 * The slice of a tag's OWN line that belongs to that tag's BODY: everything
 * after its `>` up to its OWN closing `</…>`, exclusive.
 *
 * Both looser bounds are wrong, in OPPOSITE directions, and both were measured:
 *
 *   - No bound (`line.slice(endCol)`, the previous revision) runs to end of
 *     line and attributes a SIBLING to the body. `<View wrap={false}
 *     style={s.panel}>{title}</View>{items.map((i) => (` was reported as
 *     clamp-over-map with nothing clamped — a false ALARM.
 *   - Stopping at the FIRST `</` drops the body at a CHILD's close. `<View
 *     wrap={false} style={s.panel}><Text>Title</Text>{items.map((i) => (`
 *     truncates at `</Text>`, so the map that IS clamped goes unseen — a false
 *     GREEN, measured 1 -> 0, which is the failure mode this guard exists to
 *     remove.
 *
 * So walk the remainder tracking child-element depth and stop at the `</` that
 * sits at depth 0 — this tag's own close. A child's `/>` leaves depth alone;
 * its `>` opens a level that its own `</…>` closes. Quoted spans are skipped so
 * a `</` inside a prop string does not terminate early.
 *
 * A body that does NOT close on this line returns the whole remainder, which is
 * correct: every character of it is body, and the caller scans the following
 * lines separately.
 */
export function sameLineBody(line: string, fromCol: number): string {
  let depth = 0;
  let quote: string | null = null;

  for (let c = fromCol; c < line.length; c++) {
    const ch = line[c];
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch !== "<") continue;

    if (line[c + 1] === "/") {
      // A closing tag. At depth 0 it is OURS, and the body ends here.
      if (depth === 0) return line.slice(fromCol, c);
      depth--;
      continue;
    }
    if (!/[A-Za-z]/.test(line[c + 1] ?? "")) continue;

    // A child's opening tag. Advance to its `>` so `/>` reads as self-closing
    // and a `</` inside its props cannot be mistaken for a close.
    let k = c + 1;
    while (k < line.length && line[k] !== ">") k++;
    if (k < line.length && line[k - 1] !== "/") depth++;
    c = k;
  }

  return line.slice(fromCol);
}

/**
 * The source text of a tag's `style={…}` prop VALUE, brace-balanced, or
 * `undefined` when the tag has no `style` prop / the value does not close
 * within the collected tag text.
 *
 * Balanced rather than "up to the first `}`": `style={[{ flex: 1 }, s.tableRow]}`
 * would be truncated before its row identifier by a naive scan, turning a
 * correct exemption into a false alarm.
 */
export function styleValueOf(tagText: string): string | undefined {
  const at = tagText.indexOf("style={");
  if (at === -1) return undefined;
  const start = at + "style={".length;
  let depth = 1;
  for (let i = start; i < tagText.length; i++) {
    if (tagText[i] === "{") depth++;
    else if (tagText[i] === "}" && --depth === 0) return tagText.slice(start, i);
  }
  return undefined;
}

/**
 * Scan one file for RULE A. Exported so the test can drive it directly without
 * building a fixture tree for the single-file cases.
 */
export function scanClampOverMap(relPath: string, content: string): WrapHit[] {
  const hits: WrapHit[] = [];
  const lines = content.split("\n");
  const isComment = commentMask(lines);

  for (let i = 0; i < lines.length; i++) {
    if (isComment[i]) continue;
    if (!/\bwrap=\{false\}/.test(lines[i])) continue;

    // 1. Locate the opening tag (the `wrap={false}` may sit on its own line
    //    inside a multi-line tag).
    let openIdx = i;
    for (let b = i; b >= 0 && i - b <= MAX_TAG_LOOKBACK; b--) {
      if (isOpeningTagLine(lines[b])) {
        openIdx = b;
        break;
      }
    }
    const indent = indentOf(lines[openIdx]);

    // 2. Collect the tag's OWN source, up to the `>` that closes it. Children
    //    are excluded, so 2a and 2b below read this tag's props and nothing
    //    else — see collectTagText's note and cases 21/22.
    const {
      text: tagText,
      endIdx: tagEndIdx,
      endCol: tagEndCol,
      selfClosing,
    } = collectTagText(lines, openIdx);

    // Self-closing tag has no body to clamp.
    if (selfClosing) continue;

    // 2a. PER-ITEM exemption. React requires `key` on elements produced by a
    //     `.map`, so `key=` on the SAME opening tag is a reliable marker that
    //     this element IS the mapped item rather than the container of one.
    //     Every correct site in the tree carries it; no enclosing site does.
    if (/\bkey=/.test(tagText)) continue;

    // 2b. ATOMIC-ROW exemption. A table row is one ~24-28pt band whose children
    //     are horizontally-laid cells, not vertically stacked blocks, so a
    //     `.map` inside it produces CELLS and cannot clamp a page's worth of
    //     content. Making rows atomic is the load-bearing invariant RULE B
    //     asserts — without this exemption RULE A would demand the removal of
    //     the very prop RULE B requires (`ReportTable`'s header row maps over
    //     `columns`).
    //
    //     Keyed on a `row` SEGMENT inside the STYLE PROP'S OWN VALUE: `\brow`
    //     admits `rowWrapper`, `[a-z]Row` admits `tableHeaderRow`/`tableRowAlt`,
    //     and the trailing `(?![a-z])` stops `rows`/`rowless`.
    //
    //     Two earlier revisions were both wider than this comment claimed.
    //     `/[Rr]ow/` matched the letters r-o-w anywhere and exempted `flexGrow`,
    //     `narrowBox`, `arrowPanel` (case 13). Narrowing to a segment left the
    //     WINDOW wrong: `style=\{[^>]*…` ran from `style={` to the tag's first
    //     `>`, so a row segment in ANY LATER PROP exempted the tag —
    //     `<View wrap={false} style={styles.section} minPresenceAhead={rowHeight}>`
    //     over a stacked `.map` was measured EXEMPT while the same tag with
    //     `minPresenceAhead={80}` fired. Case 19 pins that it now FIRES.
    const styleValue = styleValueOf(tagText);
    if (styleValue !== undefined && /(?:\brow|[a-z]Row)(?![a-z])/.test(styleValue))
      continue;

    // 3. Delimit the block by indentation.
    let closeIdx = -1;
    let capHit = false;
    for (let c = tagEndIdx + 1; c < lines.length; c++) {
      if (c - tagEndIdx > MAX_BLOCK_LINES) {
        capHit = true;
        break;
      }
      const raw = lines[c];
      if (raw.trim().length === 0) continue;
      if (indentOf(raw) > indent) continue;
      const t = raw.trim();
      if (t.startsWith("</") || t.startsWith(")") || t.startsWith("}")) {
        closeIdx = c;
      }
      break;
    }

    if (capHit || closeIdx === -1) {
      // Fail loud rather than silently skipping: a block this guard cannot
      // delimit is a block it cannot clear.
      hits.push({
        file: relPath,
        line: openIdx + 1,
        rule: "clamp-over-map",
        why:
          "Could not delimit the `wrap={false}` block within " +
          `${MAX_BLOCK_LINES} lines. ` +
          CLAMP_WHY,
        text: lines[openIdx].trim(),
        block: lines.slice(openIdx, Math.min(lines.length, tagEndIdx + 2)).join("\n"),
      });
      continue;
    }

    // 4. Does the body map? The body starts at the character AFTER the tag's
    //    own `>`, which may sit mid-line — `<View wrap={false} …>{items.map(`
    //    puts the whole map on the opening tag's line. Searching only from
    //    tagEndIdx + 1 missed that shape entirely (case 22), and searching to
    //    END of line claimed a sibling that follows a same-line close (case 25).
    let mapsOverBody =
      !isComment[tagEndIdx] &&
      /\.map\(/.test(sameLineBody(lines[tagEndIdx], tagEndCol));
    for (let m = tagEndIdx + 1; !mapsOverBody && m < closeIdx; m++) {
      if (isComment[m]) continue;
      if (/\.map\(/.test(lines[m])) mapsOverBody = true;
    }

    if (mapsOverBody) {
      hits.push({
        file: relPath,
        line: openIdx + 1,
        rule: "clamp-over-map",
        why: CLAMP_WHY,
        text: lines[openIdx].trim(),
        block: lines.slice(openIdx, closeIdx + 1).join("\n"),
      });
    }
  }

  return hits;
}

/**
 * RULE B. `ReportTable` must carry `wrap={false}` on its header row (before
 * `rows.map(`) and on its data row (inside it).
 *
 * A missing file or a missing `export const ReportTable:` marker is itself a
 * hit. A guard that silently passes when its target moved is the exact
 * false-green this spec exists to remove.
 */
export function scanReportTableWrap(rootDir: string): WrapHit[] {
  const abs = path.resolve(rootDir, REPORT_TABLE_FILE);
  let content: string;
  try {
    content = fs.readFileSync(abs, "utf8");
  } catch {
    return [
      {
        file: REPORT_TABLE_FILE,
        line: 1,
        rule: "missing-table-wrap",
        why: `${REPORT_TABLE_FILE} is unreadable or absent, so the ReportTable atomicity invariant cannot be checked. If the component moved, update REPORT_TABLE_FILE in scripts/pdf-wrap-guard.ts in the same commit.`,
        text: "(file not found)",
        block: "",
      },
    ];
  }

  const lines = content.split("\n");
  const isComment = commentMask(lines);
  const declIdx = lines.findIndex(
    (l, i) => !isComment[i] && /export const ReportTable:/.test(l),
  );
  if (declIdx === -1) {
    return [
      {
        file: REPORT_TABLE_FILE,
        line: 1,
        rule: "missing-table-wrap",
        why: "`export const ReportTable:` not found. The component was renamed or moved; update REPORT_TABLE_FILE / this marker in the same commit rather than letting the guard pass over nothing.",
        text: "(marker not found)",
        block: "",
      },
    ];
  }

  const mapOffset = lines
    .slice(declIdx)
    .findIndex((l, i) => !isComment[declIdx + i] && /rows\.map\(/.test(l));
  if (mapOffset === -1) {
    return [
      {
        file: REPORT_TABLE_FILE,
        line: declIdx + 1,
        rule: "missing-table-wrap",
        why: "`rows.map(` not found inside ReportTable, so the header row and the data row cannot be told apart. Update this guard in the same commit as the refactor.",
        text: lines[declIdx].trim(),
        block: "",
      },
    ];
  }
  const mapIdx = declIdx + mapOffset;

  // End of the `ReportTable` declaration: the first non-blank line back at or
  // left of its own indentation. Everything below belongs to another component
  // and can never satisfy an assertion about THIS one.
  const declIndent = indentOf(lines[declIdx]);
  let declEndIdx = lines.length - 1;
  for (
    let i = declIdx + 1;
    i < lines.length && i - declIdx <= MAX_BLOCK_LINES;
    i++
  ) {
    if (lines[i].trim().length === 0) continue;
    if (indentOf(lines[i]) > declIndent) continue;
    declEndIdx = i;
    break;
  }

  const hits: WrapHit[] = [];

  /**
   * Assert `wrap={false}` on ONE specific tag.
   *
   * Binding matters: an earlier revision collected every `wrap={false}` from
   * `declIdx` to END OF FILE and merely asked whether one sat before / after
   * `rows.map(`. Both halves were then satisfiable WITHOUT the row's own prop —
   * by the enclosing table `<View>` (header) or by any later component in this
   * shared file (data row) — so the load-bearing prop could be deleted with the
   * guard still exiting 0. Cases 14 and 15 pin both reproductions.
   */
  const assertTagWraps = (openIdx: number, half: "HEADER" | "DATA", why: string): void => {
    if (openIdx === -1 || !/\bwrap=\{false\}/.test(collectTagText(lines, openIdx).text)) {
      hits.push({
        file: REPORT_TABLE_FILE,
        line: (openIdx === -1 ? mapIdx : openIdx) + 1,
        rule: "missing-table-wrap",
        why:
          openIdx === -1
            ? `ReportTable's ${half} row opening tag could not be located, so its \`wrap={false}\` cannot be checked. Update this guard in the same commit as the refactor rather than letting it pass over nothing.`
            : why,
        text: lines[openIdx === -1 ? mapIdx : openIdx].trim(),
        block: "",
      });
    }
  };

  // HEADER row: the tag ENCLOSING `columns.map(` above `rows.map(`.
  //
  // The walk must skip SIBLINGS, not stop at the nearest preceding opening tag.
  // Under Prettier a JSX sibling sits at the SAME indent as the `{columns.map(`
  // expression, while the tag that encloses it opens strictly to the LEFT. An
  // earlier revision took the nearest tag, which was measured wrong in both
  // directions: a leading fixed cell (`<Text style={…tableHeaderCell}>#</Text>`)
  // above the map made the guard report a FALSE ALARM on a correct header row,
  // and moving `wrap={false}` onto that cell with the header row's own prop
  // DELETED returned a FALSE GREEN. Cases 17 and 18 pin both directions.
  const headerMapIdx = lines.findIndex(
    (l, i) => i > declIdx && i < mapIdx && !isComment[i] && /columns\.map\(/.test(l),
  );
  const headerMapIndent = headerMapIdx === -1 ? -1 : indentOf(lines[headerMapIdx]);
  let headerTagIdx = -1;
  for (
    let b = headerMapIdx;
    b > declIdx && headerMapIdx - b <= MAX_TAG_LOOKBACK;
    b--
  ) {
    if (isComment[b] || !isOpeningTagLine(lines[b])) continue;
    // `b === headerMapIdx` is the one line that may enclose the map at equal
    // indent (`<View wrap={false} …>{columns.map(`); every earlier line must be
    // strictly outdented to be an enclosing tag rather than a sibling.
    //
    // Selecting that line is necessary but was not sufficient: until
    // collectTagText was made character-terminated the mapped CHILD's source
    // was folded into the tag text and satisfied this assertion with the header
    // <View>'s own prop deleted. Case 23 pins the same-line shape named above,
    // so this comment now describes a shape the guard actually handles.
    if (b < headerMapIdx && indentOf(lines[b]) >= headerMapIndent) continue;
    headerTagIdx = b;
    break;
  }
  assertTagWraps(
    headerMapIdx === -1 ? -1 : headerTagIdx,
    "HEADER",
    "ReportTable's HEADER row lost `wrap={false}`. A header can never legitimately be split across a page break, and no render test exercises this row — this assertion is its only coverage.",
  );

  // DATA row: the first tag opened inside `rows.map(`.
  let dataTagIdx = -1;
  for (let f = mapIdx + 1; f <= declEndIdx; f++) {
    if (!isComment[f] && isOpeningTagLine(lines[f])) {
      dataTagIdx = f;
      break;
    }
  }
  assertTagWraps(
    dataTagIdx,
    "DATA",
    "ReportTable's DATA row lost `wrap={false}`. Measured: without it a 60-row landscape table rendered 19 of 60 rows across 4 pages, 3 of them blank. See also src/__tests__/reports/report-section-landscape.test.ts.",
  );

  return hits;
}

/**
 * Run both rules over a tree. Reads source only — never writes.
 */
export function scanPdfWrap(rootDir: string = process.cwd()): WrapHit[] {
  const hits: WrapHit[] = [];
  for (const dir of SCAN_DIRS) {
    for (const file of walk(path.resolve(rootDir, dir))) {
      const rel = path.relative(rootDir, file).split(path.sep).join("/");
      let content: string;
      try {
        content = fs.readFileSync(file, "utf8");
      } catch {
        // Fail loud, exactly as scanReportTableWrap does for its own target: a
        // file this guard could not read is a file it did not clear, and a
        // guard that prints PASS over one is the false-green this spec exists
        // to remove. `block` stays empty so no ACKNOWLEDGED_SITES marker can
        // ever match it.
        hits.push({
          file: rel,
          line: 1,
          rule: "clamp-over-map",
          why: `${rel} is under a scanned tree but could not be read, so it was NOT checked for RULE A. Fix the permissions or remove the file; do not let the guard pass over unread source.`,
          text: "(unreadable)",
          block: "",
        });
        continue;
      }
      hits.push(...scanClampOverMap(rel, content));
    }
  }
  hits.push(...scanReportTableWrap(rootDir));
  return hits;
}

/**
 * A hit is acknowledged when its file matches an entry AND that entry's marker
 * literal occurs INSIDE the hit's own block. Matching is by file + marker,
 * never by line number, and never file-wide: the first run of this guard
 * wrongly cleared an unrelated `IEEE485PDFReport.tsx` hit because the
 * compliance-notes marker existed elsewhere in that same file.
 */
export function acknowledgementFor(hit: WrapHit): AcknowledgedSite | undefined {
  if (hit.rule !== "clamp-over-map") return undefined;
  return ACKNOWLEDGED_SITES.find(
    (site) => site.file === hit.file && hit.block.includes(site.marker),
  );
}

function main(): void {
  const hits = scanPdfWrap(process.cwd());
  const acknowledged = hits.filter((h) => acknowledgementFor(h));
  const blocking = hits.filter((h) => !acknowledgementFor(h));

  if (acknowledged.length > 0) {
    console.warn(
      `KNOWN: ${acknowledged.length} acknowledged clamp-over-map site(s) ` +
        "(bounded by entry count, non-blocking — see ACKNOWLEDGED_SITES; the " +
        "bounds are ENTRY counts, not rendered-line measurements, R-7):",
    );
    for (const hit of acknowledged) {
      console.warn(`  ${hit.file}:${hit.line}  ${hit.text}`);
    }
  }

  if (blocking.length === 0) {
    console.log(
      "PASS: no unacknowledged `wrap={false}` over `.map(` in PDF components, " +
        "and ReportTable keeps `wrap={false}` on both its header and data rows.",
    );
    process.exit(0);
  }

  console.error(`FAIL: ${blocking.length} PDF pagination violation(s).`);
  for (const hit of blocking) {
    console.error(`  ${hit.file}:${hit.line} [${hit.rule}]  ${hit.text}`);
    console.error(`    → ${hit.why}`);
  }
  console.error(
    "\nThese clamp or drop content in a real paginated render while every " +
      "vitest mock stays green. Fix before merging.",
  );
  process.exit(1);
}

// Only run main() on direct invocation so tests can import the scanners without
// triggering process.exit.
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main();
}

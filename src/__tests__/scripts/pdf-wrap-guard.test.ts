import { describe, it, expect, afterEach } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { WrapHit } from "../../../scripts/pdf-wrap-guard";
import {
  ACKNOWLEDGED_SITES,
  acknowledgementFor,
  commentMask,
  scanClampOverMap,
  scanPdfWrap,
  scanReportTableWrap,
  REPORT_TABLE_FILE,
} from "../../../scripts/pdf-wrap-guard";

// A guard that has never been seen RED is not known to work. Every case here
// drives the same functions main() uses, against temp fixture trees or the real
// source — never by spawning a process.

const REPO_ROOT = process.cwd();
const tmpDirs: string[] = [];

/**
 * A faithful miniature of the real `ReportTable`: header row `wrap={false}`
 * over `columns.map`, data row `wrap={false}` inside `rows.map`. Seeded into
 * every fixture root so RULE B is green unless a case deliberately breaks it.
 */
const VALID_REPORT_TABLE = `export const ReportTable: React.FC<P> = ({ columns, rows }) => (
  <View style={reportStyles.table}>
    <View wrap={false} style={reportStyles.tableHeaderRow}>
      {columns.map((col) => (
        <Text key={col.key}>{col.header}</Text>
      ))}
    </View>
    {rows.map((row, rowIdx) => (
      <View key={rowIdx} wrap={false} style={reportStyles.tableRow}>
        <Text>{row.x}</Text>
      </View>
    ))}
  </View>
);
`;

function makeFixtureRoot(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-wrap-guard-"));
  tmpDirs.push(root);
  const seeded: Record<string, string> = {
    [REPORT_TABLE_FILE]: VALID_REPORT_TABLE,
    ...files,
  };
  for (const [rel, content] of Object.entries(seeded)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const clampHits = (hits: WrapHit[]): WrapHit[] =>
  hits.filter((h) => h.rule === "clamp-over-map");
const tableHits = (hits: WrapHit[]): WrapHit[] =>
  hits.filter((h) => h.rule === "missing-table-wrap");

describe("pdf-wrap-guard — RULE A (clamp-over-map)", () => {
  it("case 1: on the REAL tree, finds exactly the 3 acknowledged sites and nothing else", () => {
    // Non-vacuity, part 1: the scanner really does detect on real source. This
    // is the same file, unmodified, that ships to production.
    const realIeee = fs.readFileSync(
      path.join(REPO_ROOT, "src/components/tools/IEEE485PDFReport.tsx"),
      "utf8",
    );
    const ieeeHits = scanClampOverMap(
      "src/components/tools/IEEE485PDFReport.tsx",
      realIeee,
    );
    expect(ieeeHits).toHaveLength(1);
    expect(ieeeHits[0].block).toContain("ieee485Result.complianceNotes.map(");

    // Non-vacuity, part 2: assert the COUNT before iterating, then membership.
    const hits = clampHits(scanPdfWrap(REPO_ROOT));
    expect(hits).toHaveLength(3);

    const byFile = hits.map((h) => h.file).sort();
    expect(byFile).toEqual([
      "src/components/sds/SafetyDataSheetPDF.tsx",
      "src/components/tools/HydrogenVentingPDFReport.tsx",
      "src/components/tools/IEEE485PDFReport.tsx",
    ]);

    // Every hit must be cleared by file + MARKER, never by line number.
    for (const hit of hits) {
      const ack = acknowledgementFor(hit);
      expect(ack, `${hit.file}:${hit.line} is not acknowledged`).toBeDefined();
      expect(hit.block).toContain(ack!.marker);
    }
    expect(ACKNOWLEDGED_SITES).toHaveLength(3);
  });

  it("case 2: fires when a wrap={false} element ENCLOSES a .map(", () => {
    const root = makeFixtureRoot({
      "src/components/x/Bad.tsx": `export const Bad = () => (
  <View wrap={false} style={styles.section}>
    <Text>Header</Text>
    {items.map((i) => (
      <Text key={i}>{i}</Text>
    ))}
  </View>
);
`,
    });

    const hits = clampHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].file).toBe("src/components/x/Bad.tsx");
    expect(hits[0].line).toBe(2);
  });

  it("case 3: does NOT fire on a per-item wrap (key= on the same tag)", () => {
    // Protects the CORRECT pattern — `key=` and `wrap={false}` on the SAME
    // mapped opening tag — from a guard that would demand its removal. Anchored
    // by content, not by line: `ReportTable`'s data row, ChatTranscriptPDF's
    // message loop and both of IEEE485PDFReport's table row loops. (The earlier
    // form cited components.tsx:312, which had already drifted to 317.)
    const root = makeFixtureRoot({
      "src/components/x/Good.tsx": `export const Good = () => (
  <View>
    {rows.map((r) => (
      <View key={r.id} wrap={false} style={styles.card}>
        <Text>{r.label}</Text>
      </View>
    ))}
  </View>
);
`,
    });

    expect(scanPdfWrap(root)).toEqual([]);
  });

  it("case 7: KNOWN GAP — a .map inside a named builder is invisible (0 hits, NOT coverage)", () => {
    // This fixture IS a clamp over an unbounded list. The guard does not see it,
    // because the .map lives outside the JSX body. Recorded here so nobody reads
    // this guard's green as coverage of the builder-hidden shape (limit 3).
    const root = makeFixtureRoot({
      "src/components/x/Hidden.tsx": `const buildRows = (xs) => xs.map((x) => <Text key={x}>{x}</Text>);

export const Hidden = () => (
  <View wrap={false} style={styles.section}>
    {buildRows(items)}
  </View>
);
`,
    });

    expect(clampHits(scanPdfWrap(root))).toHaveLength(0);
  });

  it("case 9: atomic-row exemption — a row style is exempt (this is the prop RULE B requires)", () => {
    // Without this exemption RULE A would flag `ReportTable`'s header row — the
    // `<View wrap={false} style={reportStyles.tableHeaderRow}>` that maps over
    // `columns` — and demand the removal of the exact prop RULE B asserts must
    // be present. Verified against the real tree: this exemption suppresses that
    // one site and no other. Anchored by content, not by line: the earlier form
    // cited components.tsx:271, which had already drifted to 276.
    const root = makeFixtureRoot({
      "src/components/x/Row.tsx": `export const Row = () => (
  <View wrap={false} style={styles.tableHeaderRow}>
    {columns.map((c) => (
      <Text key={c.key}>{c.header}</Text>
    ))}
  </View>
);
`,
    });

    expect(clampHits(scanPdfWrap(root))).toHaveLength(0);
  });

  it("case 10: KNOWN GAP — the row exemption keys on style NAMING, so it over-exempts", () => {
    // A stacked-block clamp whose style merely contains "row" is wrongly
    // exempt. Real limit (limit 4), pinned so it is not mistaken for coverage.
    const root = makeFixtureRoot({
      "src/components/x/RowWrapper.tsx": `export const RowWrapper = () => (
  <View wrap={false} style={styles.rowWrapper}>
    {sections.map((s) => (
      <Text key={s.id}>{s.body}</Text>
    ))}
  </View>
);
`,
    });

    expect(clampHits(scanPdfWrap(root))).toHaveLength(0);
  });

  it("case 13: the exemption must NOT swallow a stacked container whose style merely CONTAINS the letters r-o-w", () => {
    // Sprint 9 review, blocking 1. The first revision of the exemption regex was
    // /style=\{[^>]*[Rr]ow/, which matches `r-o-w` ANYWHERE between `style={`
    // and the tag's first `>` — so `flexGrow`, `narrowBox` and `arrowPanel` were
    // all silently exempt. These are not invented identifiers: `flexGrow` (x4),
    // `colGrow` (x2), `tableCellNarrow` (x3) and `arrowSize` (x9) already exist
    // under src/components. Each fixture below is a genuine stacked-block clamp.
    const body = (style: string): string => `export const C = () => (
  <View wrap={false} style={${style}}>
    {sections.map((s) => (
      <Text key={s.id}>{s.body}</Text>
    ))}
  </View>
);
`;
    const root = makeFixtureRoot({
      "src/components/x/Grow.tsx": body("{ flexGrow: 1 }"),
      "src/components/x/Arrow.tsx": body("styles.arrowPanel"),
      "src/components/x/Narrow.tsx": body("styles.narrowBox"),
      "src/components/x/MultiLine.tsx": `export const MultiLine = () => (
  <View
    wrap={false}
    style={{
      flexDirection: "column",
      flexGrow: 1,
    }}
  >
    {sections.map((s) => (
      <Text key={s.id}>{s.body}</Text>
    ))}
  </View>
);
`,
    });

    expect(
      clampHits(scanPdfWrap(root))
        .map((h) => h.file)
        .sort(),
    ).toEqual([
      "src/components/x/Arrow.tsx",
      "src/components/x/Grow.tsx",
      "src/components/x/MultiLine.tsx",
      "src/components/x/Narrow.tsx",
    ]);
  });

  it("case 19: the exemption reads the STYLE PROP'S OWN VALUE, not the whole tag prefix", () => {
    // Sprint 9 review round 2, finding 2. The window used to run from `style={`
    // to the tag's first `>`, so a `row` segment in ANY LATER PROP exempted the
    // element. Measured on `minPresenceAhead={rowHeight}` — the exact @react-pdf
    // prop SPEC section 2 evaluated, over the guard's own canonical positive
    // control `styles.section`: EXEMPT, while `minPresenceAhead={80}` fired.
    const body = (tag: string): string => `export const C = () => (
  ${tag}
    {sections.map((s) => (
      <Text key={s.id}>{s.body}</Text>
    ))}
  </View>
);
`;
    const root = makeFixtureRoot({
      // FIRES: the row segment is in a later prop, not in the style value.
      "src/components/x/LaterProp.tsx": body(
        "<View wrap={false} style={styles.section} minPresenceAhead={rowHeight}>",
      ),
      // FIRES: control — identical tag, numeric literal.
      "src/components/x/Numeric.tsx": body(
        "<View wrap={false} style={styles.section} minPresenceAhead={80}>",
      ),
      // EXEMPT: a genuine row style, with the identifier AFTER a nested object.
      // Pins that the value scan is brace-BALANCED — the cheaper "up to the
      // first `}`" fix would truncate before `tableRow` and false-alarm here.
      "src/components/x/RowLast.tsx": body(
        "<View wrap={false} style={[{ flex: 1 }, styles.tableRow]}>",
      ),
    });

    expect(
      clampHits(scanPdfWrap(root))
        .map((h) => h.file)
        .sort(),
    ).toEqual(["src/components/x/LaterProp.tsx", "src/components/x/Numeric.tsx"]);
  });

  it("case 20: fails loud on a file it is under a scanned tree but cannot READ", () => {
    // The unread-file catch in scanPdfWrap. A broken symlink is used rather than
    // chmod 000, which does not deny a root CI user. `block` must stay empty so
    // no ACKNOWLEDGED_SITES marker can ever clear the hit.
    const root = makeFixtureRoot({});
    fs.mkdirSync(path.join(root, "src/components/x"), { recursive: true });
    fs.symlinkSync(
      path.join(root, "no-such-file.tsx"),
      path.join(root, "src/components/x/Broken.tsx"),
    );

    const hits = clampHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].file).toBe("src/components/x/Broken.tsx");
    expect(hits[0].text).toBe("(unreadable)");
    expect(hits[0].why).toContain("was NOT checked for RULE A");
    expect(hits[0].block).toBe("");
  });

  it("case 11: comment prose about wrap={false} over a .map does not false-positive", () => {
    // Regression pin. The first run of this guard flagged
    // IEEE485ComplianceCert.tsx:296 — a CONTINUATION line of a `{/* ... */}` JSX
    // block comment reading "`wrap={false}` section to a single page". A
    // single-line comment test does not catch that shape.
    const lines = [
      "const a = 1;",
      "{/* Method. EBATT-429 — `wrap` is EXPLICITLY true here.",
      "    @react-pdf clamps a `wrap={false}` section to a single page",
      "    and the items.map(...) overflow is drawn off the sheet. */}",
      "const b = 2;",
    ];
    expect(commentMask(lines)).toEqual([false, true, true, true, false]);

    const root = makeFixtureRoot({
      "src/components/x/Prose.tsx": `export const Prose = () => (
  <View>
${lines.slice(1, 4).join("\n")}
    <Text>ok</Text>
  </View>
);
`,
    });
    expect(clampHits(scanPdfWrap(root))).toHaveLength(0);
  });

  it("case 12: an acknowledgement is scoped to its BLOCK, not to its whole file", () => {
    // Regression pin. The first implementation matched the marker against the
    // whole file, so an unrelated hit in IEEE485PDFReport.tsx inherited the
    // compliance-notes acknowledgement and was silently cleared.
    const ack = ACKNOWLEDGED_SITES[0];
    const inBlock = {
      file: ack.file,
      line: 1,
      rule: "clamp-over-map" as const,
      why: "",
      text: "",
      block: `<View wrap={false}>{${ack.marker}...)}</View>`,
    };
    const otherBlock = { ...inBlock, block: "<View wrap={false}>{other.map(x)}</View>" };

    expect(acknowledgementFor(inBlock)).toBeDefined();
    expect(acknowledgementFor(otherBlock)).toBeUndefined();
    // missing-table-wrap can never be acknowledged away.
    expect(
      acknowledgementFor({ ...inBlock, rule: "missing-table-wrap" }),
    ).toBeUndefined();
  });

  it("case 21: a CHILD's props must not exempt the clamp when the child shares the tag's line", () => {
    // Sprint 9 review round 3, Issue 1 — probes F and H. `collectTagText` used
    // to stop at a line ENDING with `>`, so a tag whose child sits on its own
    // line had that CHILD's source folded into the tag text. Both exemptions
    // then read the child's props as the tag's own: `key=` (F) and a row-named
    // style (H) each suppressed a clamp that the control below fires on.
    const control = `export const Control = () => (
  <View wrap={false} style={styles.section}>
    {items.map((i) => (
      <Text key={i.id} style={styles.tableRow}>{i.label}</Text>
    ))}
  </View>
);
`;
    expect(clampHits(scanPdfWrap(makeFixtureRoot({ "src/components/x/Control.tsx": control })))).toHaveLength(1);

    // Byte-identical clamp; only the line break between the tag and its map moves.
    for (const child of [
      "<Text key={i.id}>{i.label}</Text>",
      "<Text style={styles.tableRow}>{i.label}</Text>",
    ]) {
      const sameLine = `export const SameLine = () => (
  <View wrap={false} style={styles.section}>{items.map((i) => (
    ${child}
  ))}
  </View>
);
`;
      const hits = clampHits(
        scanPdfWrap(makeFixtureRoot({ "src/components/x/SameLine.tsx": sameLine })),
      );
      expect(hits, child).toHaveLength(1);
      expect(hits[0].text, child).toContain("styles.section");
    }
  });

  it("case 22: a .map( on the opening tag's OWN line is still inside the block", () => {
    // Sprint 9 review round 3, Issue 1 — probe G, the worst of the four: the
    // mapped child carries neither `key=` nor a row-named style, so NO exemption
    // is in play. The miss came from `tagEndIdx` being advanced past the child,
    // which started the `.map(` search BELOW the line the map is on. An
    // unbounded clamp — the silent-data-loss defect this spec exists to prevent
    // — was invisible purely because of where a line break fell.
    const root = makeFixtureRoot({
      "src/components/x/Bare.tsx": `export const Bare = () => (
  <View wrap={false} style={styles.section}>{sections.map((s) => (
    <Text>{s.body}</Text>
  ))}
  </View>
);
`,
    });

    const hits = clampHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].line).toBe(2);
    expect(hits[0].text).toContain("styles.section");
  });

  it("case 25: the same-line body ends at the tag's OWN close — not at end of line, not at a CHILD's close", () => {
    // Sprint 9 review round 4. Case 22's fix searched the tag's line to END of
    // line, so a SIBLING map following a same-line close was attributed to the
    // body (25a: measured 1, should be 0 — a false ALARM).
    //
    // The obvious bound — stop at the first `</` — trades that for something
    // worse. It truncates at a CHILD's close, so a map that IS clamped goes
    // unseen (25c: measured 1 -> 0 under that bound, a false GREEN). All three
    // directions are pinned here together because a fix for any one of them in
    // isolation breaks another.
    const sib = makeFixtureRoot({
      // 25a. Nothing is clamped: the wrap={false} element closes on its own
      //      line and the map is its SIBLING. Must NOT fire.
      "src/components/x/Sibling.tsx": `export const Sibling = () => (
  <View style={styles.outer}>
    <View wrap={false} style={styles.panel}>{title}</View>{items.map((i) => (
      <Text key={i}>{i}</Text>
    ))}
  </View>
);
`,
    });
    expect(clampHits(scanPdfWrap(sib))).toHaveLength(0);

    const inline = makeFixtureRoot({
      // 25b. Fully inline: open tag, map and close all on one line. The map IS
      //      clamped — the first `</` sits AFTER the `.map(`. Must fire.
      "src/components/x/Inline.tsx": `export const Inline = () => (
  <View style={styles.outer}>
    <View wrap={false} style={styles.panel}>{items.map((i) => (<Text>{i}</Text>))}</View>
  </View>
);
`,
    });
    const inlineHits = clampHits(scanPdfWrap(inline));
    expect(inlineHits).toHaveLength(1);
    expect(inlineHits[0].text).toContain("styles.panel");

    const afterChild = makeFixtureRoot({
      // 25c. A COMPLETE child precedes the map on the tag's own line. The map is
      //      still inside the clamp. Must fire — this is the direction a
      //      first-`</` bound would silently lose.
      "src/components/x/AfterChild.tsx": `export const AfterChild = () => (
  <View style={styles.outer}>
    <View wrap={false} style={styles.panel}><Text>Title</Text>{items.map((i) => (
      <Text key={i}>{i}</Text>
    ))}
  </View>
);
`,
    });
    const afterChildHits = clampHits(scanPdfWrap(afterChild));
    expect(afterChildHits).toHaveLength(1);
    expect(afterChildHits[0].text).toContain("styles.panel");
  });
});

describe("pdf-wrap-guard — RULE B (missing-table-wrap)", () => {
  it("case 4: fires when the HEADER row's wrap={false} is removed", () => {
    // The case that earns the coverage claim in src/lib/reports/components.tsx.
    const root = makeFixtureRoot({
      [REPORT_TABLE_FILE]: VALID_REPORT_TABLE.replace(
        "<View wrap={false} style={reportStyles.tableHeaderRow}>",
        "<View style={reportStyles.tableHeaderRow}>",
      ),
    });

    const hits = tableHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].why).toContain("HEADER row");
  });

  it("case 5: fires when the DATA row's wrap={false} is removed", () => {
    const root = makeFixtureRoot({
      [REPORT_TABLE_FILE]: VALID_REPORT_TABLE.replace(
        "<View key={rowIdx} wrap={false} style={reportStyles.tableRow}>",
        "<View key={rowIdx} style={reportStyles.tableRow}>",
      ),
    });

    const hits = tableHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].why).toContain("DATA row");
  });

  it("case 6: green on the REAL src/lib/reports/components.tsx", () => {
    expect(scanReportTableWrap(REPO_ROOT)).toEqual([]);
  });

  it("case 14: fires on the HEADER row even when the enclosing table <View> carries wrap={false}", () => {
    // Sprint 9 review, blocking 2. The first revision collected every
    // wrap={false} from `export const ReportTable:` to END OF FILE and only
    // asked whether one existed BEFORE `rows.map(`. Moving the prop up onto the
    // enclosing <View> therefore satisfied the header assertion with the header
    // row's own prop deleted. The assertion must bind to the header row's tag.
    const root = makeFixtureRoot({
      [REPORT_TABLE_FILE]: VALID_REPORT_TABLE.replace(
        "<View style={reportStyles.table}>",
        "<View wrap={false} style={reportStyles.table}>",
      ).replace(
        "<View wrap={false} style={reportStyles.tableHeaderRow}>",
        "<View style={reportStyles.tableHeaderRow}>",
      ),
    });

    const hits = tableHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].why).toContain("HEADER row");
  });

  it("case 15: fires on the DATA row even when a LATER component in the same file carries wrap={false}", () => {
    // Sprint 9 review, blocking 2 — the realistic half. Per-item wraps carry
    // `key=`, so RULE A exempts them; adding any new per-item component beneath
    // ReportTable in this shared file permanently satisfied a to-EOF search and
    // let the measured, load-bearing data-row prop be deleted with the whole
    // guard still exiting 0.
    const root = makeFixtureRoot({
      [REPORT_TABLE_FILE]:
        VALID_REPORT_TABLE.replace(
          "<View key={rowIdx} wrap={false} style={reportStyles.tableRow}>",
          "<View key={rowIdx} style={reportStyles.tableRow}>",
        ) +
        `
export const ReportList: React.FC<P> = ({ items }) => (
  <View>
    {items.map((item) => (
      <View key={item.id} wrap={false} style={reportStyles.listItem}>
        <Text>{item.label}</Text>
      </View>
    ))}
  </View>
);
`,
    });

    const hits = tableHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].why).toContain("DATA row");
  });

  it("case 17: does NOT fire when a fixed cell precedes columns.map on a CORRECT header row", () => {
    // Sprint 9 review round 2, finding 1 — the false-ALARM direction. The walk
    // used to stop at the nearest preceding opening tag, so a leading fixed cell
    // (a plausible "#" / units column) made the guard report a lost prop on a
    // header row that still carries it, on a REQUIRED status check. That matters
    // beyond the noise: the obvious way to silence it is to move `wrap={false}`
    // onto the intruding cell, which is exactly case 18's false green.
    const root = makeFixtureRoot({
      [REPORT_TABLE_FILE]: VALID_REPORT_TABLE.replace(
        "      {columns.map((col) => (",
        "      <Text style={reportStyles.tableHeaderCell}>#</Text>\n      {columns.map((col) => (",
      ),
    });

    expect(tableHits(scanPdfWrap(root))).toEqual([]);
  });

  it("case 18: fires on the HEADER row when a SIBLING above columns.map carries wrap={false}", () => {
    // Sprint 9 review round 2, finding 1 — the false-GREEN direction, and the
    // narrowed survivor of round 1's blocking finding 2. Both variants have the
    // header row's own prop DELETED; each used to return 0 hits, retiring the
    // only coverage this prop has in the repo.
    const withSibling = (sibling: string): string =>
      VALID_REPORT_TABLE.replace(
        "<View wrap={false} style={reportStyles.tableHeaderRow}>",
        "<View style={reportStyles.tableHeaderRow}>",
      ).replace(
        "      {columns.map((col) => (",
        `      ${sibling}\n      {columns.map((col) => (`,
      );

    for (const sibling of [
      '<Text wrap={false} style={reportStyles.tableHeaderCell}>#</Text>',
      "<Spacer wrap={false} />",
    ]) {
      const hits = tableHits(scanPdfWrap(makeFixtureRoot({ [REPORT_TABLE_FILE]: withSibling(sibling) })));
      expect(hits, sibling).toHaveLength(1);
      expect(hits[0].why, sibling).toContain("HEADER row");
      // Bound to the header row's own tag, not to the sibling.
      expect(hits[0].text, sibling).toContain("tableHeaderRow");
    }
  });

  it("case 16: fails loud when a row's opening tag cannot be located", () => {
    // The tag-binding assertions can only run if they can FIND the tag. If a
    // refactor moves the header out from over `columns.map(`, the guard must say
    // so rather than silently skipping the half it could not check.
    const root = makeFixtureRoot({
      [REPORT_TABLE_FILE]: VALID_REPORT_TABLE.replace(
        "columns.map((col)",
        "cols.map((col)",
      ),
    });

    const hits = tableHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].why).toContain("could not be located");
  });

  it("case 8: fires when the target moves — no `export const ReportTable:` marker", () => {
    // A guard that silently passes when its target was renamed is the exact
    // false-green this spec exists to remove.
    const missingMarker = makeFixtureRoot({
      [REPORT_TABLE_FILE]: "export const DataGrid = () => <View />;\n",
    });
    const markerHits = tableHits(scanPdfWrap(missingMarker));
    expect(markerHits).toHaveLength(1);
    expect(markerHits[0].why).toContain("was renamed or moved");

    // ...and when the file is gone entirely.
    const missingFile = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-wrap-guard-"));
    tmpDirs.push(missingFile);
    const fileHits = tableHits(scanPdfWrap(missingFile));
    expect(fileHits).toHaveLength(1);
    expect(fileHits[0].text).toBe("(file not found)");
  });

  it("case 23: fires on the HEADER row when a MAPPED CHILD on the tag's own line carries wrap={false}", () => {
    // Sprint 9 review round 3, Issue 1 — probe B. Third variant of the same
    // defect class as cases 14/15 (satisfiable by the file) and 17/18
    // (satisfiable by a sibling). Rounds 1 and 2 fixed WHICH TAG is selected;
    // the TEXT EXTRACTED from it still leaked downward into the children, so a
    // `<Text wrap={false}>` produced by `columns.map(` satisfied an assertion
    // about the header <View>. This assertion is the header prop's ONLY
    // coverage in this repo, so a false green here retires it entirely.
    const root = makeFixtureRoot({
      [REPORT_TABLE_FILE]: `export const ReportTable: React.FC<P> = ({ columns, rows }) => (
  <View style={reportStyles.table}>
    <View style={reportStyles.tableHeaderRow}>{columns.map((col) => (
      <Text key={col.key} wrap={false}>{col.header}</Text>
    ))}
    </View>
    {rows.map((row, rowIdx) => (
      <View key={rowIdx} wrap={false} style={reportStyles.tableRow}>
        <Text>{row.x}</Text>
      </View>
    ))}
  </View>
);
`,
    });

    const hits = tableHits(scanPdfWrap(root));
    expect(hits).toHaveLength(1);
    expect(hits[0].why).toContain("HEADER row");
    // Bound to the header row's own tag, not to the mapped child.
    expect(hits[0].text).toContain("tableHeaderRow");
  });

  it("case 24: fires on the DATA row when a CHILD on the tag's own line carries wrap={false}", () => {
    // Sprint 9 review round 3, Issue 1 — probe D, the more serious half: the
    // data row's prop is the MEASURED one (without it a 60-row landscape table
    // rendered 19 of 60 rows across 4 pages, 3 blank). Both variants delete the
    // row's own prop and put it on a child that shares the opening tag's line —
    // directly (a) and through a nested cell map (b).
    const withDataRow = (rowSource: string): string =>
      VALID_REPORT_TABLE.replace(
        "      <View key={rowIdx} wrap={false} style={reportStyles.tableRow}>\n        <Text>{row.x}</Text>\n",
        rowSource,
      );

    const variants: Record<string, string> = {
      "child on the same line":
        "      <View key={rowIdx} style={reportStyles.tableRow}><Text wrap={false}>{row.x}</Text>\n",
      "nested cell map on the same line":
        "      <View key={rowIdx} style={reportStyles.tableRow}>{row.cells.map((c) => (\n        <Text key={c.key} wrap={false}>{c.v}</Text>\n      ))}\n",
    };

    for (const [label, rowSource] of Object.entries(variants)) {
      const source = withDataRow(rowSource);
      // Guard the fixture itself: a replace that silently no-ops would make this
      // case pass against an unmodified VALID_REPORT_TABLE.
      expect(source, label).not.toBe(VALID_REPORT_TABLE);
      const hits = tableHits(scanPdfWrap(makeFixtureRoot({ [REPORT_TABLE_FILE]: source })));
      expect(hits, label).toHaveLength(1);
      expect(hits[0].why, label).toContain("DATA row");
      expect(hits[0].text, label).toContain("tableRow");
    }
  });
});

import { describe, expect, it } from "vitest";
import { renderAdrBody } from "../../../scripts/lib/adr-render";
import { AdrParseError } from "../../../scripts/lib/adr-records";

const FILE = "ADR-999-x.md";
const SIBLING = "ADR-016-capacity-rating-factor-kt";
/** Line 1 is the H1, so the first argument is file line 2. */
const md = (...lines: string[]): string => ["# ADR-999: x", ...lines].join("\n");
const render = (markdown: string, rendered: ReadonlySet<string> = new Set()): ReturnType<typeof renderAdrBody> =>
  renderAdrBody(FILE, markdown, rendered);

describe("renderAdrBody (EBATT-578 Sprint 2)", () => {
  it("should remove a single-line comment and report its file line", () => {
    const out = render(md("", "p1", "", "<!-- secret alpha -->", "", "p2"));
    expect(out.commentLines).toEqual([5]);
    expect(out.html).toContain("p1");
    expect(out.html).toContain("p2");
    for (const absent of ["<!--", "secret", "alpha"]) expect(out.html).not.toContain(absent);
  });

  it("should remove a multi-line comment and report its opening line", () => {
    const out = render(md("", "p1", "", "<!-- one", "two", "three", "four -->", "", "p2"));
    expect(out.commentLines).toEqual([5]);
    for (const absent of ["one", "two", "three", "four"]) expect(out.html).not.toContain(absent);
  });

  it("should remove an inline comment and keep the paragraph text around it", () => {
    const out = render(md("", "a <!-- hidden --> b"));
    expect(out.commentLines).toEqual([3]);
    expect(out.html).toMatch(/<p>a\s+b<\/p>/);
    expect(out.html).not.toContain("hidden");
    expect(out.html).not.toContain("<!--");
  });

  it.each([
    "<!-- a --> <div>x</div>",
    "<!-- a --><div>y</div><!-- b -->",
    "<div>x</div>",
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
  ])("should throw AdrParseError naming file and line for raw HTML %s", (html) => {
    const run = (): unknown => render(md("", "", "", html));
    expect(run).toThrow(AdrParseError);
    expect(run).toThrow(/ADR-999-x\.md: raw HTML at line 5/);
  });

  it("should drop a javascript: link and keep its text", () => {
    const out = render(md("", "[a](javascript:alert(1))"));
    expect(out.html).not.toContain("javascript:");
    expect(out.html).toContain("<p>a</p>");
  });

  it("should add scope=col to every header cell and emit no h1", () => {
    const out = render(md("", "| A | B |", "| - | - |", "| 1 | 2 |"));
    const thead = /<thead>([\s\S]*)<\/thead>/.exec(out.html)?.[1] ?? "";
    expect(thead.match(/<th/g)).toHaveLength(2);
    expect(thead.match(/scope="col"/g)).toHaveLength(2);
    expect(out.html).not.toContain("<h1");
  });

  it.each<[string, ReadonlySet<string>, string[], string[]]>([
    [md("", "[r](#references)", "", "## References"), new Set(), ['href="#user-content-references"', 'id="user-content-references"'], []],
    [md("", `[s](${SIBLING}.md#k)`), new Set([SIBLING]), [`href="/methodology/adr/${SIBLING}#user-content-k"`], []],
    [md("", `[s](${SIBLING}.md#k)`), new Set(), ["<p>s</p>"], ["<a"]],
    [md("", "[d](../docs/x.md)"), new Set(), ["<p>d</p>"], ["<a"]],
    [md("", "[e](https://example.com)"), new Set(), ['href="https://example.com"'], []],
  ])("should rewrite or unwrap links per D5 (%#)", (markdown, rendered, present, absent) => {
    const { html } = render(markdown, rendered);
    for (const text of present) expect(html).toContain(text);
    for (const text of absent) expect(html).not.toContain(text);
  });

  it("should throw AdrParseError when there is no H1 line", () => {
    expect(() => renderAdrBody(FILE, "no heading\n", new Set())).toThrow(AdrParseError);
  });
});

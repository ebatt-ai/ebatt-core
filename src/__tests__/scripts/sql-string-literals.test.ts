import { describe, it, expect } from "vitest";
import { extractStringLiterals } from "../../../scripts/lib/sql-string-literals";

function texts(source: string): string[] {
  return extractStringLiterals(source).literals.map((literal) => literal.text);
}

describe("extractStringLiterals", () => {
  it("returns single-, double- and backtick-quoted literals with their lines", () => {
    const result = extractStringLiterals("'a'; \"b\"; `c`;");
    expect(result.literals).toEqual([
      { line: 1, text: "a" },
      { line: 1, text: "b" },
      { line: 1, text: "c" },
    ]);
    expect(result.unterminatedTemplateLine).toBeNull();
  });

  it("does not end a literal at an escaped quote", () => {
    expect(texts("'it\\'s'; `a\\`b`;")).toEqual(["it\\'s", "a\\`b"]);
  });

  it("keeps a multi-line template as one literal whose line is its first line", () => {
    const result = extractStringLiterals("const x = 1;\nconst s = `one\ntwo\nthree`;");
    expect(result.literals).toEqual([{ line: 2, text: "one\ntwo\nthree" }]);
  });

  it("keeps ${…} verbatim and also returns literals inside an interpolation", () => {
    const literals = extractStringLiterals("`x ${f('}')} y`;").literals;
    expect(literals.map((l) => l.text)).toEqual(["x ${f('}')} y", "}"]);
  });

  it("keeps a nested template inside an interpolation intact on the outer literal", () => {
    const literals = extractStringLiterals("`a ${c ? `b` : ''} d`;").literals;
    expect(literals[0].text).toBe("a ${c ? `b` : ''} d");
    expect(literals.map((l) => l.text)).toContain("b");
  });

  it("skips line and block comments", () => {
    expect(texts("// 'not a literal'\n/* \"nor this\" */\n'yes';")).toEqual(["yes"]);
  });

  it("skips regex literals that contain a quote or backtick, and still reads division", () => {
    expect(texts("const r = /['`]/;\n'after';")).toEqual(["after"]);
    expect(texts("const n = a / b / 'c'.length;")).toEqual(["c"]);
  });

  it("ends an unterminated single-quoted string at the raw newline", () => {
    expect(texts("const a = 'oops\nconst b = 'ok';")).toEqual(["oops", "ok"]);
  });

  it("reports an unterminated template with its line", () => {
    const result = extractStringLiterals("const a = 1;\nconst t = `open\nstill open");
    expect(result.unterminatedTemplateLine).toBe(2);
  });

  // M1: a `/` in a JSX close tag or a self-closing tag is code, not a regex
  // start; treating it as one swallowed every literal on the rest of the line.
  it("M1: reads a literal after a JSX close tag", () => {
    expect(texts("const a = <div>{x}</div>; const q = 'SELECT 1';")).toEqual(["SELECT 1"]);
  });

  it("M1: reads a literal after a self-closing tag", () => {
    expect(texts('<X a={1} />; const q = "after";')).toEqual(["after"]);
    expect(texts("<X {...p}/>; const q = \"after\";")).toEqual(["after"]);
  });

  it("M1: a />/ literal inside a call after ( is still a regex", () => {
    expect(texts("s.split(/>/); const q = 'after';")).toEqual(["after"]);
  });

  it("M1: reads a template after an empty fragment", () => {
    expect(texts("<></>; `t`")).toEqual(["t"]);
  });
});

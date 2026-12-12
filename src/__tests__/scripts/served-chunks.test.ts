/**
 * Unit tests for scripts/lib/served-chunks.ts — the Turbopack chunk discovery
 * behind §8.A legs 0070, 1710 and 2040. Fixtures only: the walk's fetcher is
 * injected, so no preview and no network.
 */
import { describe, expect, it } from "vitest";

import {
  chunksContaining,
  eagerChunks,
  lazyChunkPaths,
  pageChunks,
  reachableChunks,
  type ChunkFetcher,
} from "../../../scripts/lib/served-chunks";

const BASE = "http://preview.test";
const C = (name: string): string => `/_next/static/chunks/${name}.js`;

/**
 * The shape Next 16 serves: a <script src> for the shared runtime chunk, and a
 * flight row whose `__PAGE__` segment lists the route's own chunk, escaped once
 * inside the `self.__next_f.push([1,"…"])` string literal. A sibling layout
 * segment lists a chunk that must NOT count as the page's.
 */
const HTML = [
  `<script src="${C("0runtime~a")}" async=""></script>`,
  `<script>self.__next_f.push([1,"9:[[\\"children\\",{\\"s\\":\\"layout\\",\\"d\\":{\\"r\\":[\\"$\\",\\"script\\",\\"s0\\",{\\"src\\":\\"${C("1layout")}\\"}]}}]]\\n`,
  `c:[[\\"children\\",{\\"s\\":\\"__PAGE__\\",\\"d\\":{\\"r\\":[\\"$\\",\\"$1\\",\\"c\\",{\\"children\\":[[[\\"$\\",\\"script\\",\\"script-0\\",{\\"src\\":\\"${C("2c6c4--page")}\\",\\"async\\":true}],[\\"$\\",\\"script\\",\\"script-1\\",{\\"src\\":\\"${C("3page_b")}\\"}]]]}],\\"p\\":false}}]]\\n`,
  `d:[\\"static/chunks/${"4flight"}.js\\"]\\n"])</script>`,
].join("");

/** A served-chunk table: path → body. A path absent from the table answers 404. */
function fetcherFor(
  table: Record<string, string>,
  log: string[] = [],
): ChunkFetcher {
  return async (url) => {
    const path = url.slice(BASE.length);
    log.push(path);
    return path in table
      ? { status: 200, text: table[path] }
      : { status: 404, text: "" };
  };
}

describe("pageChunks", () => {
  it("should return only the chunks inside the __PAGE__ segment's flight row", () => {
    expect(pageChunks(HTML)).toEqual([C("2c6c4--page"), C("3page_b")]);
  });

  it("should return [] when the payload carries no __PAGE__ segment", () => {
    expect(pageChunks(HTML.replace("__PAGE__", "layout"))).toEqual([]);
  });
});

describe("eagerChunks", () => {
  it("should collect every chunk the HTML names, script tags and flight strings, normalised and deduped", () => {
    expect(eagerChunks(HTML + HTML)).toEqual([
      C("0runtime~a"),
      C("1layout"),
      C("2c6c4--page"),
      C("3page_b"),
      C("4flight"),
    ]);
  });
});

describe("reachableChunks", () => {
  const html = `<script src="${C("root")}"></script>`;

  it("should reach a lazy chunk named only inside another chunk's body", async () => {
    const table = {
      [C("root")]: `e.l("static/chunks/lazy1.js")`,
      [C("lazy1")]: `import("/_next/static/chunks/lazy2.js");"PDFKit"`,
      [C("lazy2")]: "leaf",
    };
    const walk = await reachableChunks(BASE, html, {
      fetcher: fetcherFor(table),
    });
    expect(walk.eager).toEqual([C("root")]);
    expect([...walk.bodies.keys()]).toEqual([
      C("root"),
      C("lazy1"),
      C("lazy2"),
    ]);
    expect(walk.capped).toBe(false);
    expect(chunksContaining(walk.bodies, "PDFKit")).toEqual([C("lazy1")]);
    expect(lazyChunkPaths(walk)).toEqual([C("lazy1"), C("lazy2")]);
  });

  it("should fetch each chunk once and terminate on a cycle", async () => {
    const table = {
      [C("root")]: `"static/chunks/a.js"`,
      [C("a")]: `"static/chunks/b.js"`,
      [C("b")]: `"static/chunks/a.js" "static/chunks/root.js"`,
    };
    const log: string[] = [];
    const walk = await reachableChunks(BASE, html, {
      fetcher: fetcherFor(table, log),
    });
    expect(log).toEqual([C("root"), C("a"), C("b")]);
    expect(walk.bodies.size).toBe(3);
    expect(walk.capped).toBe(false);
  });

  it("should stop at maxChunks and report capped when chunks are still queued", async () => {
    const table: Record<string, string> = {};
    for (let i = 0; i < 10; i += 1)
      table[C(i === 0 ? "root" : `n${i}`)] = `"static/chunks/n${i + 1}.js"`;
    const walk = await reachableChunks(BASE, html, {
      fetcher: fetcherFor(table),
      maxChunks: 4,
    });
    expect(walk.bodies.size).toBe(4);
    expect(walk.capped).toBe(true);
  });

  it("should not report capped when the walk ends exactly at maxChunks", async () => {
    const table = { [C("root")]: `"static/chunks/a.js"`, [C("a")]: "leaf" };
    const walk = await reachableChunks(BASE, html, {
      fetcher: fetcherFor(table),
      maxChunks: 2,
    });
    expect(walk.capped).toBe(false);
  });

  it("should record a non-200 chunk as failed and not search or follow it", async () => {
    const table = { [C("root")]: `"static/chunks/gone.js"` };
    const walk = await reachableChunks(BASE, html, {
      fetcher: fetcherFor(table),
    });
    expect([...walk.failed]).toEqual([[C("gone"), 404]]);
    expect([...walk.bodies.keys()]).toEqual([C("root")]);
  });

  it("should fetch nothing and return an empty walk when the HTML names no chunk", async () => {
    const log: string[] = [];
    const walk = await reachableChunks(BASE, "<html></html>", {
      fetcher: fetcherFor({}, log),
    });
    expect(log).toEqual([]);
    expect(walk.bodies.size).toBe(0);
    expect(chunksContaining(walk.bodies, "anything")).toEqual([]);
  });
});

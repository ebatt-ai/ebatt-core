/**
 * Served-chunk discovery for the browser-free §8.A probes, Turbopack edition.
 *
 * Next 16 builds with Turbopack. Its client chunks are flat hashed names
 * (`/_next/static/chunks/2c6c4--vhs_6g.js`): there is no `app/<route>/page-*.js`
 * path to match a route by, and no `webpack-*.js` runtime whose chunk-id map a
 * probe could parse to reach lazy chunks. The probes behind legs 0070, 1710 and
 * 2040 went stale on exactly those two assumptions at the Next 16 upgrade
 * (a719b020c).
 *
 * What replaces them:
 *   - `eagerChunks(html)`: every chunk path the served HTML names, in script
 *     tags and in the RSC flight strings alike.
 *   - `pageChunks(html)`: the chunks the flight payload lists for the route's own
 *     `__PAGE__` segment — the Turbopack stand-in for `app/<route>/page-*.js`.
 *   - `reachableChunks(baseUrl, html)`: a breadth-first walk from the eager set,
 *     fetching each chunk and queueing every `static/chunks/*.js` string inside
 *     it. A `next/dynamic` / `import()` target is named only inside the chunk that
 *     loads it, so this is how a probe reaches a lazy chunk from what the page
 *     actually serves, rather than from a directory listing on disk.
 *
 * Every function here returns what it found and leaves the "zero is fatal"
 * decision to the probe, where the assertion can be named.
 */
import { probeFetch } from "./probe-fetch";

/** A chunk path as Turbopack emits it: `/_next/static/chunks/…` in script tags, `static/chunks/…` in strings. */
const CHUNK_PATH_RE = /(?:\/_next\/)?static\/chunks\/[\w\-./~]+?\.js/g;

/** Walk ceiling. A Next 16 ebatt build serves a few hundred chunks; a walk that hits this is reported, never trusted. */
export const DEFAULT_MAX_CHUNKS = 1500;

/** `static/chunks/x.js` or `/_next/static/chunks/x.js` → `/_next/static/chunks/x.js`. */
export function normaliseChunkPath(p: string): string {
  return p.startsWith("/_next/") ? p : `/_next/${p.replace(/^\//, "")}`;
}

/** Deduped, source-order, normalised chunk paths named anywhere in `text`. */
export function chunkPathsIn(text: string): string[] {
  return [
    ...new Set((text.match(CHUNK_PATH_RE) ?? []).map(normaliseChunkPath)),
  ];
}

/** The chunks the served HTML references (script tags and flight strings), i.e. what the page loads eagerly. */
export function eagerChunks(html: string): string[] {
  return chunkPathsIn(html);
}

/**
 * The flight payload's `__PAGE__` segment marker. The payload sits inside
 * `self.__next_f.push([1,"…"])` string literals, so its quotes arrive escaped
 * (`\"s\":\"__PAGE__\"`); `unescapeFlight` undoes that before matching.
 */
const PAGE_SEGMENT_RE = /"s":"__PAGE__"/g;

/** Undo the one level of JS-string escaping the flight payload carries inside the HTML. */
function unescapeFlight(html: string): string {
  return html.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

/**
 * Where a `__PAGE__` record stops: the end of its flight row (an escaped `\n`
 * inside the string literal), the end of the `push([1,"…"])` call, the end of
 * the script, or the next segment record — whichever comes first.
 */
const PAGE_SEGMENT_END_RE = /\\n|"\]\)|<\/script>|"s":"/;

/**
 * The chunks listed for the route's own `__PAGE__` segment. Next 16 serialises
 * the page segment as `{"s":"__PAGE__","d":{"r":[… ["$","script","script-0",
 * {"src":"/_next/static/chunks/<hash>.js",…}] …]}}`; every chunk path inside that
 * record belongs to the page. Returns [] when the payload carries no `__PAGE__`
 * segment, which the caller must treat as fatal.
 */
export function pageChunks(html: string): string[] {
  const flight = unescapeFlight(html);
  const found: string[] = [];
  for (const m of flight.matchAll(PAGE_SEGMENT_RE)) {
    const start = (m.index ?? 0) + m[0].length;
    const rest = flight.slice(start);
    const next = rest.search(PAGE_SEGMENT_END_RE);
    found.push(...chunkPathsIn(next === -1 ? rest : rest.slice(0, next)));
  }
  return [...new Set(found)];
}

/** Minimal fetch result the walk needs; `probeFetch` satisfies it. */
export interface ChunkFetchResult {
  status: number;
  text: string;
}

export type ChunkFetcher = (url: string) => Promise<ChunkFetchResult>;

export interface ReachableOptions {
  /** Stop after fetching this many chunks and report `capped: true`. Default DEFAULT_MAX_CHUNKS. */
  maxChunks?: number;
  /** Injected for unit tests; defaults to a bounded `probeFetch` GET. */
  fetcher?: ChunkFetcher;
  /** Probe name for the `probeFetch` timeout message. */
  label?: string;
}

export interface ReachableChunks {
  /** The walk's roots: `eagerChunks(html)`. */
  eager: string[];
  /** Every chunk fetched 200, in visit order, with its body. */
  bodies: Map<string, string>;
  /** Chunks that answered non-200 (path → status); they are not searched. */
  failed: Map<string, number>;
  /** True when the walk stopped at `maxChunks` with chunks still queued. */
  capped: boolean;
}

function defaultFetcher(label: string): ChunkFetcher {
  return async (url) => {
    const r = await probeFetch(
      url,
      { method: "GET" },
      { label: `${label} ${url}` },
    );
    return { status: r.status, text: r.text };
  };
}

/**
 * Breadth-first walk over served chunks, starting from those the HTML names.
 * Each fetched chunk's body is scanned for further `static/chunks/*.js` strings;
 * a chunk is fetched at most once, so a cycle terminates.
 */
export async function reachableChunks(
  baseUrl: string,
  html: string,
  opts: ReachableOptions = {},
): Promise<ReachableChunks> {
  const max = opts.maxChunks ?? DEFAULT_MAX_CHUNKS;
  const fetcher = opts.fetcher ?? defaultFetcher(opts.label ?? "served-chunks");
  const eager = eagerChunks(html);
  const seen = new Set(eager);
  const queue = [...eager];
  const bodies = new Map<string, string>();
  const failed = new Map<string, number>();
  let fetched = 0;
  while (queue.length > 0 && fetched < max) {
    const path = queue.shift() as string;
    fetched += 1;
    const res = await fetcher(`${baseUrl}${path}`);
    if (res.status !== 200) {
      failed.set(path, res.status);
      continue;
    }
    bodies.set(path, res.text);
    for (const next of chunkPathsIn(res.text)) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return { eager, bodies, failed, capped: queue.length > 0 };
}

/** Walked chunks (fetched 200) the HTML did not name: what the walk reached lazily. */
export function lazyChunkPaths(walk: ReachableChunks): string[] {
  return [...walk.bodies.keys()].filter((path) => !walk.eager.includes(path));
}

/** Paths of the walked chunks whose body contains `needle`. */
export function chunksContaining(
  bodies: Map<string, string>,
  needle: string,
): string[] {
  return [...bodies]
    .filter(([, text]) => text.includes(needle))
    .map(([path]) => path);
}

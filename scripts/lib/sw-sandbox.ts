/**
 * EBATT-538: runs public/sw.js in a node:vm sandbox with a fake ServiceWorkerGlobalScope,
 * so what the worker STORES and whether it ANSWERS a request can be asserted without a
 * browser. Used by src/__tests__/offline/service-worker.test.ts (the file on disk, stub
 * network) and scripts/verify-ebatt-538-sw-cache-scope-runtime.ts (the bytes a Workers
 * preview serves at /sw.js, with the preview as the network).
 */
import { runInNewContext } from "node:vm";

/** The part of a FetchEvent's `request` that public/sw.js reads. */
export type SwRequest = { url: string; method: string; mode: string; headers: Headers };
export type SwRequestInit = { mode?: "navigate" | "cors" | "no-cors"; headers?: Record<string, string> };
export type SwNetwork = (request: SwRequest) => Promise<Response>;

export interface SwFetchOutcome {
  /** False when the worker returned without respondWith, leaving the request to the browser. */
  responded: boolean;
  response: Response | undefined;
}

/** A loaded worker: dispatch its lifecycle and fetch events, and read what it stored. */
export interface SwSandbox {
  install(): Promise<void>;
  activate(): Promise<void>;
  fetch(path: string, init?: SwRequestInit): Promise<SwFetchOutcome>;
  /** Pre-populates a cache, e.g. with what the pre-EBATT-538 worker left behind. */
  seed(name: string, path: string, body: string): void;
  /** Every stored entry: cache name → absolute URL → body text. */
  entries(): Promise<Record<string, Record<string, string>>>;
}

type Listener = (event: Record<string, unknown>) => void;
type CacheKey = SwRequest | string;

interface FakeCache {
  match(req: CacheKey): Promise<Response | undefined>;
  put(req: CacheKey, res: Response): Promise<void>;
  addAll(paths: string[]): Promise<void>;
}

interface FakeCaches {
  store: Map<string, Map<string, Response>>;
  openCache(name: string): FakeCache;
  /** The CacheStorage surface handed to sw.js. */
  caches: {
    open(name: string): Promise<FakeCache>;
    keys(): Promise<string[]>;
    delete(name: string): Promise<boolean>;
    match(req: CacheKey): Promise<Response | undefined>;
  };
}

function toRequest(origin: string, path: string, init: SwRequestInit = {}): SwRequest {
  return {
    url: new URL(path, origin).href,
    method: "GET",
    mode: init.mode ?? "cors",
    headers: new Headers(init.headers),
  };
}

/** In-memory CacheStorage keyed by absolute URL, as the browser's is. */
function createFakeCaches(origin: string, network: SwNetwork): FakeCaches {
  const store = new Map<string, Map<string, Response>>();
  const keyOf = (req: CacheKey): string => (typeof req === "string" ? new URL(req, origin).href : req.url);
  const openCache = (name: string): FakeCache => {
    const entries = store.get(name) ?? new Map<string, Response>();
    store.set(name, entries);
    return {
      match: async (req) => entries.get(keyOf(req))?.clone(),
      put: async (req, res) => void entries.set(keyOf(req), res),
      // Rejects on any non-ok response, as the browser's addAll does.
      addAll: async (paths) => {
        for (const path of paths) {
          const res = await network(toRequest(origin, path));
          if (!res.ok) throw new TypeError(`addAll: ${path} answered ${res.status}`);
          entries.set(keyOf(path), res);
        }
      },
    };
  };
  const caches: FakeCaches["caches"] = {
    open: async (name) => openCache(name),
    keys: async () => [...store.keys()],
    delete: async (name) => store.delete(name),
    // CacheStorage.match searches every cache.
    match: async (req) =>
      [...store.values()].find((entries) => entries.has(keyOf(req)))?.get(keyOf(req))?.clone(),
  };
  return { store, openCache, caches };
}

export function loadServiceWorker(source: string, origin: string, network: SwNetwork): SwSandbox {
  const { store, openCache, caches } = createFakeCaches(origin, network);
  const listeners = new Map<string, Listener>();
  const self = {
    location: { origin },
    addEventListener: (type: string, listener: Listener): void => void listeners.set(type, listener),
    skipWaiting: (): Promise<void> => Promise.resolve(),
    clients: { claim: (): Promise<void> => Promise.resolve() },
  };
  runInNewContext(source, { self, caches, fetch: network, URL, Response, Headers });

  async function dispatch(type: string, extra: Record<string, unknown> = {}): Promise<SwFetchOutcome> {
    const listener = listeners.get(type);
    if (!listener) throw new Error(`sw.js registers no '${type}' listener`);
    const pending: Promise<unknown>[] = [];
    let answer: Promise<Response> | undefined;
    listener({
      ...extra,
      waitUntil: (p: Promise<unknown>) => void pending.push(p),
      respondWith: (p: Promise<Response>) => void (answer = p),
    });
    await Promise.all(pending);
    const response = answer ? await answer : undefined;
    // sw.js does not await its cache.put calls; let them land before anything reads.
    await new Promise<void>((resolve) => setImmediate(resolve));
    return { responded: answer !== undefined, response };
  }

  return {
    install: async () => void (await dispatch("install")),
    activate: async () => void (await dispatch("activate")),
    fetch: (path, init) => dispatch("fetch", { request: toRequest(origin, path, init) }),
    // put has no await before it stores, so the entry is in place when seed returns.
    seed: (name, path, body) => void openCache(name).put(path, new Response(body)),
    entries: async () => {
      const out: Record<string, Record<string, string>> = {};
      for (const [name, entries] of store) {
        out[name] = {};
        for (const [url, res] of entries) out[name][url] = await res.clone().text();
      }
      return out;
    },
  };
}

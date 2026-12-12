/**
 * EBATT-397 Sprint 1 — the six cases SPEC §5 Sprint 1 enumerates for `probeFetch`,
 * plus one for the `resolveTimeoutMs` guard the plan adds (Phase 1.2).
 *
 * Real sockets, no network: one `node:http` server on an ephemeral port (`listen(0)`)
 * routes by `req.url`. Case 4 is the §4.2 pin — headers arrive, the body never
 * completes — and it is the case that fails against a `Response`-returning
 * implementation. Every timeout case passes `timeoutMs: 300`, well under vitest's
 * 5000 ms default per-test timeout, so a hang fails the assertion and not the runner.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { probeFetch, resolveTimeoutMs, withConnectionClose } from "../../../scripts/lib/probe-fetch";

const TIMEOUT_MS = 300;
const SLACK_MS = 250;

/** 14 wire bytes, 9 UTF-16 code units — the byte/character discriminator. */
const MULTIBYTE = Buffer.from("café – \u{1F600}", "utf8");
/** UTF-8 BOM + `{"a":1}`: 10 wire bytes, 7 characters after the BOM is stripped. */
const BOM_JSON = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{"a":1}')]);
/** A PDF-shaped binary run, including four bytes that are not valid UTF-8. */
const PDF = Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n", "binary");

const hits = new Map<string, number>();
let server: Server;
let base = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? "";
    hits.set(path, (hits.get(path) ?? 0) + 1);
    if (path === "/ok") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, n: 7 }));
      return;
    }
    if (path === "/500") {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "boom" }));
      return;
    }
    if (path === "/multibyte") {
      res.writeHead(200);
      res.end(MULTIBYTE);
      return;
    }
    if (path === "/bom-json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(BOM_JSON);
      return;
    }
    if (path === "/pdf") {
      res.writeHead(200, { "content-type": "application/pdf" });
      res.end(PDF);
      return;
    }
    if (path === "/empty") {
      res.writeHead(200);
      res.end();
      return;
    }
    if (path === "/synthetic") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ synthetic: req.headers["x-ebatt-synthetic"] ?? null }));
      return;
    }
    if (path === "/stall-body") {
      // Headers flush, then one chunk, then silence — no content-length, so the
      // chunked body legitimately never completes. `writeHead` alone may not flush.
      res.writeHead(200, { "content-type": "application/json" });
      res.write("{");
      return;
    }
    // "/never": accept the connection and never reply at all.
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  // The /never and /stall-body sockets are deliberately hung; without this the
  // server handle stays open and the vitest worker hangs at teardown.
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** A port nothing listens on: bind port 0, read it, then close that server. */
async function refusedPort(): Promise<number> {
  const tmp = createServer();
  await new Promise<void>((resolve) => tmp.listen(0, "127.0.0.1", resolve));
  const { port } = tmp.address() as AddressInfo;
  await new Promise<void>((resolve) => tmp.close(() => resolve()));
  return port;
}

describe("probeFetch", () => {
  it("case 1: buffers a 200 JSON body and round-trips through JSON.parse", async () => {
    const res = await probeFetch(`${base}/ok`, {}, { timeoutMs: 2000, label: "ok probe" });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual({ ok: true, n: 7 });
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("case 2: returns a 500 without retrying it, even when retries: 1 is allowed", async () => {
    const res = await probeFetch(`${base}/500`, {}, { timeoutMs: 2000, retries: 1, label: "500 probe" });
    expect(res.status).toBe(500);
    // retries: 1 is passed deliberately — with the default 0 this case would pass
    // against an implementation that happily retries 500s, pinning nothing (§4.3 rule 2).
    expect(hits.get("/500")).toBe(1);
  });

  it("case 3: rejects a never-answering server within the window, naming the label and #557", async () => {
    const started = Date.now();
    await expect(
      probeFetch(`${base}/never`, {}, { timeoutMs: TIMEOUT_MS, label: "never probe" }),
    ).rejects.toThrow(/never probe[\s\S]*#557/);
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS + SLACK_MS);
  });

  it("case 4: rejects when headers arrive but the body stalls (pins §4.2)", async () => {
    const started = Date.now();
    await expect(
      probeFetch(`${base}/stall-body`, {}, { timeoutMs: TIMEOUT_MS, label: "stall probe" }),
    ).rejects.toThrow(/stall probe[\s\S]*#557/);
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS + SLACK_MS);
  });

  it("case 5: retries: 1 against a refused port issues exactly 2 attempts, then throws", async () => {
    const port = await refusedPort();
    let attempts = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      attempts += 1;
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
      await expect(
        probeFetch(`http://127.0.0.1:${port}/`, {}, { timeoutMs: 2000, retries: 1, label: "refused probe" }),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(attempts).toBe(2);
  });

  it("case 6: retries unset means exactly 1 attempt (pins the §4.3 default of 0)", async () => {
    const port = await refusedPort();
    let attempts = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      attempts += 1;
      return originalFetch(input, init);
    }) as typeof fetch;
    try {
      await expect(
        probeFetch(`http://127.0.0.1:${port}/`, {}, { timeoutMs: 2000, label: "single attempt probe" }),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(attempts).toBe(1);
  });

  it("case 8: bytes is the wire byte count, not the character count", async () => {
    // Pinned here so a source re-encoding of the non-ASCII literal fails loudly at
    // the fixture instead of silently weakening the discriminator.
    expect(MULTIBYTE.byteLength).toBe(14);
    const res = await probeFetch(`${base}/multibyte`, {}, { timeoutMs: 2000, label: "multibyte probe" });
    expect(res.status).toBe(200);
    expect(res.bytes).toBe(14);
    expect(res.text.length).toBe(9);
    // The whole point of EBATT-398: a character-counting implementation returns 9 here.
    expect(res.bytes).not.toBe(res.text.length);
  });

  it("case 9: bytes counts a BOM that text drops, and decode parity holds", async () => {
    expect(BOM_JSON.byteLength).toBe(10);
    const res = await probeFetch(`${base}/bom-json`, {}, { timeoutMs: 2000, label: "bom probe" });
    expect(res.status).toBe(200);
    expect(res.bytes).toBe(10);
    // BOM stripped by the decode, matching res.text() semantics (SPEC §2.4).
    expect(res.text).toBe('{"a":1}');
    expect(res.text.length).toBe(7);
    expect(JSON.parse(res.text)).toEqual({ a: 1 });
  });

  it("case 10: binary bodies are counted exactly and an empty body is 0 bytes", async () => {
    // NOTE: this fixture's character count COINCIDES with its byte count (23 = 23,
    // SPEC §2.3) — the four invalid UTF-8 bytes each decode to one U+FFFD. So case
    // 10 is an exactness check only; cases 8 and 9 are the discriminators.
    expect(PDF.byteLength).toBe(23);
    const res = await probeFetch(`${base}/pdf`, {}, { timeoutMs: 2000, label: "pdf probe" });
    expect(res.status).toBe(200);
    expect(res.bytes).toBe(PDF.byteLength);
    expect(res.headers.get("content-type")).toContain("application/pdf");
    // `rawBody` is the exact wire octets — the invalid UTF-8 run `text` turns into U+FFFD survives.
    expect(Buffer.from(res.rawBody).equals(PDF)).toBe(true);
    expect(res.rawBody.byteLength).toBe(res.bytes);

    const empty = await probeFetch(`${base}/empty`, {}, { timeoutMs: 2000, label: "empty probe" });
    expect(empty.bytes).toBe(0);
    expect(empty.text).toBe("");
    expect(empty.rawBody.byteLength).toBe(0);
  });
});

describe("probeFetch synthetic marker (EBATT-883)", () => {
  it("case 10: sends x-ebatt-synthetic: 1 by default", async () => {
    const res = await probeFetch(`${base}/synthetic`, {}, { timeoutMs: 2000, label: "synthetic default" });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).synthetic).toBe("1");
  });

  it("case 11: { synthetic: false } sends no synthetic header", async () => {
    const res = await probeFetch(`${base}/synthetic`, {}, {
      timeoutMs: 2000,
      label: "synthetic opt-out",
      synthetic: false,
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).synthetic).toBeNull();
  });

  it("case 12: preserves an explicit caller x-ebatt-synthetic header", async () => {
    const res = await probeFetch(
      `${base}/synthetic`,
      { headers: { "x-ebatt-synthetic": "0" } },
      { timeoutMs: 2000, label: "synthetic explicit" },
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text).synthetic).toBe("0");
  });
});

describe("resolveTimeoutMs", () => {
  it("case 7: never collapses an empty or unusable PROBE_TIMEOUT_MS to 0 ms", () => {
    expect(resolveTimeoutMs(undefined)).toBe(20_000);
    expect(resolveTimeoutMs("")).toBe(20_000);
    expect(resolveTimeoutMs("20s")).toBe(20_000);
    expect(resolveTimeoutMs("0")).toBe(20_000);
    expect(resolveTimeoutMs("-5")).toBe(20_000);
    expect(resolveTimeoutMs("1500")).toBe(1500);
  });
});


describe("probeFetch never reuses a connection (ebatt#1029)", () => {
  it("opens a fresh connection per request and sends Connection: close", async () => {
    let connections = 0;
    const seen: (string | undefined)[] = [];
    const srv = createServer((req, res) => {
      seen.push(req.headers.connection);
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
    });
    srv.on("connection", () => { connections += 1; });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
    try {
      for (let i = 0; i < 3; i += 1) {
        const res = await probeFetch(url, { headers: { "x-probe": String(i) } });
        expect(res.status).toBe(200);
      }
      expect(connections).toBe(3);
      expect(seen).toEqual(["close", "close", "close"]);
    } finally {
      await new Promise<void>((r) => srv.close(() => r()));
    }
  });

  it("keeps the caller's headers and lets an explicit connection header win", () => {
    const h = withConnectionClose({ cookie: "a=b", "content-type": "application/json" });
    expect(h.get("cookie")).toBe("a=b");
    expect(h.get("content-type")).toBe("application/json");
    expect(h.get("connection")).toBe("close");
    expect(withConnectionClose({ connection: "keep-alive" }).get("connection")).toBe("keep-alive");
    expect(withConnectionClose(undefined).get("connection")).toBe("close");
  });
});

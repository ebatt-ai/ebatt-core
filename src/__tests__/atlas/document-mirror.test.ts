/**
 * EBATT-317 Sprint 2 — document-mirror hardening matrix (10 §5 cases + the
 * Sprint-5 R5 ::ffff: IPv4-mapped-IPv6 hex-serialization fix = 11 cases).
 *
 * Mocks global `fetch` with REAL `Response` objects (undici) so the streaming/
 * content-type/status logic runs the genuine `Response`/`ReadableStream` API, plus a
 * fake `R2Bucket` for the `uploadAndFinalize` head-dedup. The 10 s-timeout case uses
 * the plan's F-B deterministic form (inject an AbortError-named rejection) to avoid
 * fake-timer flakiness; abort→failure is preserved and the AbortController wiring is
 * asserted via the `signal` passed to `fetch`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mirrorDocuments, type MirrorCandidate } from "@/lib/atlas/document-mirror";
import type { R2Bucket, R2Object } from "@/lib/cloudflare-types";
import { MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";

type FakeBucket = R2Bucket & { head: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn> };

function makeBucket(): FakeBucket {
  return {
    head: vi.fn().mockResolvedValue(null),
    put: vi.fn().mockResolvedValue(undefined),
    get: vi.fn(),
    delete: vi.fn(),
    list: vi.fn(),
  } as unknown as FakeBucket;
}

function candidate(overrides: Partial<MirrorCandidate> = {}): MirrorCandidate {
  return {
    ref: "cert-1",
    mode: "mirror",
    url: "https://cdn.example.com/datasheet.pdf",
    documentType: "datasheet",
    certStandard: null,
    title: null,
    issuer: null,
    issuedDate: null,
    expiresDate: null,
    atlasCertificateId: null,
    atlasCitationId: null,
    scope: "battery",
    ...overrides,
  };
}

/** Pull-based stream yielding 60 × 1 MB chunks so the running cap trips past 50 MB. */
function oversizedStream(): ReadableStream<Uint8Array> {
  let pulled = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= 60) return controller.close();
      pulled += 1;
      controller.enqueue(new Uint8Array(1024 * 1024));
    },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("mirrorDocuments", () => {
  it("rejects a non-https URL and never fetches", async () => {
    const res = await mirrorDocuments(makeBucket(), [candidate({ url: "http://cdn.example.com/x.pdf" })]);
    expect(res.ok).toEqual([]);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0].candidate.ref).toBe("cert-1");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a URL carrying credentials and never fetches", async () => {
    const res = await mirrorDocuments(makeBucket(), [
      candidate({ url: "https://user:pass@cdn.example.com/x.pdf" }),
    ]);
    expect(res.failed).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects own-zone hostnames and private/loopback/link-local IP literals", async () => {
    const blocked = [
      "https://ebatt.ai/x.pdf",
      "https://foo.ebatt.ai/x.pdf",
      "https://ebatt-ai.workers.dev/x.pdf",
      "https://127.0.0.1/x.pdf",
      "https://10.1.2.3/x.pdf",
      "https://192.168.0.5/x.pdf",
      "https://169.254.1.1/x.pdf",
      "https://172.16.5.5/x.pdf",
      "https://[::1]/x.pdf",
      "https://[fc00::1]/x.pdf",
      "https://[fe80::1]/x.pdf",
    ];
    const res = await mirrorDocuments(makeBucket(), blocked.map((url) => candidate({ url })));
    expect(res.ok).toEqual([]);
    expect(res.failed).toHaveLength(blocked.length);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects the ::ffff: IPv4-mapped-IPv6 hex serialization of a private IP (R5)", async () => {
    // new URL('https://[::ffff:127.0.0.1]/') serializes the host to the hex form
    // [::ffff:7f00:1]; ipv4FromMappedHex must decode it back to 127.0.0.1 and block.
    const blocked = [
      "https://[::ffff:127.0.0.1]/x.pdf", // loopback
      "https://[::ffff:10.0.0.1]/x.pdf", // 10/8
      "https://[::ffff:192.168.1.1]/x.pdf", // 192.168/16
      "https://[::ffff:169.254.1.1]/x.pdf", // link-local
    ];
    const res = await mirrorDocuments(makeBucket(), blocked.map((url) => candidate({ url })));
    expect(res.ok).toEqual([]);
    expect(res.failed).toHaveLength(blocked.length);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats a 3xx (redirect:manual) as a failure and does not follow it", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }),
    );
    const bucket = makeBucket();
    const res = await mirrorDocuments(bucket, [candidate()]);
    expect(res.failed).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1); // called once, not followed
    expect(bucket.put).not.toHaveBeenCalled();
  });

  it("aborts a body past MAX_UPLOAD_BYTES even when Content-Length lies small", async () => {
    fetchMock.mockResolvedValue(
      new Response(oversizedStream(), {
        status: 200,
        headers: { "content-type": "application/pdf", "content-length": "1024" },
      }),
    );
    const bucket = makeBucket();
    const res = await mirrorDocuments(bucket, [candidate()]);
    expect(res.ok).toEqual([]);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0].error).toMatch(/exceeds MAX_UPLOAD_BYTES/);
    expect(bucket.put).not.toHaveBeenCalled(); // never uploaded
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
  });

  it("rejects text/html and a missing content-type", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const res = await mirrorDocuments(makeBucket(), [
      candidate({ ref: "html" }),
      candidate({ ref: "none" }),
    ]);
    expect(res.ok).toEqual([]);
    expect(res.failed.map((f) => f.candidate.ref)).toEqual(["html", "none"]);
  });

  it("treats a fetch abort (10 s timeout) as a failure and wires an AbortSignal", async () => {
    fetchMock.mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    const res = await mirrorDocuments(makeBucket(), [candidate()]);
    expect(res.failed).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ redirect: "manual", signal: expect.any(AbortSignal) }),
    );
  });

  it("fails on an upstream 403 and carries the ref", async () => {
    fetchMock.mockResolvedValue(
      new Response(new Uint8Array([1]), { status: 403, headers: { "content-type": "application/pdf" } }),
    );
    const res = await mirrorDocuments(makeBucket(), [candidate({ ref: "cert-403" })]);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0].candidate.ref).toBe("cert-403");
    expect(res.failed[0].error).toContain("403");
  });

  it("short-circuits mode:link_only with null fields and never fetches", async () => {
    const res = await mirrorDocuments(makeBucket(), [candidate({ mode: "link_only", ref: "link-1" })]);
    expect(res.failed).toEqual([]);
    expect(res.ok).toHaveLength(1);
    expect(res.ok[0]).toMatchObject({ r2Key: null, sha256: null, sizeBytes: null, mimeType: null });
    expect(res.ok[0].candidate.ref).toBe("link-1");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("mirrors a pdf via uploadAndFinalize and dedups via bucket.head on a repeat", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    const bucket = makeBucket();
    bucket.head
      .mockResolvedValueOnce(null) // 1st: not present → put
      .mockResolvedValueOnce({ key: "objects/x", size: 4 } as unknown as R2Object); // 2nd: present → skip
    fetchMock.mockImplementation(
      async () =>
        new Response(bytes, { status: 200, headers: { "content-type": "application/pdf" } }),
    );

    const first = await mirrorDocuments(bucket, [candidate()]);
    const second = await mirrorDocuments(bucket, [candidate()]);

    const s1 = first.ok[0];
    const s2 = second.ok[0];
    expect(first.failed).toEqual([]);
    expect(second.failed).toEqual([]);
    expect(s1.sha256).toBeTypeOf("string");
    expect(s1.r2Key).toBe(`objects/${s1.sha256}`);
    expect(s1.mimeType).toBe("application/pdf");
    expect(s1.sizeBytes).toBe(4);
    expect(s2.r2Key).toBe(s1.r2Key); // content-addressed: same key
    expect(bucket.put).toHaveBeenCalledTimes(1); // dedup head-hit: 2nd PUT skipped
  });
});

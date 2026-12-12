import { describe, it, expect, vi, afterEach } from "vitest";
import { fireWebhook } from "@/lib/lead-pipeline/webhook/fire-webhook";

/**
 * EBATT-598 (#1425): the result contract captureLeadAsync logs from. fetch is
 * stubbed; no request leaves the process.
 */
const URL = "https://n8n.test.invalid/webhook/lead";
const PAYLOAD = { event: "lead.created", email: "pii-probe@example.com" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fireWebhook result contract (#1425)", () => {
  it("returns success and the status for a 2xx answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 200 })));

    await expect(fireWebhook(URL, PAYLOAD)).resolves.toStrictEqual({ success: true, statusCode: 200 });
  });

  it("returns the status and no errorName for a non-2xx answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502 })));

    await expect(fireWebhook(URL, PAYLOAD)).resolves.toStrictEqual({ success: false, statusCode: 502 });
  });

  it("returns the message and the error class when fetch throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError(`fetch failed: ${PAYLOAD.email}`);
    }));

    await expect(fireWebhook(URL, PAYLOAD)).resolves.toStrictEqual({
      success: false,
      error: `fetch failed: ${PAYLOAD.email}`,
      errorName: "TypeError",
    });
  });

  it("names a timeout AbortError", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })));

    const result = await fireWebhook(URL, PAYLOAD, undefined, 1);

    expect(result).toMatchObject({ success: false, errorName: "AbortError" });
  });

  it("never writes to the console: capture.ts owns the failure line", async () => {
    const spies = (["error", "warn", "log"] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));

    await fireWebhook(URL, PAYLOAD);

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

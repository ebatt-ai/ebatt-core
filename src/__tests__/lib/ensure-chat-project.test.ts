import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureChatProject } from "@/lib/ai/ensure-chat-project";

const originalFetch = global.fetch;

function stubFetch(response: Response | Promise<Response>): ReturnType<typeof vi.fn> {
  const fn = vi.fn(async () => response);
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  global.fetch = originalFetch;
});

describe("ensureChatProject", () => {
  it("posts to the ensure-default route and returns the created project", async () => {
    const fn = stubFetch(
      jsonResponse({
        success: true,
        result: { id: "proj-1", projectCode: "PRJ-AB12CD", created: true },
        metadata: {},
      }),
    );

    await expect(ensureChatProject()).resolves.toEqual({
      id: "proj-1",
      projectCode: "PRJ-AB12CD",
      created: true,
    });

    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/project-context/ensure-default");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.cache).toBe("no-store");
  });

  it("returns null on 401 (not signed in)", async () => {
    stubFetch(jsonResponse({ success: false }, 401));
    await expect(ensureChatProject()).resolves.toBeNull();
  });

  it("rejects on a 500", async () => {
    stubFetch(jsonResponse({ success: false }, 500));
    await expect(ensureChatProject()).rejects.toThrow("ensure-default 500");
  });

  it("rejects a 200 body with no project id", async () => {
    stubFetch(jsonResponse({ success: true, result: { created: true } }));
    await expect(ensureChatProject()).rejects.toThrow("ensure-default returned no project id");
  });

  it("rejects a 200 non-JSON body", async () => {
    stubFetch(new Response("<html>oops</html>", { status: 200 }));
    await expect(ensureChatProject()).rejects.toThrow("ensure-default returned no project id");
  });
});

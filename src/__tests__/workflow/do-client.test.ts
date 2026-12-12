import { describe, it, expect, vi } from "vitest";
import { notifyDO, getDOHealth } from "@/lib/workflow/do-client";
import type { DOClientConfig } from "@/lib/workflow/do-client";
import type { Fetcher } from "@/lib/cloudflare-types";

function mockFetcher(response: Partial<Response> = {}): Fetcher {
  return {
    fetch: vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      ...response,
    }),
  };
}

describe("do-client", () => {
  describe("notifyDO", () => {
    it("should send POST to DO via service binding", async () => {
      const fetcher = mockFetcher();
      const config: DOClientConfig = { workflowDO: fetcher };
      await notifyDO(config, "wf_123", { type: "phase-started", phase: "load-profile" });
      expect(fetcher.fetch).toHaveBeenCalledTimes(1);
      const call = vi.mocked(fetcher.fetch).mock.calls[0];
      const request = call[0] as Request;
      expect(request.method).toBe("POST");
      expect(request.url).toContain("/workflow/wf_123/event");
    });

    it("should no-op if no service binding and no fallback URL", async () => {
      const config: DOClientConfig = {};
      // Should not throw
      await notifyDO(config, "wf_123", { type: "phase-completed", phase: "load-profile" });
    });

    it("should silently catch fetch errors", async () => {
      const fetcher: Fetcher = {
        fetch: vi.fn().mockRejectedValue(new Error("network error")),
      };
      const config: DOClientConfig = { workflowDO: fetcher };
      // Should not throw
      await notifyDO(config, "wf_123", { type: "phase-failed", phase: "load-profile", error: "test" });
    });
  });

  describe("getDOHealth", () => {
    it("should return healthy=true when DO responds ok", async () => {
      const fetcher = mockFetcher({ ok: true });
      const config: DOClientConfig = { workflowDO: fetcher };
      const result = await getDOHealth(config);
      expect(result.healthy).toBe(true);
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    });

    it("should return healthy=false when no binding available", async () => {
      const config: DOClientConfig = {};
      const result = await getDOHealth(config);
      expect(result.healthy).toBe(false);
      expect(result.latencyMs).toBeUndefined();
    });

    it("should return healthy=false when fetch throws", async () => {
      const fetcher: Fetcher = {
        fetch: vi.fn().mockRejectedValue(new Error("timeout")),
      };
      const config: DOClientConfig = { workflowDO: fetcher };
      const result = await getDOHealth(config);
      expect(result.healthy).toBe(false);
    });
  });
});

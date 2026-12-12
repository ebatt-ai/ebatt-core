import { describe, it, expect } from "vitest";
import {
  computeFingerprint,
  extractFingerprintInputs,
  type FingerprintInputs,
} from "@/lib/auth/fingerprint";

describe("computeFingerprint", () => {
  const baseInputs: FingerprintInputs = {
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36",
    ip: "203.0.113.42",
    acceptLanguage: "en-US,en;q=0.9",
  };

  it("is deterministic — same inputs produce the same hash", async () => {
    const a = await computeFingerprint(baseInputs);
    const b = await computeFingerprint(baseInputs);
    expect(a).toBe(b);
  });

  it("produces a different hash when the User-Agent changes", async () => {
    const a = await computeFingerprint(baseInputs);
    const b = await computeFingerprint({ ...baseInputs, userAgent: "curl/8.7.1" });
    expect(a).not.toBe(b);
  });

  it("does not throw when ip is null", async () => {
    await expect(
      computeFingerprint({ ...baseInputs, ip: null }),
    ).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns a 64-character lowercase hex string", async () => {
    const hash = await computeFingerprint(baseInputs);
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("extractFingerprintInputs", () => {
  it("pulls UA, CF-Connecting-IP, and Accept-Language from a Request", () => {
    const req = new Request("https://ebatt.ai/api/v1/ai/chat", {
      headers: {
        "User-Agent": "Mozilla/5.0",
        "CF-Connecting-IP": "203.0.113.7",
        "Accept-Language": "en-GB,en;q=0.8",
      },
    });
    const inputs = extractFingerprintInputs(req);
    expect(inputs.userAgent).toBe("Mozilla/5.0");
    expect(inputs.ip).toBe("203.0.113.7");
    expect(inputs.acceptLanguage).toBe("en-GB,en;q=0.8");
  });

  it("returns nulls when headers are absent", () => {
    const req = new Request("https://ebatt.ai/api/v1/ai/chat");
    const inputs = extractFingerprintInputs(req);
    expect(inputs.userAgent).toBeNull();
    expect(inputs.ip).toBeNull();
    expect(inputs.acceptLanguage).toBeNull();
  });
});

/**
 * #1925: an http://localhost: Origin is accepted for session auth only when the request itself was
 * served on a local host. Operator amendment 2 also pins the boundary the split(":") rule leaves
 * outside: IPv6 loopback, *.localhost and *.test hosts stay refused (they do not equal localhost).
 */
import { describe, expect, it } from "vitest";
import { isLocalDevOrigin } from "@/lib/api/local-dev-origin";

describe("isLocalDevOrigin", () => {
  it.each([
    ["localhost:8788"],
    ["localhost"],
    ["LOCALHOST:3000"],
    ["127.0.0.1:8788"],
  ])("should accept an http://localhost: origin on the local host %s", (host) => {
    expect(isLocalDevOrigin("http://localhost:3000", host)).toBe(true);
  });

  it.each([
    ["ebatt.ai"],
    ["kereru.example"],
    ["ebatt.ai:443"],
    ["localhost.evil.test"],
  ])("should refuse an http://localhost: origin on the non-local host %s", (host) => {
    expect(isLocalDevOrigin("http://localhost:3000", host)).toBe(false);
  });

  it("should refuse an http://localhost: origin when the request has no Host", () => {
    expect(isLocalDevOrigin("http://localhost:3000", null)).toBe(false);
    expect(isLocalDevOrigin("http://localhost:3000", "")).toBe(false);
  });

  it.each([
    ["https://ebatt.ai"],
    ["http://127.0.0.1:8788"],
    ["http://localhost"],
    ["https://localhost:3000"],
  ])("should refuse the non-local origin %s even on a local host", (origin) => {
    expect(isLocalDevOrigin(origin, "localhost:8788")).toBe(false);
  });

  // Operator amendment 2: these accept a localhost Origin today; the new rule refuses them.
  it.each([["[::1]:8788"], ["pb.localhost:8788"], ["ebatt.test"]])(
    "should refuse an http://localhost: origin on the boundary host %s",
    (host) => {
      expect(isLocalDevOrigin("http://localhost:3000", host)).toBe(false);
    },
  );
});

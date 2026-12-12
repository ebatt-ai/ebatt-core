// @vitest-environment node
import { describe, it, expect } from "vitest";
import nextConfig from "../../next.config";

describe("next.config redirects (#36)", () => {
  it("exposes a redirects() function", () => {
    expect(typeof nextConfig.redirects).toBe("function");
  });

  it("redirects /register to /auth/signup with permanent: true (HTTP 308)", async () => {
    const redirects = await nextConfig.redirects!();
    expect(redirects).toContainEqual({
      source: "/register",
      destination: "/auth/signup",
      permanent: true,
    });
  });

  it("redirects /signup to /auth/signup with permanent: true (HTTP 308)", async () => {
    const redirects = await nextConfig.redirects!();
    expect(redirects).toContainEqual({
      source: "/signup",
      destination: "/auth/signup",
      permanent: true,
    });
  });
});

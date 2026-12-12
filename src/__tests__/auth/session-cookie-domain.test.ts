/**
 * EBATT-682 Sprint 3: a branded tenant's session cookie is host-only on its own host;
 * the home tenant keeps Domain=ebatt.ai. Pins the cookie builders byte for byte.
 */
import { describe, it, expect } from "vitest";
import {
  createLogoutCookie,
  createSessionCookie,
  sessionCookieDomain,
} from "@/lib/auth/session";

const EBATT = { id: "ebatt", cookieDomain: "ebatt.ai" };
const KERERU = { id: "kereru", cookieDomain: "kereru.example" };
const ETHOSPOWER = { id: "ethospower", cookieDomain: "ebatt.ethospower.ai" };

describe("sessionCookieDomain", () => {
  it.each(["ebatt", null, "kereru"])(
    "should keep Domain=ebatt.ai for the home tenant on site %s",
    (site) => {
      expect(sessionCookieDomain(EBATT, site)).toBe("ebatt.ai");
    },
  );

  it("should be host-only for kereru on its own host", () => {
    expect(sessionCookieDomain(KERERU, "kereru")).toBeNull();
  });

  it("should be host-only for ethospower on its own host", () => {
    expect(sessionCookieDomain(ETHOSPOWER, "ethospower")).toBeNull();
  });

  it.each(["ebatt", null])(
    "should keep the tenant cookie_domain for kereru on a foreign site %s",
    (site) => {
      expect(sessionCookieDomain(KERERU, site)).toBe("kereru.example");
    },
  );
});

describe("createSessionCookie / createLogoutCookie", () => {
  it("should omit Domain and keep every other attribute when the domain is null", () => {
    const cookie = createSessionCookie("s1", null);
    expect(cookie).not.toContain("Domain=");
    expect(cookie).toContain("Max-Age=");
    expect(cookie).toContain("Path=/");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toBe("ebatt_session=s1; Max-Age=2592000; Path=/; SameSite=Strict; Secure; HttpOnly");
  });

  it("should keep the Domain=ebatt.ai session and logout cookies byte-identical", () => {
    expect(createSessionCookie("s1", "ebatt.ai")).toBe(
      "ebatt_session=s1; Max-Age=2592000; Path=/; Domain=ebatt.ai; SameSite=Strict; Secure; HttpOnly",
    );
    expect(createLogoutCookie("ebatt.ai")).toBe(
      "ebatt_session=; Max-Age=0; Path=/; Domain=ebatt.ai; SameSite=Strict; HttpOnly",
    );
  });

  it("should clear the host-only cookie when the logout domain is null", () => {
    expect(createLogoutCookie(null)).toBe(
      "ebatt_session=; Max-Age=0; Path=/; SameSite=Strict; HttpOnly",
    );
  });
});

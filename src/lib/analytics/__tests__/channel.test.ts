/**
 * EBATT-1000 Sprint 2 (SPEC §5 Sprint 2 cases 6–9): referrer host normalisation, channel taxonomy
 * and device kind. Pure functions only — fixed user-agent literals, no wall clock, no network.
 */
import { describe, expect, it } from "vitest";
import { channelFor, deviceType, normalizeHost, sourceHost } from "../channel";

const CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const IPAD =
  "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID_MOBILE =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36";
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 12; SM-T500) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

describe("sourceHost", () => {
  it("extracts, lowercases and strips `www.` from a host or URL", () => {
    expect(sourceHost("https://www.google.com/search?q=x")).toBe("google.com");
    expect(sourceHost("chatgpt.com")).toBe("chatgpt.com");
  });

  it("returns null for empty, malformed, over-length and null input", () => {
    expect(sourceHost("")).toBeNull();
    expect(sourceHost("not a host")).toBeNull();
    expect(sourceHost("a".repeat(300))).toBeNull();
    expect(sourceHost(null)).toBeNull();
  });
});

describe("normalizeHost", () => {
  it("lowercases, strips one leading `www.` and one trailing dot", () => {
    expect(normalizeHost("WWW.Ebatt.AI.")).toBe("ebatt.ai");
    expect(normalizeHost("google.co.nz")).toBe("google.co.nz");
  });
});

describe("channelFor", () => {
  it("classifies direct, search, ai, internal, social and referral", () => {
    expect(channelFor(null, "ebatt.ai", CHROME)).toBe("direct");
    expect(channelFor("google.co.nz", "ebatt.ai", CHROME)).toBe("search");
    expect(channelFor("bing.com", "ebatt.ai", CHROME)).toBe("search");
    expect(channelFor("chatgpt.com", "ebatt.ai", CHROME)).toBe("ai");
    expect(channelFor("claude.ai", "ebatt.ai", CHROME)).toBe("ai");
    expect(channelFor(sourceHost("https://www.ebatt.ai/"), "ebatt.ai", CHROME)).toBe("internal");
    expect(channelFor("linkedin.com", "ebatt.ai", CHROME)).toBe("social");
    expect(channelFor("example.org", "ebatt.ai", CHROME)).toBe("referral");
  });

  it("lets AI win over search, by referrer or by user agent", () => {
    expect(channelFor(null, "ebatt.ai", "ChatGPT/1.0")).toBe("ai");
    expect(channelFor("google.com", "ebatt.ai", "ChatGPT/1.0")).toBe("ai");
    expect(channelFor("google.com", "ebatt.ai", CHROME)).toBe("search");
  });
});

describe("deviceType", () => {
  it("classifies mobile, tablet and desktop", () => {
    expect(deviceType(IPHONE)).toBe("mobile");
    expect(deviceType(IPAD)).toBe("tablet");
    expect(deviceType(ANDROID_MOBILE)).toBe("mobile");
    expect(deviceType(ANDROID_TABLET)).toBe("tablet");
    expect(deviceType(CHROME)).toBe("desktop");
    expect(deviceType(null)).toBe("desktop");
  });
});

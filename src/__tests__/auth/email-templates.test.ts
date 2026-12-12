import { describe, it, expect } from "vitest";
import {
  generateVerificationHTML,
  generateVerificationText,
  generateLoginHTML,
  generateLoginText,
} from "@/lib/auth/email-templates";

describe("generateVerificationHTML", () => {
  const baseData = {
    firstName: "Alice",
    verifyUrl: "https://ebatt.ai/auth/verify?token=abc123",
    creditsAvailable: 3,
  };

  it("should use default ebatt.ai contact URL when none provided", () => {
    const html = generateVerificationHTML(baseData);
    expect(html).toContain("https://ebatt.ai/contact");
  });

  it("should use custom contact URL when provided", () => {
    const html = generateVerificationHTML(baseData, "https://ebatt.ethospower.ai/contact");
    expect(html).toContain("https://ebatt.ethospower.ai/contact");
    expect(html).toContain("ebatt.ethospower.ai/contact");
    expect(html).not.toContain('"https://ebatt.ai/contact"');
  });

  it("should contain eBatt.ai brand name regardless of contact URL", () => {
    const html = generateVerificationHTML(baseData, "https://ebatt.ethospower.ai/contact");
    expect(html).toContain("eBatt.ai");
    expect(html).toContain("Battery Engineering Platform");
  });

  it("should escape HTML in contact URL", () => {
    const html = generateVerificationHTML(baseData, 'https://evil.com/"><script>alert(1)</script>');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("generateVerificationText", () => {
  const baseData = {
    firstName: "Alice",
    verifyUrl: "https://ebatt.ai/auth/verify?token=abc123",
    creditsAvailable: 3,
  };

  it("should use default contact URL when none provided", () => {
    const text = generateVerificationText(baseData);
    expect(text).toContain("https://ebatt.ai/contact");
  });

  it("should use custom contact URL when provided", () => {
    const text = generateVerificationText(baseData, "https://ebatt.ethospower.ai/contact");
    expect(text).toContain("https://ebatt.ethospower.ai/contact");
  });
});

describe("generateLoginHTML", () => {
  const baseData = {
    firstName: "Bob",
    loginUrl: "https://ebatt.ai/auth/login?token=xyz789",
  };

  it("should use default ebatt.ai contact URL when none provided", () => {
    const html = generateLoginHTML(baseData);
    expect(html).toContain("https://ebatt.ai/contact");
  });

  it("should use custom contact URL when provided", () => {
    const html = generateLoginHTML(baseData, "https://ebatt.ethospower.ai/contact");
    expect(html).toContain("https://ebatt.ethospower.ai/contact");
    expect(html).not.toContain('"https://ebatt.ai/contact"');
  });

  it("should contain eBatt.ai brand name regardless of contact URL", () => {
    const html = generateLoginHTML(baseData, "https://ebatt.ethospower.ai/contact");
    expect(html).toContain("eBatt.ai");
  });
});

describe("generateLoginText", () => {
  const baseData = {
    firstName: "Bob",
    loginUrl: "https://ebatt.ai/auth/login?token=xyz789",
  };

  it("should use default contact URL when none provided", () => {
    const text = generateLoginText(baseData);
    expect(text).toContain("https://ebatt.ai/contact");
  });

  it("should use custom contact URL when provided", () => {
    const text = generateLoginText(baseData, "https://ebatt.ethospower.ai/contact");
    expect(text).toContain("https://ebatt.ethospower.ai/contact");
  });
});

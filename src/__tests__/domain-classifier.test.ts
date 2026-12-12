import { describe, it, expect } from "vitest";
import {
  classifyEmailDomain,
  getInitialCredits,
  isDomainAllowed,
  getDomainMessage,
} from "../lib/email/domain-classifier";

describe("classifyEmailDomain", () => {
  it("should classify gmail.com as personal", () => {
    const result = classifyEmailDomain("user@gmail.com");
    expect(result.type).toBe("personal");
    expect(result.is_blocked).toBe(false);
  });

  it("should classify yahoo.com as personal", () => {
    const result = classifyEmailDomain("user@yahoo.com");
    expect(result.type).toBe("personal");
  });

  it("should classify mailinator.com as disposable", () => {
    const result = classifyEmailDomain("user@mailinator.com");
    expect(result.type).toBe("disposable");
    expect(result.is_blocked).toBe(true);
  });

  it("should classify unknown domains as business", () => {
    const result = classifyEmailDomain("user@acmecorp.com");
    expect(result.type).toBe("business");
    expect(result.is_blocked).toBe(false);
  });

  it("should classify .edu domains as business", () => {
    const result = classifyEmailDomain("student@mit.edu");
    expect(result.type).toBe("business");
    expect(result.is_blocked).toBe(false);
  });

  it("should classify suspicious domains as disposable", () => {
    const result = classifyEmailDomain("user@tempmail-service.com");
    expect(result.type).toBe("disposable");
    expect(result.is_blocked).toBe(true);
  });

  it("should handle invalid email gracefully", () => {
    const result = classifyEmailDomain("invalid-email");
    expect(result.type).toBe("disposable");
    expect(result.is_blocked).toBe(true);
  });
});

describe("getInitialCredits", () => {
  it("should return 3 for business emails", () => {
    expect(getInitialCredits("business")).toBe(3);
  });

  it("should return 3 for personal emails", () => {
    expect(getInitialCredits("personal")).toBe(3);
  });

  it("should return 0 for disposable emails", () => {
    expect(getInitialCredits("disposable")).toBe(0);
  });
});

describe("isDomainAllowed", () => {
  it("should allow business domains", () => {
    expect(isDomainAllowed("business")).toBe(true);
  });

  it("should allow personal domains", () => {
    expect(isDomainAllowed("personal")).toBe(true);
  });

  it("should block disposable domains", () => {
    expect(isDomainAllowed("disposable")).toBe(false);
  });
});

describe("getDomainMessage", () => {
  it("should return credit message for business", () => {
    const msg = getDomainMessage({
      domain: "acme.com",
      type: "business",
      confidence: 0.7,
      is_blocked: false,
    });
    expect(msg).toContain("3 free submission PDF credits");
  });

  it("should return credit message for personal", () => {
    const msg = getDomainMessage({
      domain: "gmail.com",
      type: "personal",
      confidence: 0.95,
      is_blocked: false,
    });
    expect(msg).toContain("3 free submission PDF credits");
  });

  it("should return blocked message for disposable", () => {
    const msg = getDomainMessage({
      domain: "mailinator.com",
      type: "disposable",
      confidence: 1.0,
      is_blocked: true,
    });
    expect(msg).toContain("not allowed");
  });
});

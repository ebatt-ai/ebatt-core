import { describe, it, expect } from "vitest";
import {
  generateVerificationHTML,
  generateLoginHTML,
  generateVerificationText,
  generateLoginText,
  type VerificationEmailData,
  type LoginEmailData,
} from "../email-templates";

describe("Email Templates", () => {
  describe("generateVerificationHTML", () => {
    it("should generate professional HTML for business email with credits", () => {
      const data: VerificationEmailData = {
        firstName: "John",
        verifyUrl: "https://ebatt.ai/auth/verify?token=abc123",
        creditsAvailable: 3,
      };

      const html = generateVerificationHTML(data);

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("Welcome to eBatt.ai, John!");
      expect(html).toContain("Activate Account & Access Credits");
      expect(html).toContain(
        "Your account includes 3 free Submission PDF credits",
      );
      expect(html).toContain(
        'href="https://ebatt.ai/auth/verify?token=abc123"',
      );
      expect(html).toContain(
        "eBatt.ai — Professional Battery Engineering Tools",
      );

      // Should NOT contain copy/paste fallback
      expect(html).not.toContain("copy and paste");
      expect(html).not.toContain("If the button doesn't work");
    });

    it("should generate HTML for personal email without credits", () => {
      const data: VerificationEmailData = {
        firstName: "Jane",
        verifyUrl: "https://ebatt.ai/auth/verify?token=def456",
        creditsAvailable: 0,
      };

      const html = generateVerificationHTML(data);

      expect(html).toContain("Welcome to eBatt.ai, Jane!");
      expect(html).toContain("Activate Your Account");
      expect(html).toContain("Submission PDFs are available for purchase");
      expect(html).toContain("Purchase professional PDF reports when needed");
    });

    it("should escape HTML characters in user input", () => {
      const data: VerificationEmailData = {
        firstName: '<script>alert("xss")</script>',
        verifyUrl: "https://ebatt.ai/auth/verify?token=test&param=<malicious>",
        creditsAvailable: 0,
      };

      const html = generateVerificationHTML(data);

      expect(html).toContain(
        "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;",
      );
      expect(html).toContain("token=test&amp;param=&lt;malicious&gt;");
    });
  });

  describe("generateLoginHTML", () => {
    it("should generate professional login email HTML", () => {
      const data: LoginEmailData = {
        firstName: "Bob",
        loginUrl: "https://ebatt.ai/auth/login?token=xyz789",
      };

      const html = generateLoginHTML(data);

      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("Welcome back, Bob!");
      expect(html).toContain("Continue to Your Downloads");
      expect(html).toContain("This login link expires in 1 hour");
      expect(html).toContain('href="https://ebatt.ai/auth/login?token=xyz789"');

      // Should NOT contain copy/paste fallback
      expect(html).not.toContain("copy and paste");
      expect(html).not.toContain("If the button doesn't work");
    });

    it("should escape HTML characters in login data", () => {
      const data: LoginEmailData = {
        firstName: "Alice & Bob",
        loginUrl: 'https://ebatt.ai/auth/login?token=test&redirect="malicious"',
      };

      const html = generateLoginHTML(data);

      expect(html).toContain("Welcome back, Alice &amp; Bob!");
      expect(html).toContain("redirect=&quot;malicious&quot;");
    });
  });

  describe("generateVerificationText", () => {
    it("should generate plain text version for business email", () => {
      const data: VerificationEmailData = {
        firstName: "Carol",
        verifyUrl: "https://ebatt.ai/auth/verify?token=text123",
        creditsAvailable: 3,
      };

      const text = generateVerificationText(data);

      expect(text).toContain("Welcome to eBatt.ai, Carol!");
      expect(text).toContain(
        "Your account includes 3 free Submission PDF credits.",
      );
      expect(text).toContain("https://ebatt.ai/auth/verify?token=text123");
      expect(text).toContain(
        "Download submission-ready PDFs with your credits",
      );
      expect(text).toContain(
        "eBatt.ai — Professional Battery Engineering Tools",
      );
    });

    it("should generate text version for personal email", () => {
      const data: VerificationEmailData = {
        firstName: "Dave",
        verifyUrl: "https://ebatt.ai/auth/verify?token=text456",
        creditsAvailable: 0,
      };

      const text = generateVerificationText(data);

      expect(text).toContain("Welcome to eBatt.ai, Dave!");
      expect(text).toContain("Submission PDFs are available for purchase.");
      expect(text).toContain("Purchase professional PDF reports when needed");
    });
  });

  describe("generateLoginText", () => {
    it("should generate plain text login email", () => {
      const data: LoginEmailData = {
        firstName: "Eve",
        loginUrl: "https://ebatt.ai/auth/login?token=text789",
      };

      const text = generateLoginText(data);

      expect(text).toContain("Welcome back, Eve!");
      expect(text).toContain("https://ebatt.ai/auth/login?token=text789");
      expect(text).toContain("This login link expires in 1 hour");
      expect(text).toContain("PDF credit balance and usage tracking");
    });
  });

  describe("Template Structure", () => {
    it("should include proper email headers in HTML templates", () => {
      const verificationData: VerificationEmailData = {
        firstName: "Test",
        verifyUrl: "https://ebatt.ai/verify",
        creditsAvailable: 0,
      };

      const loginData: LoginEmailData = {
        firstName: "Test",
        loginUrl: "https://ebatt.ai/login",
      };

      const verificationHTML = generateVerificationHTML(verificationData);
      const loginHTML = generateLoginHTML(loginData);

      // Both should have proper HTML structure
      [verificationHTML, loginHTML].forEach((html) => {
        expect(html).toContain('<meta charset="utf-8">');
        expect(html).toContain('<meta name="viewport"');
        expect(html).toContain("background-color:#0f172a"); // Dark theme
        expect(html).toContain("eBatt.ai"); // Header
        expect(html).toContain("Battery Engineering Platform"); // Tagline
        expect(html).toContain("ebatt.ai/contact"); // Footer contact
      });
    });

    it("should use consistent branding colors", () => {
      const data: VerificationEmailData = {
        firstName: "Test",
        verifyUrl: "https://ebatt.ai/verify",
        creditsAvailable: 1,
      };

      const html = generateVerificationHTML(data);

      // Check for consistent eBatt.ai dark theme colors
      expect(html).toContain("#0f172a"); // Background
      expect(html).toContain("#1e293b"); // Container
      expect(html).toContain("#1e40af"); // Header blue
      expect(html).toContain("#2563eb"); // Button blue
      expect(html).toContain("#4ade80"); // Success green
    });
  });
});

// Email domain classification for business vs personal vs disposable detection
import { DomainType, DomainClassification } from "../auth/types";

// Common personal email providers (major ones)
const PERSONAL_DOMAINS = new Set([
  "gmail.com",
  "yahoo.com",
  "hotmail.com",
  "outlook.com",
  "live.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "protonmail.com",
  "yandex.com",
  "mail.ru",
  "qq.com",
  "163.com",
  "126.com",
  "zoho.com",
  "fastmail.com",
  "tutanota.com",
  "hushmail.com",
]);

// Common disposable/temporary email providers
const DISPOSABLE_DOMAINS = new Set([
  "10minutemail.com",
  "tempmail.org",
  "guerrillamail.com",
  "mailinator.com",
  "throwaway.email",
  "maildrop.cc",
  "temp-mail.org",
  "getairmail.com",
  "yopmail.com",
  "fakemailgenerator.com",
  "dispostable.com",
  "trash-mail.com",
  "sharklasers.com",
  "guerrillamailblock.com",
  "pokemail.net",
  "spam4.me",
  "mailtemp.info",
  "tempinbox.com",
  "emailondeck.com",
  "mailnesia.com",
]);

// Educational domains (treat as business for our purposes)
const EDUCATIONAL_DOMAINS = new Set([
  "edu",
  "ac.uk",
  "edu.au",
  "edu.ca",
  "ac.in",
  "edu.mx",
  "ac.za",
]);

/**
 * Classifies an email domain as business, personal, or disposable
 */
export function classifyEmailDomain(email: string): DomainClassification {
  const domain = extractDomain(email);

  if (!domain) {
    return {
      domain: "",
      type: "disposable",
      confidence: 1.0,
      is_blocked: true,
    };
  }

  // Check disposable first (highest priority)
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return {
      domain,
      type: "disposable",
      confidence: 1.0,
      is_blocked: true,
    };
  }

  // Check personal domains
  if (PERSONAL_DOMAINS.has(domain)) {
    return {
      domain,
      type: "personal",
      confidence: 0.95,
      is_blocked: false,
    };
  }

  // Check educational domains
  if (isEducationalDomain(domain)) {
    return {
      domain,
      type: "business",
      confidence: 0.9,
      is_blocked: false,
    };
  }

  // Check for suspicious patterns in disposable domains
  if (isLikelyDisposable(domain)) {
    return {
      domain,
      type: "disposable",
      confidence: 0.8,
      is_blocked: true,
    };
  }

  // Default to business for unknown domains
  // This is intentionally permissive - we want to allow legitimate business emails
  return {
    domain,
    type: "business",
    confidence: 0.7,
    is_blocked: false,
  };
}

/**
 * Determines initial credit allocation based on domain type
 */
export function getInitialCredits(domainType: DomainType): number {
  switch (domainType) {
    case "business":
      return 3; // 3 free Submission PDFs for business emails
    case "personal":
      return 3; // 3 free Submission PDFs for personal emails too
    case "disposable":
      return 0; // Block disposable emails from signup
  }
}

/**
 * Checks if domain is eligible for account creation
 */
export function isDomainAllowed(domainType: DomainType): boolean {
  return domainType !== "disposable";
}

// Helper functions

function extractDomain(email: string): string {
  const parts = email.toLowerCase().split("@");
  if (parts.length !== 2) return "";
  return parts[1].trim();
}

function isEducationalDomain(domain: string): boolean {
  // Check for .edu and international educational domains
  return (
    EDUCATIONAL_DOMAINS.has(domain) ||
    domain.endsWith(".edu") ||
    domain.endsWith(".ac.uk") ||
    domain.endsWith(".edu.au") ||
    domain.endsWith(".edu.ca")
  );
}

function isLikelyDisposable(domain: string): boolean {
  const suspiciousPatterns = [
    /temp/i,
    /fake/i,
    /trash/i,
    /disposable/i,
    /throwaway/i,
    /guerrilla/i,
    /10minute/i,
    /spam/i,
    /mailinator/i,
  ];

  return suspiciousPatterns.some((pattern) => pattern.test(domain));
}

/**
 * Gets user-friendly message for domain classification
 */
export function getDomainMessage(classification: DomainClassification): string {
  switch (classification.type) {
    case "business":
      return "Business email detected - you'll receive 3 free submission PDF credits after verification!";
    case "personal":
      return "Personal email detected - you'll receive 3 free submission PDF credits after verification!";
    case "disposable":
      return "Temporary/disposable emails are not allowed. Please use your business or personal email address.";
  }
}

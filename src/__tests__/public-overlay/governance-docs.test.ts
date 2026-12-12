import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { OVERLAY } from "./overlay-path";

const COVENANT_SHA256 =
  "68d029a61aee119150c44dfb665d77086d50f535d7a0a22f5d0fa53800f98ae8";

const text = (file: string): string => readFileSync(join(OVERLAY, file), "utf8");
const sha256 = (file: string): string =>
  createHash("sha256").update(readFileSync(join(OVERLAY, file))).digest("hex");

const DOCS = [
  "CONTRIBUTING.md",
  "SECURITY.md",
  "GOVERNANCE.md",
  "TRADEMARK.md",
  "CODE_OF_CONDUCT.md",
] as const;

describe("EBATT-916 public overlay governance documents", () => {
  it("ships all five documents, non-empty and newline-terminated", () => {
    for (const file of DOCS) {
      const bytes = readFileSync(join(OVERLAY, file));
      expect(bytes.length, `${file} is non-empty`).toBeGreaterThan(0);
      expect(bytes[bytes.length - 1], `${file} ends with a newline`).toBe(0x0a);
    }
  });

  it("SECURITY.md routes reports to security@ebatt.ai and states the windows", () => {
    const security = text("SECURITY.md");
    expect(security).toContain("security@ebatt.ai");
    expect(security).toContain("Do not open a public issue");
    expect(security).toContain("within 3 working days");
    expect(security).toContain("within 10 working days");
    expect(security).toContain("within 90 days of acknowledgement");
  });

  it("CONTRIBUTING.md links the CLA and security policy and freezes the engine", () => {
    const contributing = text("CONTRIBUTING.md");
    expect(contributing).toContain("CLA.md");
    expect(contributing).toContain("SECURITY.md");
    expect(contributing).toContain(
      "The calculation engine is frozen to outside changes",
    );
  });

  it("CONTRIBUTING.md does not promise a public runtime-acceptance check", () => {
    const contributing = text("CONTRIBUTING.md");
    expect(contributing).toContain(
      "A runtime-acceptance leg is not a required check",
    );
    expect(contributing).toContain("npm run verify -- <slug>");
  });

  it("GOVERNANCE.md describes the commercial layer for the public tree", () => {
    const governance = text("GOVERNANCE.md");
    expect(governance).toContain("The commercial layer is proprietary");
    expect(governance).toContain("not published in this repository");
    expect(governance).not.toContain("ee/LICENSE");
  });

  it("TRADEMARK.md says the mark is unregistered and lodges no application", () => {
    const trademark = text("TRADEMARK.md");
    expect(trademark).toContain("not yet registered");
    expect(trademark).toContain("eBatt™");
    expect(trademark).not.toMatch(/\bfiled\b/i);
    expect(trademark).not.toMatch(/\bapplication\b/i);
  });

  it("CODE_OF_CONDUCT.md is the pinned Covenant 2.1 with the contact filled", () => {
    expect(sha256("CODE_OF_CONDUCT.md")).toBe(COVENANT_SHA256);
    const conduct = text("CODE_OF_CONDUCT.md");
    expect(conduct.startsWith("# Contributor Covenant Code of Conduct")).toBe(true);
    expect(conduct.match(/conduct@ebatt\.ai/g) ?? []).toHaveLength(1);
    expect(conduct).not.toContain("[INSERT CONTACT METHOD]");
  });
});

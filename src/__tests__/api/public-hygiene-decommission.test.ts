/**
 * EBATT-918 Sprint 1 — public-hygiene decommission pins.
 *
 * File-absence is asserted with `existsSync` (the pattern of
 * src/__tests__/api/atlas-ingest-decommission.test.ts). The retired
 * preview tokens are assembled at runtime on purpose: the tree must hold no
 * contiguous copy of either string (PRD P4 acceptance).
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const HOOK = join(ROOT, "src/hooks/usePDFLeadCapture.ts");

const URL_PARAM_TOKEN = ["preview", "key"].join("_");
const ENV_TOKEN = ["NEXT_PUBLIC", "PREVIEW", "KEY"].join("_");

describe("EBATT-918 public-hygiene decommission", () => {
  it("removes the temporary SSE diagnostic route", () => {
    expect(existsSync(join(ROOT, "src/app/api/test-stream/route.ts"))).toBe(
      false,
    );
  });

  it("removes the session/cookie echo route", () => {
    expect(existsSync(join(ROOT, "src/app/api/debug/session/route.ts"))).toBe(
      false,
    );
  });

  it("removes the inert root wrangler.toml that carried the preview key", () => {
    expect(existsSync(join(ROOT, "wrangler.toml"))).toBe(false);
  });

  it("leaves no preview-token reader in the PDF lead-capture hook", () => {
    const source = readFileSync(HOOK, "utf8");
    expect(source).not.toContain(URL_PARAM_TOKEN);
    expect(source).not.toContain(ENV_TOKEN);
  });

  it("keeps the hook module itself in place", () => {
    const source = readFileSync(HOOK, "utf8");
    expect(source).toContain("export function usePDFLeadCapture(");
    expect(source).toContain("export default usePDFLeadCapture;");
  });
});

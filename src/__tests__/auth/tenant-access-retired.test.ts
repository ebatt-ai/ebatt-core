import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();
const MODULES = ["src/lib/auth/user.ts", "src/lib/auth/session.ts", "src/lib/api/auth-middleware.ts"];
const RETIRED = ["canSignInToTenant", "TENANT_STAFF_ACCESS", "CROSS_TENANT_ROLES", "tenant-access"];

describe("EBATT-651: the EBATT-618 tenant-access rule is retired", () => {
  it("should not ship the tenant-access module", () => {
    expect(existsSync(join(ROOT, "src/lib/auth/tenant-access.ts"))).toBe(false);
  });

  it.each(MODULES)("should name none of the retired symbols in %s", (file) => {
    const source = readFileSync(join(ROOT, file), "utf-8");
    for (const symbol of RETIRED) expect(source).not.toContain(symbol);
  });
});

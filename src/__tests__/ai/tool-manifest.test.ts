/**
 * EBATT-683 Sprint 2 — the AI tool manifest (SPEC §4.2, amendments A7, A8).
 * T2-1 ties BASE_TOOLS + GATED_TOOLS to every tool the chat route can register; T2-3..T2-7 pin
 * the site-access decision and the fail-closed paths.
 */
import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("server-only", () => ({}));

import type { AIEnv } from "@/lib/ai/provider";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  BASE_TOOLS,
  GATED_TOOLS,
  enabledToolNames,
  filterToolsForSite,
  isToolEnabled,
  loadSiteToolAccess,
  siteToolAccessOrClosed,
  type SiteToolAccess,
} from "@/lib/ai/tool-manifest";
import { buildChatToolMap } from "./tools/support/chat-tool-map";

const OPERATOR: SiteToolAccess = { kind: "operator" };
const CLOSED: SiteToolAccess = { kind: "closed" };
const KERERU: SiteToolAccess = { kind: "org", capabilities: ["C1", "C2", "C3", "C5", "C6"] };
const WITH_C4: SiteToolAccess = { kind: "org", capabilities: ["C1", "C2", "C3", "C4", "C5", "C6"] };
const ALL_ACCESS = [OPERATOR, CLOSED, KERERU, WITH_C4];

/** A D1 stub whose single statement resolves `first()` to `row`, or rejects with `error`. */
function fakeDb(row: unknown, error?: Error): { db: D1Database; bind: ReturnType<typeof vi.fn> } {
  const stmt = {
    bind: vi.fn(() => stmt),
    first: vi.fn(async () => {
      if (error) throw error;
      return row;
    }),
  };
  const db = { prepare: vi.fn(() => stmt) } as unknown as D1Database;
  return { db, bind: stmt.bind };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("tool manifest lists (EBATT-683 Sprint 2)", () => {
  it("T2-1: BASE_TOOLS plus GATED_TOOLS is exactly the set of tools the chat route can register", () => {
    const manifest = [...BASE_TOOLS, ...Object.keys(GATED_TOOLS)].sort();
    const registered = Object.keys(buildChatToolMap({ DB: {} } as unknown as AIEnv, "u")).sort();
    expect(manifest.filter((n) => !registered.includes(n))).toEqual([]);
    expect(registered.filter((n) => !manifest.includes(n))).toEqual([]);
    expect(manifest).toHaveLength(81);
  });

  it("T2-2: no name is in both lists; BASE_TOOLS is sorted, unique and 80 long", () => {
    expect(Object.keys(GATED_TOOLS).filter((n) => BASE_TOOLS.includes(n))).toEqual([]);
    expect([...BASE_TOOLS]).toEqual([...BASE_TOOLS].sort());
    expect(new Set(BASE_TOOLS).size).toBe(BASE_TOOLS.length);
    expect(BASE_TOOLS).toHaveLength(80);
  });
});

describe("isToolEnabled / enabledToolNames / filterToolsForSite", () => {
  it("T2-3: estimateSystemCost needs C4 on an org site, is always on for the operator, off when closed", () => {
    expect(isToolEnabled("estimateSystemCost", KERERU)).toBe(false);
    expect(isToolEnabled("estimateSystemCost", WITH_C4)).toBe(true);
    expect(isToolEnabled("estimateSystemCost", OPERATOR)).toBe(true);
    expect(isToolEnabled("estimateSystemCost", CLOSED)).toBe(false);
  });

  it("T2-4: a name outside the manifest is disabled under every access, including prototype keys", () => {
    for (const name of ["notATool", "constructor", "__proto__", "toString", "hasOwnProperty"]) {
      for (const access of ALL_ACCESS) {
        expect(isToolEnabled(name, access)).toBe(false);
      }
    }
  });

  it("T2-5: enabledToolNames gives 81 for the operator, 80 for Kereru Power grants, 80 when closed", () => {
    expect(enabledToolNames(OPERATOR)).toHaveLength(81);
    expect(enabledToolNames(KERERU)).toHaveLength(80);
    expect(enabledToolNames(KERERU)).not.toContain("estimateSystemCost");
    expect(enabledToolNames(CLOSED)).toEqual([...BASE_TOOLS]);
    expect(enabledToolNames(WITH_C4)).toEqual(enabledToolNames(OPERATOR));
  });

  it("T2-5: filterToolsForSite drops only the gated name the site lacks, and unknown names", () => {
    const tools = { searchBatteries: 1, estimateSystemCost: 2, notATool: 3 };
    expect(filterToolsForSite(tools, KERERU)).toEqual({ searchBatteries: 1 });
    expect(filterToolsForSite(tools, OPERATOR)).toEqual({ searchBatteries: 1, estimateSystemCost: 2 });
  });
});

describe("loadSiteToolAccess (SPEC §2.2 table, A8)", () => {
  it("T2-6: binds the tenant id and maps each owner-org shape", async () => {
    const operatorRow = fakeDb({ owner_org_id: "org_ebatt", kind: "operator", capabilities: null });
    expect(await loadSiteToolAccess(operatorRow.db, "ebatt")).toEqual(OPERATOR);
    expect(operatorRow.bind).toHaveBeenCalledWith("ebatt");

    const cases: Array<[unknown, SiteToolAccess]> = [
      [{ owner_org_id: null, kind: null, capabilities: null }, OPERATOR],
      [{ owner_org_id: "org_x", kind: null, capabilities: null }, CLOSED],
      [{ owner_org_id: "org_x", kind: "personal", capabilities: "C1,C4" }, CLOSED],
      [{ owner_org_id: "org_x", kind: "mystery", capabilities: "C4" }, CLOSED],
      [null, CLOSED],
      [{ owner_org_id: "org_x", kind: "business", capabilities: "C3,C1,X9" }, { kind: "org", capabilities: ["C1", "C3"] }],
      [{ owner_org_id: "org_x", kind: "business", capabilities: null }, { kind: "org", capabilities: [] }],
    ];
    for (const [row, expected] of cases) {
      expect(await loadSiteToolAccess(fakeDb(row).db, "t")).toEqual(expected);
    }
  });

  it("T2-7: siteToolAccessOrClosed returns closed and logs site_tool_access_failed when D1 rejects", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const access = await siteToolAccessOrClosed(fakeDb(null, new Error("D1 down")).db, "kereru", "req-1");
    expect(access).toEqual({ kind: "closed", vendorDiscovery: false });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toEqual({
      event: "site_tool_access_failed", requestId: "req-1", tenantId: "kereru", error: "D1 down",
    });
  });

  it("T2-7: siteToolAccessOrClosed passes a successful read through without logging", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const row = { owner_org_id: "org_kereru", kind: "business", capabilities: "C1,C2,C3,C5,C6" };
    expect(await siteToolAccessOrClosed(fakeDb(row).db, "kereru", "req-2")).toEqual(KERERU);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

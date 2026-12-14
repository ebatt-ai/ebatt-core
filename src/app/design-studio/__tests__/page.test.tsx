/**
 * EBATT-255 Sprint 1 — DesignStudioPage searchParams → deep-link prop mapping.
 * Cases 1 & 2 of the Sprint 1 test contract. The page is a server component;
 * we stub the studio client and inspect the props on the returned React element
 * (no rendering required).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The page imports @/lib/tenant/brand (server-only) for its tenant title (EBATT-585 Sprint 3).
vi.mock("server-only", () => ({}));

// Stub the heavy client; we only assert which props the page hands it.
vi.mock("../../room-layout-3d/RoomLayout3DClient", () => ({
  default: () => null,
}));

// EBATT-599 Sprint 6: the page's Equipment gate reads headers(), the bindings, the tenant
// and the catalogue. Default = one rectifier row visible, so the cases above run on the
// enabled path and assert only their own props.
const { DB_STUB, getCloudflareEnv, resolveTenantFromHost, listComponents } = vi.hoisted(() => ({
  DB_STUB: {},
  getCloudflareEnv: vi.fn(),
  resolveTenantFromHost: vi.fn(),
  listComponents: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "ebatt.ai" }) }));
vi.mock("@/lib/cloudflare-env", () => ({ getCloudflareEnv }));
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantFromHost,
}));
vi.mock("@/lib/components/queries", () => ({ listComponents }));

beforeEach(() => {
  getCloudflareEnv.mockReset().mockImplementation(() => ({ DB: DB_STUB }));
  resolveTenantFromHost.mockReset().mockImplementation(async () => ({ id: "ebatt", catalogScope: "tenant_plus_global" }));
  listComponents.mockReset().mockImplementation(async () => [{ id: "eltek-flatpack-s-48-1800-he" }]);
});
afterEach(() => vi.restoreAllMocks());

import DesignStudioPage, { generateMetadata } from "../page";

type StudioProps = { initialView?: string; initialPanel?: string; equipmentModeEnabled?: boolean };
const propsOf = (el: { props: unknown }): StudioProps => el.props as StudioProps;

describe("DesignStudioPage searchParams → props (EBATT-255 Sprint 1)", () => {
  it("case 1: ?view=plan passes initialView='plan'", async () => {
    const el = await DesignStudioPage({
      searchParams: Promise.resolve({ view: "plan" }),
    });
    expect(propsOf(el).initialView).toBe("plan");
    expect(propsOf(el).initialPanel).toBeUndefined();
  });

  it("case 2: ?panel=safety passes initialPanel='safety'", async () => {
    const el = await DesignStudioPage({
      searchParams: Promise.resolve({ panel: "safety" }),
    });
    expect(propsOf(el).initialPanel).toBe("safety");
    expect(propsOf(el).initialView).toBeUndefined();
  });

  it("case: ?panel=drawings passes initialPanel='drawings' (EBATT-322 S3)", async () => {
    const el = await DesignStudioPage({
      searchParams: Promise.resolve({ panel: "drawings" }),
    });
    expect(propsOf(el).initialPanel).toBe("drawings");
    expect(propsOf(el).initialView).toBeUndefined();
  });

  it("unrecognized values map to undefined (no deep-link seeding)", async () => {
    const el = await DesignStudioPage({
      searchParams: Promise.resolve({ view: "isometric", panel: "design" }),
    });
    expect(propsOf(el).initialView).toBeUndefined();
    expect(propsOf(el).initialPanel).toBeUndefined();
  });
});

describe("EBATT-599 Sprint 6 — server-side Equipment segment gate", () => {
  const render = (): ReturnType<typeof DesignStudioPage> =>
    DesignStudioPage({ searchParams: Promise.resolve({}) });

  it("case 1: should enable the segment when the tenant sees one rectifier_module row", async () => {
    expect(propsOf(await render()).equipmentModeEnabled).toBe(true);
  });

  it("case 2: should keep the segment dark when the tenant sees zero rows", async () => {
    listComponents.mockResolvedValue([]);
    expect(propsOf(await render()).equipmentModeEnabled).toBe(false);
  });

  it("case 3: should fail closed and log when the catalogue query rejects", async () => {
    listComponents.mockRejectedValue(new Error("d1 down"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(propsOf(await render()).equipmentModeEnabled).toBe(false);
    expect(err).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(err.mock.calls[0][0])) as { event: string; error: string };
    expect(logged.event).toBe("equipment_mode_gate_failed");
    expect(logged.error).toBe("d1 down");
  });

  it("case 4: should stay dark without bindings and never query the catalogue", async () => {
    getCloudflareEnv.mockReturnValue(null);
    expect(propsOf(await render()).equipmentModeEnabled).toBe(false);
    expect(listComponents).not.toHaveBeenCalled();
  });

  it("case 5: should pass the GET /api/v1/components?type=rectifier_module filter exactly", async () => {
    await render();
    expect(listComponents).toHaveBeenCalledWith(
      DB_STUB,
      "ebatt",
      { type: "rectifier_module", sector: "dc_power", reviewStatus: "all", series: undefined },
      "tenant_plus_global",
      "site",
    );
  });

  it("case 6: should fail closed when tenant resolution rejects, and still return the page", async () => {
    resolveTenantFromHost.mockRejectedValue(new Error("kv down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const el = await render();
    expect(el).toBeTruthy();
    expect(propsOf(el).equipmentModeEnabled).toBe(false);
    expect(listComponents).not.toHaveBeenCalled();
  });
});

describe("EBATT-995 generateMetadata — one canonical on the answering host", () => {
  it("should canonicalise /design-studio to the default origin and keep the eBatt title", async () => {
    const metadata = await generateMetadata();
    expect(metadata.alternates).toEqual({ canonical: "https://ebatt.ai/design-studio" });
    expect(metadata.title).toBe("Design Studio | eBatt.ai");
    expect(metadata.robots).toBeUndefined();
  });

  it("should canonicalise /design-studio to a branded tenant's origin and keep its product title", async () => {
    resolveTenantFromHost.mockResolvedValue({
      id: "kereru", domain: "kereru.example", displayName: "Kereru Power",
      productName: "Kereru Power Configurator", catalogScope: "tenant_only",
    });
    const metadata = await generateMetadata();
    expect(metadata.alternates).toEqual({ canonical: "https://kereru.example/design-studio" });
    expect(metadata.title).toBe("Design Studio | Kereru Power Configurator");
  });
});

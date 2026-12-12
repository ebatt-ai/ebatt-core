/**
 * EBATT-968 (TM_S5) — the home page's testimonial selection (§8.1 cases 1–12).
 * Pure selector, the switch/tenant/DB gate and the prepared query, without a real D1 or request.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  getEnv: vi.fn(),
  resolveTenant: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/lib/cloudflare-env", () => ({ getCloudflareEnv: mocks.getEnv }));
vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenantFromHost: mocks.resolveTenant,
}));

import {
  HOME_SECTION_LIMIT,
  HOME_SECTION_SQL,
  getHomeTestimonials,
  readHomeTestimonials,
  selectHomeTestimonials,
  type PublicTestimonialRow,
} from "../public";

const WORD = "BODY private words";
const BYLINE = "BYLINE private name";

function row(overrides: Partial<PublicTestimonialRow> = {}): PublicTestimonialRow {
  return {
    id: "t1",
    tenant_id: "ebatt",
    body: WORD,
    byline: BYLINE,
    features_ticked: '["ieee485"]',
    features_proven: '["ieee485"]',
    status: "approved",
    ...overrides,
  };
}

interface FakeDb {
  db: D1Database;
  prepare: ReturnType<typeof vi.fn>;
  bind: ReturnType<typeof vi.fn>;
  all: ReturnType<typeof vi.fn>;
}

function fakeDb(results: PublicTestimonialRow[]): FakeDb {
  const all = vi.fn().mockResolvedValue({ results });
  const bind = vi.fn().mockReturnValue({ all });
  const prepare = vi.fn().mockReturnValue({ bind });
  return { db: { prepare } as unknown as D1Database, prepare, bind, all };
}

function setSwitch(value: string | undefined): void {
  if (value === undefined) delete process.env.TESTIMONIALS_ENABLED;
  else process.env.TESTIMONIALS_ENABLED = value;
}

beforeEach(() => {
  mocks.headers.mockReset();
  mocks.getEnv.mockReset();
  mocks.resolveTenant.mockReset();
  mocks.headers.mockResolvedValue(new Headers({ host: "ebatt.ai" }));
  mocks.resolveTenant.mockResolvedValue({ id: "ebatt" });
});

afterEach(() => {
  setSwitch(undefined);
  vi.restoreAllMocks();
});

describe("getHomeTestimonials — the switch gate (case 1)", () => {
  it.each([undefined, "TRUE", "1", ""])(
    "should return [] and do no tenant or DB read for TESTIMONIALS_ENABLED=%s",
    async (value) => {
      setSwitch(value);
      const result = await getHomeTestimonials();
      expect(result).toEqual([]);
      expect(mocks.getEnv).not.toHaveBeenCalled();
      expect(mocks.headers).not.toHaveBeenCalled();
      expect(mocks.resolveTenant).not.toHaveBeenCalled();
    },
  );
});

describe("getHomeTestimonials — bindings and tenant gates (cases 2–3)", () => {
  it("should return [] when the Cloudflare env has no DB binding (case 2)", async () => {
    setSwitch("true");
    mocks.getEnv.mockReturnValue({});
    const result = await getHomeTestimonials();
    expect(result).toEqual([]);
    expect(mocks.resolveTenant).not.toHaveBeenCalled();
  });

  it("should return [] without a query when the host is not the home tenant (case 3)", async () => {
    setSwitch("true");
    const fake = fakeDb([row(), row({ id: "t2" }), row({ id: "t3" })]);
    mocks.getEnv.mockReturnValue({ DB: fake.db });
    mocks.headers.mockResolvedValue(new Headers({ host: "branded.example" }));
    mocks.resolveTenant.mockResolvedValue({ id: "ra-branded" });

    const result = await getHomeTestimonials();

    expect(result).toEqual([]);
    expect(mocks.resolveTenant).toHaveBeenCalledWith("branded.example", { DB: fake.db, AI_CACHE: undefined });
    expect(fake.prepare).not.toHaveBeenCalled();
  });
});

describe("getHomeTestimonials — never fails the page (case 4)", () => {
  it("should return [] and log one text-free line when headers() throws", async () => {
    setSwitch("true");
    mocks.getEnv.mockReturnValue({ DB: fakeDb([row()]).db });
    mocks.headers.mockRejectedValue(new Error("headers boom"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await getHomeTestimonials();

    expect(result).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    const payload = String(error.mock.calls[0][0]);
    expect(payload).toContain("testimonials_home_read_failed");
    expect(payload).not.toContain(WORD);
    expect(payload).not.toContain(BYLINE);
  });

  it("should return [] and log one text-free line when the D1 read rejects", async () => {
    setSwitch("true");
    const fake = fakeDb([]);
    fake.all.mockRejectedValue(new Error("D1 down"));
    mocks.getEnv.mockReturnValue({ DB: fake.db });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await getHomeTestimonials();

    expect(result).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    const payload = String(error.mock.calls[0][0]);
    expect(payload).toContain("testimonials_home_read_failed");
    expect(payload).not.toContain(WORD);
    expect(payload).not.toContain(BYLINE);
  });
});

describe("selectHomeTestimonials — the selection rule (cases 5–10)", () => {
  it("should return [] for two approved rows (case 5)", () => {
    expect(selectHomeTestimonials([row(), row({ id: "t2" })])).toEqual([]);
  });

  it("should return all three in input order (case 6)", () => {
    const rows = [row({ id: "a" }), row({ id: "b" }), row({ id: "c" })];
    expect(selectHomeTestimonials(rows).map((t) => t.id)).toEqual(["a", "b", "c"]);
  });

  it("should keep the newest six and drop the seventh (case 7)", () => {
    const rows = Array.from({ length: 7 }, (_, i) => row({ id: `t${i + 1}` }));
    const selected = selectHomeTestimonials(rows);
    expect(selected).toHaveLength(HOME_SECTION_LIMIT);
    expect(selected.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6"]);
  });

  it("should drop declined and withdrawn rows even when their body is present (case 8)", () => {
    const rows = [
      row({ id: "a" }),
      row({ id: "b", status: "declined" }),
      row({ id: "c", status: "withdrawn" }),
      row({ id: "d" }),
      row({ id: "e" }),
    ];
    expect(selectHomeTestimonials(rows).map((t) => t.id)).toEqual(["a", "d", "e"]);
  });

  it("should drop a row with a null body or byline (case 9)", () => {
    const rows = [
      row({ id: "a" }),
      row({ id: "b", body: null }),
      row({ id: "c", byline: null }),
      row({ id: "d" }),
      row({ id: "e" }),
    ];
    expect(selectHomeTestimonials(rows).map((t) => t.id)).toEqual(["a", "d", "e"]);
  });

  it("should drop a row whose tenant_id is not the requested tenant (case 10)", () => {
    const rows = [
      row({ id: "a" }),
      row({ id: "b", tenant_id: "other" }),
      row({ id: "c" }),
      row({ id: "d" }),
    ];
    expect(selectHomeTestimonials(rows).map((t) => t.id)).toEqual(["a", "c", "d"]);
  });
});

describe("selectHomeTestimonials — the feature parser (case 11)", () => {
  it("should drop malformed, non-array and unknown ids and keep valid ids in stored order", () => {
    const [first, second, third] = selectHomeTestimonials([
      row({ id: "a", features_ticked: "not json", features_proven: '{"a":1}' }),
      row({ id: "b", features_ticked: '["bogus","ieee485","ups"]', features_proven: '["ieee485"]' }),
      row({ id: "c", features_ticked: '["pdf","ieee485","zzz"]', features_proven: "null" }),
    ]);
    expect(first.featuresTicked).toEqual([]);
    expect(first.featuresProven).toEqual([]);
    expect(second.featuresTicked).toEqual(["ieee485", "ups"]);
    expect(second.featuresProven).toEqual(["ieee485"]);
    expect(third.featuresTicked).toEqual(["pdf", "ieee485"]);
    expect(third.featuresProven).toEqual([]);
  });
});

describe("readHomeTestimonials — the query boundary (case 12)", () => {
  it("should prepare HOME_SECTION_SQL, bind the tenant and limit, and parse the rows", async () => {
    const fake = fakeDb([row({ id: "a" }), row({ id: "b" }), row({ id: "c" })]);
    const selected = await readHomeTestimonials(fake.db);
    expect(fake.prepare).toHaveBeenCalledWith(HOME_SECTION_SQL);
    expect(fake.bind).toHaveBeenCalledWith("ebatt", HOME_SECTION_LIMIT);
    expect(fake.all).toHaveBeenCalledTimes(1);
    expect(selected.map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(selected[0].featuresTicked).toEqual(["ieee485"]);
  });
});

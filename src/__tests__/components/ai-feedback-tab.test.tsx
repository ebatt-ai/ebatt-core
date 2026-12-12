// @vitest-environment jsdom
/**
 * Component tests for AiFeedbackTab / AiFeedbackAggregateStrip (EBATT-480
 * Sprint 5). Cases 1-8 come from the spec; 9-12 guard the three defects the
 * Sprint 5 plan §3 resolved (client-bundle AI-SDK hazard, date bounds parsed as
 * epoch-1970, and the contradictory export-truncation requirement).
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import AiFeedbackTab from "@/components/admin/AiFeedbackTab";
import { ADMIN_FEEDBACK_ROW_CAP } from "@/components/admin/AiFeedbackAggregateStrip";
// Legal HERE and only here: a test file is not a client bundle, so it may
// value-import the query module to prove the client-side mirror has not drifted
// (case 10). The component itself must never do this — see case 12.
import { AGGREGATE_ROW_CAP } from "@/lib/ai/admin-feedback-queries";

function okResponse(result: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, result }),
  } as unknown as Response;
}

function errResponse(status: number, message: string): Response {
  return {
    ok: false,
    status,
    json: async () => ({ success: false, error: { type: "forbidden", message } }),
  } as unknown as Response;
}

const emptyAggregate = {
  byWeek: [],
  byQualifier: [],
  byModel: [],
  byManufacturer: [],
  totals: { up: 0, down: 0, rows: 0 },
  truncated: false,
};

const sampleRows = [
  {
    id: "fb-1",
    threadId: "th-1",
    messageId: "m-1",
    vote: 1 as const,
    qualifier: "great" as const,
    comment: "spot on",
    modelId: "claude-sonnet-5",
    manufacturers: ["EnerSys"],
    createdAt: 1_750_000_000,
    updatedAt: 1_750_000_000,
    answerText: "The IEEE 485 sizing worksheet gives 412 Ah.",
    questionText: "How large a string do I need?",
  },
  {
    id: "fb-2",
    threadId: "th-2",
    messageId: "m-2",
    vote: -1 as const,
    qualifier: "wrong_numbers" as const,
    comment: null,
    modelId: "claude-haiku-4-5",
    manufacturers: [],
    createdAt: 1_750_100_000,
    updatedAt: 1_750_100_000,
    answerText: "Hydrogen dilution needs 3 air changes per hour.",
    questionText: "What ventilation rate applies?",
  },
];

/** Mocks the two mount fetches: list first, aggregate second. */
function stubFetch(
  list: Response,
  aggregate: Response = okResponse(emptyAggregate),
): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(String(url).includes("/aggregate") ? aggregate : list),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock as unknown as ReturnType<typeof vi.fn>;
}

const page = (total: number, totalPages = 1) => ({
  page: 1,
  pageSize: 20,
  total,
  totalPages,
});

const urlsOf = (m: ReturnType<typeof vi.fn>): string[] =>
  m.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AiFeedbackTab", () => {
  it("issues exactly two fetches on mount, and the aggregate URL carries no paging", async () => {
    const fetchMock = stubFetch(okResponse({ rows: [], pagination: page(0) }));
    render(<AiFeedbackTab />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const urls = urlsOf(fetchMock);
    expect(urls).toContain("/api/v1/admin/ai-feedback?page=1&pageSize=20");
    expect(urls).toContain("/api/v1/admin/ai-feedback/aggregate");
    const aggUrl = urls.find((u) => u.includes("/aggregate"))!;
    expect(aggUrl).not.toMatch(/page=/);
    expect(aggUrl).not.toMatch(/pageSize=/);
  });

  it("renders one row per vote with glyph, qualifier, model, question and answer", async () => {
    stubFetch(okResponse({ rows: sampleRows, pagination: page(2) }));
    render(<AiFeedbackTab />);

    await waitFor(() => expect(screen.getByText(/412 Ah/)).toBeInTheDocument());
    expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
    expect(screen.getByText("👍")).toBeInTheDocument();
    expect(screen.getByText("👎")).toBeInTheDocument();
    expect(screen.getByText("great", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByText("claude-sonnet-5", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByText(/How large a string/)).toBeInTheDocument();
    expect(screen.getByText("spot on")).toBeInTheDocument();
  });

  it("re-fetches both routes with qualifier= and resets page to 1 when the qualifier changes", async () => {
    const fetchMock = stubFetch(okResponse({ rows: [], pagination: page(60, 3) }));
    render(<AiFeedbackTab />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    // Move off page 1 first, so the reset is observable rather than incidental.
    fireEvent.click(screen.getByText("Next"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(urlsOf(fetchMock).some((u) => u.includes("page=2"))).toBe(true);

    fireEvent.change(screen.getByLabelText("Qualifier"), { target: { value: "unsafe" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));

    const latest = urlsOf(fetchMock).slice(-2);
    expect(latest.every((u) => u.includes("qualifier=unsafe"))).toBe(true);
    const listUrl = latest.find((u) => !u.includes("/aggregate"))!;
    expect(listUrl).toContain("page=1");
    expect(listUrl).not.toContain("page=2");
  });

  it("renders the error banner and no table on 403, and does not throw on 500", async () => {
    stubFetch(errResponse(403, "Admin access required"));
    const { unmount } = render(<AiFeedbackTab />);
    await waitFor(() =>
      expect(screen.getByText("Admin access required")).toBeInTheDocument(),
    );
    expect(document.querySelector("table")).toBeNull();
    unmount();
    cleanup();

    stubFetch(errResponse(500, "An unexpected error occurred"));
    render(<AiFeedbackTab />);
    await waitFor(() =>
      expect(screen.getByText("An unexpected error occurred")).toBeInTheDocument(),
    );
    expect(document.querySelector("table")).toBeNull();
  });

  it("renders the empty state rather than a headers-only table when there are no rows", async () => {
    stubFetch(okResponse({ rows: [], pagination: page(0) }));
    render(<AiFeedbackTab />);

    await waitFor(() =>
      expect(screen.getByText("No feedback recorded yet")).toBeInTheDocument(),
    );
    expect(document.querySelector("table")).toBeNull();
  });

  it("distinguishes 'nothing matched the filter' from 'nothing recorded'", async () => {
    stubFetch(okResponse({ rows: [], pagination: page(0) }));
    render(<AiFeedbackTab />);
    await waitFor(() =>
      expect(screen.getByText("No feedback recorded yet")).toBeInTheDocument(),
    );

    fireEvent.change(screen.getByLabelText("Vote"), { target: { value: "-1" } });
    await waitFor(() =>
      expect(screen.getByText("No feedback matches these filters")).toBeInTheDocument(),
    );
    // The unfiltered claim must be gone, not merely accompanied.
    expect(screen.queryByText("No feedback recorded yet")).toBeNull();
  });

  it("renders row dates in UTC, the zone the From/To bounds are built in", async () => {
    // sampleRows[1].createdAt is 1_750_100_000 = 2025-06-16T18:13:20Z, which is
    // 2025-06-17 anywhere east of UTC+6. Pinning the UTC rendering keeps the
    // table agreeing with its own filter bounds (toUnixEndOfDay is UTC).
    // HONEST LIMITATION: on a UTC runner this passes with or without the
    // timeZone option; it discriminates only on a non-UTC runner. The comment on
    // formatDate carries the reason the option must stay.
    stubFetch(okResponse({ rows: sampleRows, pagination: page(2) }));
    render(<AiFeedbackTab />);

    await waitFor(() => expect(screen.getByText(/412 Ah/)).toBeInTheDocument());
    expect(screen.getByText("Jun 16, 2025", { selector: "td" })).toBeInTheDocument();
    expect(screen.queryByText("Jun 17, 2025", { selector: "td" })).toBeNull();
  });

  it("says manufacturer attribution was never recorded rather than showing zeroes", async () => {
    stubFetch(okResponse({ rows: sampleRows, pagination: page(2) }));
    render(<AiFeedbackTab />);

    await waitFor(() =>
      expect(
        screen.getByText("no manufacturer attribution recorded yet"),
      ).toBeInTheDocument(),
    );
  });

  it("warns about export truncation only when total exceeds the row cap", async () => {
    stubFetch(okResponse({ rows: sampleRows, pagination: page(ADMIN_FEEDBACK_ROW_CAP) }));
    const { unmount } = render(<AiFeedbackTab />);
    await waitFor(() => expect(screen.getByText("Export CSV")).toBeInTheDocument());
    expect(screen.queryByText(/Export will be truncated/)).toBeNull();
    unmount();
    cleanup();

    stubFetch(
      okResponse({ rows: sampleRows, pagination: page(ADMIN_FEEDBACK_ROW_CAP + 1) }),
    );
    render(<AiFeedbackTab />);
    await waitFor(() =>
      expect(screen.getByText(/Export will be truncated/)).toBeInTheDocument(),
    );
  });

  it("exposes CSV export as an <a href> carrying the filters, issuing no extra fetch", async () => {
    const fetchMock = stubFetch(okResponse({ rows: sampleRows, pagination: page(2) }));
    render(<AiFeedbackTab />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    fireEvent.change(screen.getByLabelText("Vote"), { target: { value: "-1" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));

    const link = screen.getByText("Export CSV").closest("a")!;
    expect(link).toHaveAttribute(
      "href",
      "/api/v1/admin/ai-feedback/export?vote=-1",
    );
    // The export must never be fetched — a plain navigation is what carries the
    // cookie and the browser download path.
    expect(urlsOf(fetchMock).some((u) => u.includes("/export"))).toBe(false);
  });

  it("sends date filters as unix seconds spanning the selected days, never as YYYY-MM-DD", async () => {
    const fetchMock = stubFetch(okResponse({ rows: [], pagination: page(0) }));
    render(<AiFeedbackTab />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    fireEvent.change(screen.getByLabelText("From date"), {
      target: { value: "2026-09-01" },
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-09-07" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));

    const listUrl = urlsOf(fetchMock)
      .slice(-2)
      .find((u) => !u.includes("/aggregate"))!;
    const params = new URL(listUrl, "https://ebatt.ai").searchParams;
    expect(params.get("from")).toBe(String(Date.parse("2026-09-01T00:00:00Z") / 1000));
    expect(params.get("to")).toBe(String(Date.parse("2026-09-07T23:59:59Z") / 1000));
    expect(listUrl).not.toContain("2026-09-01");
    expect(listUrl).not.toContain("2026-09-07");
  });

  it("keeps the client-side row cap equal to the server's AGGREGATE_ROW_CAP", () => {
    expect(ADMIN_FEEDBACK_ROW_CAP).toBe(AGGREGATE_ROW_CAP);
  });

  it("scopes the truncation notice to the buckets the cap actually applies to", async () => {
    // FAST PATH (no manufacturer filter — the default). `truncated` is derived
    // from the capped manufacturer scan, but byWeek/byQualifier/byModel/totals
    // come from an uncapped GROUP BY (admin-feedback-queries.ts:489-502) and are
    // COMPLETE. The notice must NOT claim the totals rendered above it are
    // capped, or the admin reads "43,201 votes" over "only the newest 10,000".
    stubFetch(
      okResponse({ rows: sampleRows, pagination: page(2) }),
      okResponse({
        ...emptyAggregate,
        totals: { up: 40_000, down: 3_201, rows: 43_201 },
        truncated: true,
      }),
    );
    const { unmount } = render(<AiFeedbackTab />);
    await waitFor(() =>
      expect(screen.getByText(/Manufacturer scan was capped/)).toBeInTheDocument(),
    );
    // The complete figure and the notice are on screen together, so the notice
    // must positively exempt them rather than merely omit them.
    expect(screen.getByText("43201")).toBeInTheDocument();
    expect(
      screen.getByText(/totals, week, qualifier and model counts are complete/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/every count here/)).toBeNull();
    unmount();
    cleanup();

    // SLOW PATH (manufacturer filter set): one capped scan feeds every bucket
    // (:476-486), so the unqualified claim is the accurate one here.
    stubFetch(
      okResponse({ rows: sampleRows, pagination: page(2) }),
      okResponse({ ...emptyAggregate, truncated: true }),
    );
    const { unmount: unmount2 } = render(<AiFeedbackTab />);
    await waitFor(() => expect(screen.getByText("Export CSV")).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Manufacturer"), {
      target: { value: "EnerSys" },
    });
    await waitFor(() =>
      expect(
        screen.getByText(/every count here describes only the newest/),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Manufacturer scan was capped/)).toBeNull();
    unmount2();
    cleanup();

    // Not truncated at all: neither wording appears.
    stubFetch(okResponse({ rows: sampleRows, pagination: page(2) }));
    render(<AiFeedbackTab />);
    await waitFor(() => expect(screen.getByText("Export CSV")).toBeInTheDocument());
    expect(screen.queryByText(/scan was capped/)).toBeNull();
  });

  it("words the truncation notice for the aggregate on screen, not for the live filter", async () => {
    // The notice has two inputs that update at DIFFERENT times: `truncated`
    // arrives with the fetch, while the fast/slow-path flag used to be read
    // from live filter state — and the strip is not gated on `loading`. So
    // clearing the Manufacturer box flipped the wording instantly and briefly
    // asserted "the totals, week, qualifier and model counts are complete" over
    // a slow-path aggregate whose every bucket came from the capped scan.
    //
    // Distinct responses per aggregate call are what makes this observable:
    // stubFetch returns ONE object for every call, so the payload is identical
    // before and after a refetch and no other test in this file can fail on it.
    let releaseThirdAggregate: (r: Response) => void = () => {};
    const thirdAggregate = new Promise<Response>((resolve) => {
      releaseThirdAggregate = resolve;
    });
    const aggregates = [
      Promise.resolve(okResponse({ ...emptyAggregate, truncated: false })),
      Promise.resolve(okResponse({ ...emptyAggregate, truncated: true })),
      thirdAggregate,
    ];
    let aggregateCalls = 0;
    const fetchMock = vi.fn((url: string) => {
      if (!String(url).includes("/aggregate")) {
        return Promise.resolve(okResponse({ rows: sampleRows, pagination: page(2) }));
      }
      const next = aggregates[aggregateCalls] ?? thirdAggregate;
      aggregateCalls += 1;
      return next;
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<AiFeedbackTab />);
    await waitFor(() => expect(screen.getByText("Export CSV")).toBeInTheDocument());
    expect(screen.queryByText(/scan was capped/)).toBeNull();

    // Slow path: filter set, and the aggregate produced under it is truncated.
    fireEvent.change(screen.getByLabelText("Manufacturer"), {
      target: { value: "EnerSys" },
    });
    await waitFor(() =>
      expect(
        screen.getByText(/every count here describes only the newest/),
      ).toBeInTheDocument(),
    );

    // Clear the box. The refetch is issued but deliberately left PENDING, so
    // the slow-path aggregate is still the one on screen.
    fireEvent.change(screen.getByLabelText("Manufacturer"), { target: { value: "" } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));

    expect(
      screen.getByText(/every count here describes only the newest/),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/totals, week, qualifier and model counts are complete/),
    ).toBeNull();

    // Only once the fast-path aggregate actually lands may the wording change.
    releaseThirdAggregate(okResponse({ ...emptyAggregate, truncated: true }));
    await waitFor(() =>
      expect(screen.getByText(/Manufacturer scan was capped/)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/every count here/)).toBeNull();
  });

  it("never value-imports admin-feedback-queries into the client component", () => {
    // The module transitively pulls in the Vercel AI SDK via chat-store, and the
    // admin tab registry imports tabs eagerly — so a value import here would ship
    // the SDK in the admin bundle. Every reference must be `import type`.
    // Read the directory rather than a hardcoded list, so a component added by a
    // later sprint is scanned automatically instead of silently going unguarded.
    const files = readdirSync("src/components/admin").filter((f) => f.endsWith(".tsx"));
    expect(files.length).toBeGreaterThan(0);

    // Whole statements only. An earlier version split on /\n(?=import\b)/, which
    // makes the LAST chunk the entire remainder of the file — so merely naming
    // the module in a comment below the imports failed the guard. `[^;]*` (not
    // `[\s\S]*?`) is load-bearing here too: a dot-star body lets the match START
    // at an unrelated earlier import and run forward to this specifier, so the
    // guard would read `import React …` as the offending statement and fail on a
    // file that is entirely correct.
    // The `from` clause is OPTIONAL so a bare side-effect `import "…queries";`
    // still matches (and then fails the `import type` assertion below); with it
    // mandatory that form slipped through unseen.
    const IMPORT_OF_QUERIES =
      /^import\s[^;]*?(?:from\s*)?["'][^"']*admin-feedback-queries["'];/gm;

    let total = 0;
    for (const file of files) {
      const source = readFileSync(`src/components/admin/${file}`, "utf8");
      const statements = source.match(IMPORT_OF_QUERIES) ?? [];
      total += statements.length;
      for (const stmt of statements) {
        expect(stmt.startsWith("import type")).toBe(true);
      }
    }
    // Guards against the assertion above passing vacuously if the imports move.
    expect(total).toBeGreaterThan(0);
  });
});

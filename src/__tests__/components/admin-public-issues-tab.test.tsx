// @vitest-environment jsdom
/**
 * Component proof for the EBATT-951 Sprint 6 Public issues tab (SPEC §4.8, §5, A6, A7).
 * `fetch` is stubbed and routed on path + method; the tab mounts the real Sprint-5
 * terms and sources panels after a 200 list, so every non-403/401 handler also serves
 * their GETs and an unstubbed URL throws. A 403/401 handler deliberately does not, so
 * a request escaping the refusal fails the test.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import PublicIssuesTab from "@/components/admin/PublicIssuesTab";
import type { PublicIssue } from "@/lib/public-issues/types";

const LIST = "/api/v1/admin/public-issues";
const SYNC = "/api/v1/admin/public-issues/sync";
const TERMS = "/api/v1/admin/public-issues/terms";
const SOURCES = "/api/v1/admin/public-issues/sources";
const OPERATOR_ONLY = "This tab is limited to platform operator staff.";
const SESSION_EXPIRED = "Your session has expired. Sign in again.";
const SHOW_BLOCKED = "Show does not lift a security or spam hold.";
const NO_DETAIL = "No detail is stored for this row.";

function okResponse(result: unknown): Response {
  return { ok: true, status: 200, json: async () => ({ success: true, result }) } as unknown as Response;
}

function errResponse(status: number, message: string): Response {
  return {
    ok: false,
    status,
    json: async () => ({ success: false, error: { message } }),
  } as unknown as Response;
}

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
type OtherHandler = (url: string, init?: RequestInit) => Response | undefined;

function stubFetch(handler: Handler): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}

const pathOf = (url: string): string => url.split("?")[0];
const methodOf = (init?: RequestInit): string => init?.method ?? "GET";
const bodyOf = (init?: RequestInit): Record<string, unknown> => JSON.parse(String(init?.body));

/** List plus the two real panels' mount fetches; `other` handles PATCH/POST. */
function routed(listResult: unknown, other?: OtherHandler): Handler {
  return (url, init) => {
    const path = pathOf(url);
    const method = methodOf(init);
    if (path === LIST && method === "GET") return okResponse(listResult);
    if (path === TERMS && method === "GET") return okResponse({ terms: [] });
    if (path === SOURCES && method === "GET") return okResponse({ sources: [] });
    if (other) {
      const response = other(url, init);
      if (response) return response;
    }
    throw new Error(`Unstubbed fetch: ${method} ${url}`);
  };
}

function issue(overrides: Partial<PublicIssue> = {}): PublicIssue {
  return {
    ref: "RA-1",
    source: "github",
    issue_number: 1,
    kind: "fault",
    origin: "internal",
    area: null,
    title_public: "A public title",
    detail_public: "Some detail",
    detail_shown: 0,
    state: "Logged",
    visibility: "shown",
    operator_override: null,
    opened_at: "2026-01-01T00:00:00.000Z",
    closed_at: null,
    synced_at: "2026-01-02T00:00:00.000Z",
    content_hash: "hash",
    ...overrides,
  };
}

const listGets = (mock: ReturnType<typeof vi.fn>): string[] =>
  mock.mock.calls
    .filter(([url, init]) => pathOf(String(url)) === LIST && methodOf(init) === "GET")
    .map(([url]) => String(url));

const patches = (mock: ReturnType<typeof vi.fn>): [string, RequestInit | undefined][] =>
  mock.mock.calls.filter(([, init]) => methodOf(init) === "PATCH") as [string, RequestInit | undefined][];

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("PublicIssuesTab", () => {
  it("case 1: renders the list in payload order with the total", async () => {
    const rows = [
      issue({ ref: "RA-2", visibility: "held_filter" }),
      issue({ ref: "RA-1", visibility: "shown" }),
    ];
    stubFetch(routed({ rows, total: 2 }));

    render(<PublicIssuesTab />);

    await waitFor(() =>
      expect(screen.getAllByTestId("public-issue-ref").map((cell) => cell.textContent)).toEqual([
        "RA-2",
        "RA-1",
      ]),
    );
    expect(screen.getByTestId("public-issue-total")).toHaveTextContent("2 row(s)");
  });

  it("case 2: Hide, Show and Clear PATCH exact bodies and re-fetch the list", async () => {
    const row = issue({ ref: "RA-1" });
    const fetchMock = stubFetch(
      routed({ rows: [row], total: 1 }, (url, init) =>
        methodOf(init) === "PATCH" && String(url) === `${LIST}/RA-1` ? okResponse(row) : undefined,
      ),
    );

    render(<PublicIssuesTab />);
    const issueRow = await screen.findByTestId("public-issue-row");

    fireEvent.click(within(issueRow).getByRole("button", { name: "Hide" }));
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1));
    expect(bodyOf(patches(fetchMock)[0][1])).toEqual({ operatorOverride: "hide" });
    await waitFor(() => expect(listGets(fetchMock)).toHaveLength(2));

    fireEvent.click(within(issueRow).getByRole("button", { name: "Show" }));
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(2));
    expect(bodyOf(patches(fetchMock)[1][1])).toEqual({ operatorOverride: "show" });
    await waitFor(() => expect(listGets(fetchMock)).toHaveLength(3));

    fireEvent.click(within(issueRow).getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(3));
    expect(bodyOf(patches(fetchMock)[2][1])).toEqual({ operatorOverride: null });
    await waitFor(() => expect(listGets(fetchMock)).toHaveLength(4));
  });

  it("case 3: Show is disabled and explained on security and spam holds only", async () => {
    const rows = [
      issue({ ref: "SEC-1", visibility: "held_security" }),
      issue({ ref: "SPAM-1", visibility: "hidden_spam" }),
      issue({ ref: "FILTER-1", visibility: "held_filter" }),
    ];
    stubFetch(routed({ rows, total: 3 }));

    render(<PublicIssuesTab />);

    const rendered = await screen.findAllByTestId("public-issue-row");
    expect(rendered).toHaveLength(3);
    for (const index of [0, 1]) {
      const row = rendered[index];
      expect(within(row).getByRole("button", { name: "Show" })).toBeDisabled();
      expect(within(row).getByText(SHOW_BLOCKED)).toBeInTheDocument();
    }
    expect(within(rendered[2]).getByRole("button", { name: "Show" })).toBeEnabled();
    expect(within(rendered[2]).queryByText(SHOW_BLOCKED)).toBeNull();
  });

  it("case 4: the detail toggle sends the inverse flag and is disabled with no detail", async () => {
    const rows = [
      issue({ ref: "DETAIL-0", detail_public: "Detail", detail_shown: 0 }),
      issue({ ref: "DETAIL-1", detail_public: "Detail", detail_shown: 1 }),
      issue({ ref: "NO-DETAIL", detail_public: null }),
    ];
    const fetchMock = stubFetch(
      routed({ rows, total: 3 }, (url, init) =>
        methodOf(init) === "PATCH" && String(url).startsWith(`${LIST}/`)
          ? okResponse(issue())
          : undefined,
      ),
    );

    render(<PublicIssuesTab />);

    const rendered = await screen.findAllByTestId("public-issue-row");
    fireEvent.click(within(rendered[0]).getByRole("button", { name: "Show detail" }));
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1));
    expect(String(patches(fetchMock)[0][0])).toBe(`${LIST}/DETAIL-0`);
    expect(bodyOf(patches(fetchMock)[0][1])).toEqual({ detailShown: true });

    fireEvent.click(within(rendered[1]).getByRole("button", { name: "Hide detail" }));
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(2));
    expect(String(patches(fetchMock)[1][0])).toBe(`${LIST}/DETAIL-1`);
    expect(bodyOf(patches(fetchMock)[1][1])).toEqual({ detailShown: false });

    expect(within(rendered[2]).getByRole("button", { name: NO_DETAIL })).toBeDisabled();
  });

  it("case 5: a 403 renders the operator-only sentence, no rows and no panel requests", async () => {
    const fetchMock = stubFetch((url) => {
      if (pathOf(url) === LIST) return errResponse(403, "Forbidden");
      throw new Error(`Refused tab made a request: ${url}`);
    });

    render(<PublicIssuesTab />);

    await waitFor(() => expect(screen.getByText(OPERATOR_ONLY)).toBeInTheDocument());
    expect(screen.queryAllByTestId("public-issue-row")).toHaveLength(0);
    const escaped = fetchMock.mock.calls.filter(([url]) => {
      const path = pathOf(String(url));
      return path === TERMS || path === SOURCES;
    });
    expect(escaped).toHaveLength(0);
  });

  it("case 6: a 401 renders the expired-session sentence and nothing else", async () => {
    stubFetch((url) => {
      if (pathOf(url) === LIST) return errResponse(401, "Unauthorized");
      throw new Error(`Expired tab made a request: ${url}`);
    });

    render(<PublicIssuesTab />);

    await waitFor(() => expect(screen.getByText(SESSION_EXPIRED)).toBeInTheDocument());
    expect(screen.queryAllByTestId("public-issue-row")).toHaveLength(0);
    expect(screen.queryByText(OPERATOR_ONLY)).toBeNull();
  });

  it("case 7: Sync now POSTs {full:true} and renders the returned counts", async () => {
    const result = {
      counts: { shown: 3, held_security: 1, held_filter: 0, held_backlog: 2, hidden_spam: 0 },
      failed: 0,
      failures: [],
    };
    const fetchMock = stubFetch(
      routed({ rows: [], total: 0 }, (url, init) =>
        methodOf(init) === "POST" && String(url) === SYNC ? okResponse(result) : undefined,
      ),
    );

    render(<PublicIssuesTab />);
    await screen.findByTestId("public-issue-total");

    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));

    await waitFor(() => expect(screen.getByTestId("sync-result")).toBeInTheDocument());
    const post = fetchMock.mock.calls.find(
      ([url, init]) => String(url) === SYNC && methodOf(init) === "POST",
    );
    expect(post).toBeDefined();
    expect(bodyOf(post![1])).toEqual({ full: true });
    expect(screen.getByTestId("sync-result").textContent).toBe(
      "shown: 3 · held_security: 1 · held_filter: 0 · held_backlog: 2 · hidden_spam: 0",
    );
    await waitFor(() => expect(listGets(fetchMock).length).toBeGreaterThanOrEqual(2));
  });

  it("case 7a: a partial sync renders only the failed-source line, never counts", async () => {
    const result = {
      counts: { shown: 0, held_security: 0, held_filter: 0, held_backlog: 0, hidden_spam: 0 },
      failed: 2,
      failures: [{ source: "alpha", reason: "boom" }, { source: "beta", reason: "down" }],
    };
    stubFetch(
      routed({ rows: [], total: 0 }, (url, init) =>
        methodOf(init) === "POST" && String(url) === SYNC ? okResponse(result) : undefined,
      ),
    );

    render(<PublicIssuesTab />);
    await screen.findByTestId("public-issue-total");
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("2 source(s) failed: alpha, beta"));
    expect(screen.queryByTestId("sync-result")).toBeNull();
  });

  it("case 7b: a non-2xx sync shows the envelope message and renders no counts", async () => {
    stubFetch(
      routed({ rows: [], total: 0 }, (url, init) =>
        methodOf(init) === "POST" && String(url) === SYNC
          ? errResponse(503, "GitHub issue sync is not configured")
          : undefined,
      ),
    );

    render(<PublicIssuesTab />);
    await screen.findByTestId("public-issue-total");
    fireEvent.click(screen.getByRole("button", { name: "Sync now" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("GitHub issue sync is not configured"),
    );
    expect(screen.queryByTestId("sync-result")).toBeNull();
  });

  it("case 8: the filter select and ref search put visibility and ref on the list request", async () => {
    const fetchMock = stubFetch(routed({ rows: [], total: 0 }));

    render(<PublicIssuesTab />);
    await waitFor(() => expect(listGets(fetchMock)).toHaveLength(1));

    fireEvent.change(screen.getByLabelText("Visibility"), { target: { value: "held_filter" } });
    await waitFor(() =>
      expect(listGets(fetchMock).some((url) => url.includes("visibility=held_filter"))).toBe(true),
    );

    fireEvent.change(screen.getByLabelText("Reference"), { target: { value: "E-12" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() => {
      const urls = listGets(fetchMock);
      const last = urls[urls.length - 1] ?? "";
      expect(last).toContain("visibility=held_filter");
      expect(last).toContain("ref=E-12");
    });
  });

  it("case 9: after a 200 list the real terms and sources panels mount and fetch", async () => {
    const fetchMock = stubFetch(
      routed({ rows: [], total: 0 }),
    );

    render(<PublicIssuesTab />);
    await screen.findByTestId("public-issue-total");

    await waitFor(() => {
      const paths = fetchMock.mock.calls.map(([url]) => pathOf(String(url)));
      expect(paths).toContain(TERMS);
      expect(paths).toContain(SOURCES);
    });
  });
});

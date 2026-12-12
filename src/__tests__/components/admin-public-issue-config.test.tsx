// @vitest-environment jsdom
/**
 * Component tests for the EBATT-951 Sprint 5 operator panels (SPEC §4.8, A1, A5).
 * Covers spec cases 1-8 plus two claim ↔ effect cases: A1 read-only identity on an
 * existing source (case 9) and a refused save never claiming success (case 10).
 * `fetch` is stubbed and routed on URL + method; no server module is imported.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import PublicIssueTerms from "@/components/admin/PublicIssueTerms";
import PublicIssueSources from "@/components/admin/PublicIssueSources";

const TERMS = "/api/v1/admin/public-issues/terms";
const SOURCES = "/api/v1/admin/public-issues/sources";
const OPERATOR_ONLY = "This tab is limited to platform operator staff.";
const NEXT_SYNC_NOTE =
  "A term change applies at the next sync. Sync now re-reads every issue.";
const SECURITY_LABEL = "The open issues have been labelled for security";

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

function stubFetch(handler: Handler): ReturnType<typeof vi.fn> {
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  );
  vi.stubGlobal("fetch", mock);
  return mock;
}

const methodOf = (init?: RequestInit): string => init?.method ?? "GET";
const bodyOf = (init?: RequestInit): Record<string, unknown> =>
  JSON.parse(String(init?.body));

const heldSource = {
  source: "gitlab",
  owner: "acme",
  repo: "gizmos",
  prefix: "ACME2",
  notice_live_at: null,
  backlog_released: 0,
  last_synced_at: null,
};

const releasedSource = {
  source: "github",
  owner: "acme",
  repo: "widgets",
  prefix: "ACME",
  notice_live_at: "2026-03-04T00:00:00.000Z",
  backlog_released: 1,
  last_synced_at: null,
};

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("PublicIssueTerms", () => {
  it("case 1: renders every term with its kind and the next-sync note", async () => {
    stubFetch(() =>
      okResponse({
        terms: [
          { term: "Acme", kind: "name" },
          { term: "Widget", kind: "abuse" },
        ],
      }),
    );

    render(<PublicIssueTerms />);

    await waitFor(() => expect(screen.getByText("Acme")).toBeInTheDocument());
    expect(screen.getByText("Widget")).toBeInTheDocument();
    expect(screen.getByText("abuse", { selector: "td" })).toBeInTheDocument();
    expect(screen.getByText(NEXT_SYNC_NOTE)).toBeInTheDocument();
  });

  it("case 2: adding POSTs the trimmed term and kind, then re-fetches", async () => {
    const list = [{ term: "Acme", kind: "abuse" }];
    const fetchMock = stubFetch((url, init) => {
      if (methodOf(init) === "POST" && url === TERMS) return okResponse(list[0]);
      return okResponse({ terms: list });
    });

    render(<PublicIssueTerms />);
    await waitFor(() => expect(screen.getByText(NEXT_SYNC_NOTE)).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Term"), { target: { value: "  Acme  " } });
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "abuse" } });
    fireEvent.click(screen.getByRole("button", { name: "Add term" }));

    await waitFor(() => {
      const post = fetchMock.mock.calls.find(
        ([url, init]) => String(url) === TERMS && methodOf(init) === "POST",
      );
      expect(post).toBeDefined();
      expect(bodyOf(post![1])).toEqual({ term: "Acme", kind: "abuse" });
    });
    await waitFor(() => {
      const gets = fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === TERMS && methodOf(init) === "GET",
      );
      expect(gets.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("case 2: removing a row DELETEs the encoded term and re-fetches", async () => {
    const fetchMock = stubFetch((url, init) => {
      if (methodOf(init) === "DELETE") return okResponse({ removed: true });
      return okResponse({ terms: [{ term: "Acme Co", kind: "name" }] });
    });

    render(<PublicIssueTerms />);
    await waitFor(() => expect(screen.getByLabelText("Remove Acme Co")).toBeInTheDocument());

    fireEvent.click(screen.getByLabelText("Remove Acme Co"));

    await waitFor(() => {
      const del = fetchMock.mock.calls.find(([, init]) => methodOf(init) === "DELETE");
      expect(del).toBeDefined();
      expect(String(del![0])).toBe(`${TERMS}?term=Acme%20Co`);
    });
  });

  it("case 3: a 403 renders the operator-only sentence and no form", async () => {
    stubFetch(() => errResponse(403, "Forbidden"));

    render(<PublicIssueTerms />);

    await waitFor(() => expect(screen.getByText(OPERATOR_ONLY)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Add term" })).toBeNull();
  });
});

describe("PublicIssueSources", () => {
  it("case 4: renders source, owner, repo, prefix, the date part and backlog state", async () => {
    stubFetch(() => okResponse({ sources: [releasedSource, heldSource] }));

    render(<PublicIssueSources />);

    await waitFor(() => expect(screen.getByText("github")).toBeInTheDocument());
    expect(screen.getByText("gitlab")).toBeInTheDocument();
    expect(screen.getAllByText("acme").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("widgets")).toBeInTheDocument();
    expect(screen.getByText("ACME2")).toBeInTheDocument();
    expect(screen.getByText("2026-03-04")).toBeInTheDocument();
    expect(screen.getByText("Released")).toBeInTheDocument();
    expect(screen.getByText("Held")).toBeInTheDocument();
  });

  it("case 5: Release backlog stays disabled until the exact security tick", async () => {
    stubFetch(() => okResponse({ sources: [heldSource] }));

    render(<PublicIssueSources />);

    const release = await screen.findByRole("button", { name: "Release backlog" });
    expect(release).toBeDisabled();

    fireEvent.click(screen.getByLabelText(SECURITY_LABEL));

    expect(screen.getByRole("button", { name: "Release backlog" })).toBeEnabled();
  });

  it("case 6: release PUTs the row's current values plus both flags and re-fetches", async () => {
    const fetchMock = stubFetch((url, init) =>
      methodOf(init) === "PUT" ? okResponse({ saved: true }) : okResponse({ sources: [heldSource] }),
    );

    render(<PublicIssueSources />);
    await waitFor(() => expect(screen.getByText("gitlab")).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText(SECURITY_LABEL));
    fireEvent.click(screen.getByRole("button", { name: "Release backlog" }));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => methodOf(init) === "PUT");
      expect(put).toBeDefined();
      expect(bodyOf(put![1])).toEqual({
        source: "gitlab",
        owner: "acme",
        repo: "gizmos",
        prefix: "ACME2",
        noticeLiveAt: null,
        releaseBacklog: true,
        securityLabelled: true,
      });
    });
    await waitFor(() => {
      const gets = fetchMock.mock.calls.filter(
        ([url, init]) => String(url) === SOURCES && methodOf(init) === "GET",
      );
      expect(gets.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("case 7: a new source saves with noticeLiveAt null when the date is empty", async () => {
    const fetchMock = stubFetch((url, init) =>
      methodOf(init) === "PUT" ? okResponse({ saved: true }) : okResponse({ sources: [] }),
    );

    render(<PublicIssueSources />);
    await waitFor(() => expect(screen.getByText("No sources")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "github" } });
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "acme" } });
    fireEvent.change(screen.getByLabelText("Repo"), { target: { value: "widgets" } });
    fireEvent.change(screen.getByLabelText("Prefix"), { target: { value: "ACME" } });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => methodOf(init) === "PUT");
      expect(put).toBeDefined();
      expect(bodyOf(put![1])).toEqual({
        source: "github",
        owner: "acme",
        repo: "widgets",
        prefix: "ACME",
        noticeLiveAt: null,
      });
    });
  });

  it("case 7 (A5): a set date is sent as exactly YYYY-MM-DDT00:00:00.000Z", async () => {
    const fetchMock = stubFetch((url, init) =>
      methodOf(init) === "PUT" ? okResponse({ saved: true }) : okResponse({ sources: [] }),
    );

    render(<PublicIssueSources />);
    await waitFor(() => expect(screen.getByText("No sources")).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText("Source"), { target: { value: "github" } });
    fireEvent.change(screen.getByLabelText("Owner"), { target: { value: "acme" } });
    fireEvent.change(screen.getByLabelText("Repo"), { target: { value: "widgets" } });
    fireEvent.change(screen.getByLabelText("Prefix"), { target: { value: "ACME" } });
    fireEvent.change(screen.getByLabelText("Notice live date"), {
      target: { value: "2026-01-02" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => methodOf(init) === "PUT");
      expect(put).toBeDefined();
      expect(bodyOf(put![1]).noticeLiveAt).toBe("2026-01-02T00:00:00.000Z");
    });
  });

  it("case 8: a 403 renders the operator-only sentence and no form", async () => {
    stubFetch(() => errResponse(403, "Forbidden"));

    render(<PublicIssueSources />);

    await waitFor(() => expect(screen.getByText(OPERATOR_ONLY)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Save source" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Release backlog" })).toBeNull();
  });

  it("case 9 (A1): editing freezes the identity and the PUT keeps it unchanged", async () => {
    const fetchMock = stubFetch((url, init) =>
      methodOf(init) === "PUT" ? okResponse({ saved: true }) : okResponse({ sources: [heldSource] }),
    );

    render(<PublicIssueSources />);
    await waitFor(() => expect(screen.getByText("gitlab")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    for (const label of ["Source", "Owner", "Repo", "Prefix"]) {
      expect(screen.getByLabelText(label)).toHaveAttribute("readonly");
    }
    expect(
      screen.getByText("Owner, repo and prefix are fixed after a source is created."),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Notice live date"), {
      target: { value: "2026-05-06" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));

    await waitFor(() => {
      const put = fetchMock.mock.calls.find(([, init]) => methodOf(init) === "PUT");
      expect(put).toBeDefined();
      expect(bodyOf(put![1])).toMatchObject({
        source: "gitlab",
        owner: "acme",
        repo: "gizmos",
        prefix: "ACME2",
        noticeLiveAt: "2026-05-06T00:00:00.000Z",
      });
    });
  });

  it("case 10: a 409 shows the envelope message, keeps the form, and never claims a save", async () => {
    const message = "A source's owner, repo and prefix are fixed after creation";
    stubFetch((url, init) =>
      methodOf(init) === "PUT" ? errResponse(409, message) : okResponse({ sources: [heldSource] }),
    );

    render(<PublicIssueSources />);
    await waitFor(() => expect(screen.getByText("gitlab")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save source" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);
    expect((screen.getByLabelText("Source") as HTMLInputElement).value).toBe("gitlab");
    expect(screen.queryByText(/saved/i)).toBeNull();
  });
});

/**
 * EBATT-934 Sprint 1 — the typed GitHub issues reader (SPEC §4.1, cases 1–9), with the operator
 * amendments: A4 (`MAX_PAGES` 200, so case 9 stops after exactly 200 requests) and A5 (the line
 * cap does not change behaviour). Fetch is injected; no test touches global fetch or the network.
 * All fixture values are invented.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_GITHUB_API_BASE,
  descriptionSection,
  readGitHubIssues,
  type GitHubReadConfig,
  type GitHubSourceRef,
} from "@/lib/public-issues/github-read";

const TOKEN = "test-token";
const SOURCE: GitHubSourceRef = { owner: "acme", repo: "widgets", since: null };
const FIRST_URL = `${DEFAULT_GITHUB_API_BASE}/repos/acme/widgets/issues?state=all&per_page=100`;

interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

function scriptedFetch(responses: Response[]): {
  fetchImpl: typeof fetch;
  calls: FetchCall[];
} {
  const calls: FetchCall[] = [];
  let index = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    const response = responses[index];
    index += 1;
    if (response === undefined) throw new Error(`unexpected fetch call ${calls.length}`);
    return response;
  }) as typeof fetch;
  return { fetchImpl, calls };
}

function jsonResponse(
  payload: unknown,
  headers: Record<string, string> = {},
  status = 200,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function config(fetchImpl: typeof fetch, overrides: Partial<GitHubReadConfig> = {}): GitHubReadConfig {
  return { token: TOKEN, fetchImpl, ...overrides };
}

function issue(number: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number,
    title: `Issue ${number}`,
    body: null,
    state: "open",
    state_reason: null,
    labels: [],
    created_at: "2026-01-01T00:00:00Z",
    closed_at: null,
    ...extra,
  };
}

describe("EBATT-934 github-read", () => {
  it("1: builds the documented first request, trims the base and rejects an invalid base", async () => {
    const first = scriptedFetch([jsonResponse([])]);
    const result = await readGitHubIssues(SOURCE, config(first.fetchImpl));
    expect(result).toEqual({ ok: true, issues: [], skipped: 0 });
    expect(first.calls).toHaveLength(1);
    expect(first.calls[0].url).toBe(FIRST_URL);
    const headers = first.calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers.Accept).toBe("application/vnd.github+json");
    expect(headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(headers["User-Agent"]).not.toBe("");
    expect(new URL(first.calls[0].url).searchParams.has("since")).toBe(false);

    const withSince = scriptedFetch([jsonResponse([])]);
    await readGitHubIssues({ ...SOURCE, since: "2026-02-01T00:00:00Z" }, config(withSince.fetchImpl));
    expect(withSince.calls[0].url).toBe(`${FIRST_URL}&since=2026-02-01T00%3A00%3A00Z`);

    const trailing = scriptedFetch([jsonResponse([])]);
    await readGitHubIssues(SOURCE, config(trailing.fetchImpl, { apiBase: "https://api.github.com/" }));
    expect(trailing.calls[0].url).toBe(FIRST_URL);

    const blank = scriptedFetch([jsonResponse([])]);
    await readGitHubIssues(SOURCE, config(blank.fetchImpl, { apiBase: "   " }));
    expect(blank.calls[0].url).toBe(FIRST_URL);

    const invalid = scriptedFetch([]);
    const invalidResult = await readGitHubIssues(
      SOURCE,
      config(invalid.fetchImpl, { apiBase: "not a url" }),
    );
    expect(invalidResult).toEqual({ ok: false, reason: "invalid_base" });
    expect(invalid.calls).toHaveLength(0);
  });

  it("2: follows Link pagination and requests the second URL exactly once", async () => {
    const nextUrl = `${DEFAULT_GITHUB_API_BASE}/repositories/1/issues?state=all&per_page=100&page=2`;
    const fetchState = scriptedFetch([
      jsonResponse([issue(1)], { link: `<${nextUrl}>; rel="next"` }),
      jsonResponse([issue(2)]),
    ]);
    const result = await readGitHubIssues(SOURCE, config(fetchState.fetchImpl));
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.issues.map((entry) => entry.number)).toEqual([1, 2]);
    expect(result.skipped).toBe(0);
    expect(fetchState.calls).toHaveLength(2);
    expect(fetchState.calls[1].url).toBe(nextUrl);
  });

  it("3: skips pull requests and counts each one", async () => {
    const mixed = scriptedFetch([
      jsonResponse([{ ...issue(10), pull_request: null }, issue(11)]),
    ]);
    const mixedResult = await readGitHubIssues(SOURCE, config(mixed.fetchImpl));
    if (!mixedResult.ok) throw new Error(`expected ok, got ${mixedResult.reason}`);
    expect(mixedResult.issues.map((entry) => entry.number)).toEqual([11]);
    expect(mixedResult.skipped).toBe(1);

    const onlyPullRequests = scriptedFetch([
      jsonResponse([
        { ...issue(12), pull_request: { url: "https://api.github.com/pulls/12" } },
        { ...issue(13), pull_request: null },
      ]),
    ]);
    const pullResult = await readGitHubIssues(SOURCE, config(onlyPullRequests.fetchImpl));
    if (!pullResult.ok) throw new Error(`expected ok, got ${pullResult.reason}`);
    expect(pullResult.issues).toEqual([]);
    expect(pullResult.skipped).toBe(2);
  });

  it("4: skips malformed entries and normalises labels, state_reason, body and closed_at", async () => {
    const fetchState = scriptedFetch([
      jsonResponse([
        { title: "no number", state: "open", created_at: "2026-01-01T00:00:00Z" },
        { number: 3, state: "open", created_at: "2026-01-01T00:00:00Z" },
        { number: 4, title: "no state", created_at: "2026-01-01T00:00:00Z" },
        { number: 5, title: "no created_at", state: "open" },
        {
          number: 7,
          title: "Seven",
          body: 42,
          state: "closed",
          state_reason: "mystery",
          labels: [{ name: "bug" }, "triage", { nested: true }],
          created_at: "2026-01-01T00:00:00Z",
          closed_at: null,
        },
        {
          number: 8,
          title: "Eight",
          body: null,
          state: "open",
          state_reason: "completed",
          labels: [],
          created_at: "2026-01-01T00:00:00Z",
          closed_at: "2026-02-02T00:00:00Z",
        },
      ]),
    ]);
    const result = await readGitHubIssues(SOURCE, config(fetchState.fetchImpl));
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.skipped).toBe(4);
    expect(result.issues).toHaveLength(2);

    const [seven, eight] = result.issues;
    expect(seven.labels).toEqual(["bug", "triage"]);
    expect(seven.stateReason).toBeNull();
    expect(seven.body).toBeNull();
    expect(seven.description).toBeNull();
    expect(seven.closedAt).toBeNull();
    expect(eight.stateReason).toBe("completed");
    expect(eight.closedAt).toBe("2026-02-02T00:00:00Z");
  });

  it("5: returns typed failures for 401, 500, a throwing fetch and a bad payload", async () => {
    const unauthorized = scriptedFetch([jsonResponse({}, {}, 401)]);
    expect(await readGitHubIssues(SOURCE, config(unauthorized.fetchImpl))).toEqual({
      ok: false,
      reason: "unauthorized",
      status: 401,
    });

    const serverError = scriptedFetch([jsonResponse({}, {}, 500)]);
    expect(await readGitHubIssues(SOURCE, config(serverError.fetchImpl))).toEqual({
      ok: false,
      reason: "http_error",
      status: 500,
    });

    const throwing = (async (): Promise<Response> => {
      throw new Error("transport down");
    }) as typeof fetch;
    expect(await readGitHubIssues(SOURCE, config(throwing))).toEqual({
      ok: false,
      reason: "network",
    });

    const nonJson = scriptedFetch([new Response("not json", { status: 200 })]);
    expect(await readGitHubIssues(SOURCE, config(nonJson.fetchImpl))).toEqual({
      ok: false,
      reason: "http_error",
      status: 200,
    });

    const nonArray = scriptedFetch([jsonResponse({ message: "not a list" })]);
    expect(await readGitHubIssues(SOURCE, config(nonArray.fetchImpl))).toEqual({
      ok: false,
      reason: "http_error",
      status: 200,
    });
  });

  it("6: treats a null or blank token as not configured and never fetches", async () => {
    const nullToken = scriptedFetch([]);
    expect(await readGitHubIssues(SOURCE, { token: null, fetchImpl: nullToken.fetchImpl })).toEqual({
      ok: false,
      reason: "not_configured",
    });
    expect(nullToken.calls).toHaveLength(0);

    const blankToken = scriptedFetch([]);
    expect(await readGitHubIssues(SOURCE, { token: "   ", fetchImpl: blankToken.fetchImpl })).toEqual({
      ok: false,
      reason: "not_configured",
    });
    expect(blankToken.calls).toHaveLength(0);
  });

  it("7: rejects a Link rel=next on another origin without a second request", async () => {
    const fetchState = scriptedFetch([
      jsonResponse([issue(1)], {
        link: '<https://evil.example.test/repos/acme/widgets/issues?page=2>; rel="next"',
      }),
    ]);
    expect(await readGitHubIssues(SOURCE, config(fetchState.fetchImpl))).toEqual({
      ok: false,
      reason: "foreign_link",
    });
    expect(fetchState.calls).toHaveLength(1);
  });

  it("8: returns only the A7 Description section, never the metadata, screenshot or footer", () => {
    const section = "The save button does nothing.";
    const body = [
      "| Field | Value |",
      "|-------|-------|",
      "| Type | bug |",
      "| Priority | high |",
      "| Category | ui |",
      "| Page | /design-studio/workbench |",
      "| Reporter | jane.doe@example.test |",
      "| User Agent | test-agent |",
      "",
      "## Description",
      "",
      section,
      "",
      "## Screenshot",
      "",
      "[Screenshot (admins only)](https://example.test/shot.png)",
      "",
      "---",
      "*Submitted via in-app feedback widget*",
    ].join("\n");

    expect(descriptionSection(body)).toBe(section);
    expect(descriptionSection(body.replace(/\n/g, "\r\n"))).toBe(section);
    expect(descriptionSection(null)).toBeNull();
    expect(descriptionSection("no heading here")).toBeNull();
    expect(descriptionSection("## Description\n\n## Screenshot\n\nnope")).toBeNull();

    const extracted = descriptionSection(body) ?? "";
    expect(extracted).not.toContain("jane.doe@example.test");
    expect(extracted).not.toContain("/design-studio/workbench");
    expect(extracted).not.toContain("## Screenshot");
    expect(extracted).not.toContain("Submitted via in-app feedback widget");
  });

  it("9: stops a runaway source with too_many_pages after exactly 200 requests", async () => {
    const nextUrl = `${DEFAULT_GITHUB_API_BASE}/repositories/1/issues?state=all&per_page=100&page=2`;
    let calls = 0;
    const fetchImpl = (async (): Promise<Response> => {
      calls += 1;
      return jsonResponse([], { link: `<${nextUrl}>; rel="next"` });
    }) as typeof fetch;
    expect(await readGitHubIssues(SOURCE, config(fetchImpl))).toEqual({
      ok: false,
      reason: "too_many_pages",
    });
    expect(calls).toBe(200);
  });

  it("10: skips a type:testimonial notice in string and {name} label form beside a pull request", async () => {
    const fetchState = scriptedFetch([
      jsonResponse([
        { ...issue(20), pull_request: null },
        issue(21, { labels: ["type:testimonial"] }),
        issue(22, { labels: [{ name: "type:testimonial" }] }),
        issue(23, { labels: ["bug"] }),
      ]),
    ]);
    const result = await readGitHubIssues(SOURCE, config(fetchState.fetchImpl));
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.issues.map((entry) => entry.number)).toEqual([23]);
    expect(result.skipped).toBe(3);
  });
});


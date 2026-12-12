/**
 * EBATT-861: the GitHub issue body carries an admin-only link, never an embedded
 * image or a public `r2.dev` host.
 *
 * `globalThis.fetch` is the only boundary; every case spies on it (the pattern of
 * src/__tests__/quotes/vendor-notify.test.ts), so no case can reach the network.
 * Proves the issue body's screenshot section shape and that the metadata table,
 * title and labels are unchanged. Does NOT prove the route wiring or real delivery.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { createGitHubIssue, resolveFeedbackRepository } from "@/lib/feedback/github-client";
import type { FeedbackSubmission } from "@/lib/feedback/schemas";

vi.mock("server-only", () => ({}));

const FEEDBACK_ID = "0123456789abcdef01234567";
const ADMIN_URL = `https://ebatt.ai/api/v1/admin/feedback/screenshots/${FEEDBACK_ID}`;
const ISSUES_URL = "https://api.github.com/repos/ebatt-ai/ebatt-feedback/issues";

const SUBMISSION: FeedbackSubmission = {
  type: "bug",
  title: "Calculator shows wrong result",
  description: "When I enter a 48 V system voltage, the capacity calculation returns NaN.",
  priority: "high",
  category: "calculator",
  pageUrl: "https://ebatt.ai/tools/ieee485",
  userAgent: "Mozilla/5.0 Test",
  publicNoticeAccepted: true,
};

interface SentIssue {
  url: string;
  title: string;
  body: string;
  labels: string[];
}

function stubFetch(): MockInstance<typeof globalThis.fetch> {
  const spy = vi.spyOn(globalThis, "fetch");
  // A case that overruns must fail here, never reach the real network.
  spy.mockRejectedValue(new Error("unplanned fetch"));
  spy.mockResolvedValueOnce(
    new Response(
      JSON.stringify({ number: 1, html_url: "https://github.com/ebatt-ai/ebatt/issues/1" }),
      { status: 200 },
    ),
  );
  return spy;
}

function sentIssue(spy: MockInstance<typeof globalThis.fetch>): SentIssue {
  const [input, init] = spy.mock.calls[0];
  const request = init as RequestInit;
  return {
    url: String(input),
    ...(JSON.parse(String(request.body)) as { title: string; body: string; labels: string[] }),
  };
}

describe("createGitHubIssue (EBATT-861)", () => {
  beforeEach(() => {
    vi.stubEnv("GITHUB_PAT", "test-pat");
    vi.stubEnv("GITHUB_FEEDBACK_OWNER", "ebatt-ai");
    vi.stubEnv("GITHUB_FEEDBACK_REPO", "ebatt-feedback");
    vi.stubEnv("GITHUB_API_BASE", "");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("links to the admin route, with no image tag and no r2.dev host", async () => {
    const spy = stubFetch();

    const result = await createGitHubIssue(SUBMISSION, "test@ebatt.ai", ADMIN_URL);

    expect(result.success).toBe(true);
    const issue = sentIssue(spy);
    expect(issue.url).toBe(ISSUES_URL);
    expect(issue.body).toContain(`[Screenshot (admins only)](${ADMIN_URL})`);
    expect(issue.body).not.toContain("![screenshot]");
    expect(issue.body).not.toContain("r2.dev");
  });

  it("omits the Screenshot section when there is no screenshot URL", async () => {
    const spy = stubFetch();

    const result = await createGitHubIssue(SUBMISSION, "test@ebatt.ai");

    expect(result.success).toBe(true);
    const issue = sentIssue(spy);
    expect(issue.body).not.toContain("## Screenshot");
    expect(issue.body).not.toContain("Screenshot (admins only)");
  });

  it("keeps the metadata table, title and labels unchanged", async () => {
    const spy = stubFetch();

    await createGitHubIssue(SUBMISSION, "test@ebatt.ai", ADMIN_URL);

    const issue = sentIssue(spy);
    expect(issue.title).toBe("[bug] Calculator shows wrong result");
    expect(issue.labels).toEqual([
      "type:bug",
      "priority:high",
      "category:calculator",
      "source:in-app",
    ]);
    expect(issue.body).toContain("| Field | Value |");
    expect(issue.body).toContain("| Reporter | test@ebatt.ai |");
    expect(issue.body).toContain("## Description");
    expect(issue.body).toContain("## Screenshot");
  });

  // EBATT-918 T2.5: with the repository env var unset, the fallback is ebatt-feedback.
  it("defaults to the ebatt-feedback repository when GITHUB_FEEDBACK_REPO is unset", async () => {
    delete process.env.GITHUB_FEEDBACK_REPO;
    const spy = stubFetch();

    const result = await createGitHubIssue(SUBMISSION, "test@ebatt.ai");

    expect(result.success).toBe(true);
    expect(sentIssue(spy).url).toBe(ISSUES_URL);
  });

  // EBATT-969 Sprint 1 case 1: one resolver, the client's default and override values.
  it("resolves the feedback repository from env, defaulting both halves", () => {
    delete process.env.GITHUB_FEEDBACK_OWNER;
    delete process.env.GITHUB_FEEDBACK_REPO;
    expect(resolveFeedbackRepository()).toEqual({ owner: "ebatt-ai", repo: "ebatt-feedback" });

    vi.stubEnv("GITHUB_FEEDBACK_OWNER", "owner-fixture");
    vi.stubEnv("GITHUB_FEEDBACK_REPO", "repo-fixture");
    expect(resolveFeedbackRepository()).toEqual({ owner: "owner-fixture", repo: "repo-fixture" });
  });

  // EBATT-969 Sprint 1 case 2 (A8): GITHUB_API_BASE default, trailing-slash trim, blank, invalid.
  it("posts to the default API base when GITHUB_API_BASE is unset or blank", async () => {
    delete process.env.GITHUB_API_BASE;
    let spy = stubFetch();
    await createGitHubIssue(SUBMISSION, "test@ebatt.ai");
    expect(sentIssue(spy).url).toBe(ISSUES_URL);

    spy = stubFetch();
    vi.stubEnv("GITHUB_API_BASE", "   ");
    await createGitHubIssue(SUBMISSION, "test@ebatt.ai");
    expect(sentIssue(spy).url).toBe(ISSUES_URL);
  });

  it("posts to GITHUB_API_BASE with trailing slashes trimmed", async () => {
    vi.stubEnv("GITHUB_API_BASE", "https://github.example.test/api///");
    const spy = stubFetch();

    const result = await createGitHubIssue(SUBMISSION, "test@ebatt.ai");

    expect(result.success).toBe(true);
    expect(sentIssue(spy).url).toBe(
      "https://github.example.test/api/repos/ebatt-ai/ebatt-feedback/issues",
    );
  });

  it("fails without fetching when GITHUB_API_BASE is not a URL", async () => {
    vi.stubEnv("GITHUB_API_BASE", "not a url");
    const spy = vi.spyOn(globalThis, "fetch");
    spy.mockRejectedValue(new Error("unplanned fetch"));

    const result = await createGitHubIssue(SUBMISSION, "test@ebatt.ai");

    expect(result).toEqual({ success: false, error: "Exception: invalid GITHUB_API_BASE" });
    expect(spy).not.toHaveBeenCalled();
  });
});

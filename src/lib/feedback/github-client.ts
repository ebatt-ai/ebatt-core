/**
 * GitHub Issues client for feedback submissions.
 * Uses raw fetch with a fine-grained PAT (server-side only).
 */
import "server-only";
import type { FeedbackSubmission } from "./schemas";

const GITHUB_API = "https://api.github.com";

/** The repository an in-app issue lands in; the feedback route matches the public source row on it. */
export function resolveFeedbackRepository(): { owner: string; repo: string } {
  return {
    owner: process.env.GITHUB_FEEDBACK_OWNER ?? "ebatt-ai",
    repo: process.env.GITHUB_FEEDBACK_REPO ?? "ebatt-feedback",
  };
}

/**
 * GITHUB_API_BASE (F05's variable) with the unchanged default. A8: blank means the default, and
 * an invalid value throws here; createGitHubIssue's catch turns that into its existing failure.
 */
function resolveGitHubApiBase(): string {
  const base = (process.env.GITHUB_API_BASE?.trim() || GITHUB_API).replace(/\/+$/, "");
  try {
    new URL(base);
  } catch {
    throw new Error("invalid GITHUB_API_BASE");
  }
  return base;
}

interface GitHubIssueResult {
  success: boolean;
  issueNumber?: number;
  issueUrl?: string;
  error?: string;
}

/** Build markdown body with metadata table + description. */
function buildIssueBody(
  data: FeedbackSubmission,
  userEmail: string,
  screenshotUrl?: string,
): string {
  const lines: string[] = [
    `| Field | Value |`,
    `|-------|-------|`,
    `| Type | ${data.type} |`,
    `| Priority | ${data.priority} |`,
    `| Category | ${data.category} |`,
    `| Page | ${data.pageUrl} |`,
    `| Reporter | ${userEmail} |`,
    `| User Agent | ${data.userAgent ?? "N/A"} |`,
    ``,
    `## Description`,
    ``,
    data.description,
  ];

  if (screenshotUrl) {
    lines.push(``, `## Screenshot`, ``, `[Screenshot (admins only)](${screenshotUrl})`);
  }

  lines.push(``, `---`, `*Submitted via in-app feedback widget*`);
  return lines.join("\n");
}

/** Build label array from feedback data. */
export function buildLabels(data: FeedbackSubmission): string[] {
  return [
    `type:${data.type}`,
    `priority:${data.priority}`,
    `category:${data.category}`,
    "source:in-app",
  ];
}

/** Create a GitHub Issue from feedback data. */
export async function createGitHubIssue(
  data: FeedbackSubmission,
  userEmail: string,
  screenshotUrl?: string,
): Promise<GitHubIssueResult> {
  try {
    const pat = process.env.GITHUB_PAT;
    if (!pat) {
      return { success: false, error: "GITHUB_PAT not configured" };
    }

    const { owner, repo } = resolveFeedbackRepository();
    const apiBase = resolveGitHubApiBase();

    const body = buildIssueBody(data, userEmail, screenshotUrl);
    const labels = buildLabels(data);
    const title = `[${data.type}] ${data.title}`;

    const res = await fetch(`${apiBase}/repos/${owner}/${repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pat}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "ebatt-ai-feedback/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ title, body, labels }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "unknown error");
      return { success: false, error: `GitHub API ${res.status}: ${text}` };
    }

    const result = (await res.json()) as { number: number; html_url: string };
    return {
      success: true,
      issueNumber: result.number,
      issueUrl: result.html_url,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, error: `Exception: ${msg}` };
  }
}

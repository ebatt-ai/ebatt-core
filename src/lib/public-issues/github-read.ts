/**
 * The GitHub issues reader (EBATT-934, F05; DESIGN §4). The nightly sweep and the operator sync
 * read through here; a page request never calls GitHub. The REST issues endpoint also returns
 * pull requests, so an entry carrying `pull_request` is skipped. No logging in this module: the
 * caller logs one line per source and never a title or body.
 */

export const DEFAULT_GITHUB_API_BASE = "https://api.github.com";
const PER_PAGE = 100;
const MAX_PAGES = 200;
const USER_AGENT = "ebatt-public-issues-sync/1.0";

/** One source's repository and watermark. */
export interface GitHubSourceRef {
  owner: string;
  repo: string;
  /** The source's last_synced_at (ISO 8601); null sends no `since`, for the first full load. */
  since: string | null;
}

export interface GitHubReadConfig {
  /** GITHUB_ISSUES_READ_TOKEN; null or blank is the typed not-configured result. */
  token: string | null;
  /** GITHUB_API_BASE; absent or blank means https://api.github.com. */
  apiBase?: string | null;
  /** Injected by tests; production uses the global fetch. */
  fetchImpl?: typeof fetch;
}

/** The fields F05 stores. The REST shape is wider; every other key is ignored. */
export interface GitHubIssue {
  number: number;
  title: string;
  /** The full issue body, for origin detection and the security keywords; never stored. */
  body: string | null;
  /** A7 (EBATT-921): the `## Description` section only; the only body text ever stored. */
  description: string | null;
  state: "open" | "closed";
  stateReason: "completed" | "not_planned" | "reopened" | null;
  labels: string[];
  openedAt: string;
  closedAt: string | null;
}

export type GitHubReadFailure =
  | "not_configured"
  | "unauthorized"
  | "http_error"
  | "network"
  | "foreign_link"
  | "too_many_pages"
  | "invalid_base";

export type GitHubReadResult =
  | { ok: true; issues: GitHubIssue[]; skipped: number }
  | { ok: false; reason: GitHubReadFailure; status?: number };

/** The `rel="next"` URL from one Link header, or null. */
export function nextPageUrl(header: string | null): string | null {
  if (header === null) return null;
  for (const part of header.split(",")) {
    const match = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part.trim());
    if (match !== null) return match[1];
  }
  return null;
}

/** A7 (EBATT-921): only the `## Description` section becomes public detail. */
export function descriptionSection(body: string | null): string | null {
  if (body === null) return null;
  const start = body.search(/^## Description[ \t]*\r?$/m);
  if (start === -1) return null;
  const rest = body.slice(start).replace(/^## Description[ \t]*\r?\n?/, "");
  const end = rest.search(/^## |^---[ \t]*$/m);
  const section = (end === -1 ? rest : rest.slice(0, end)).trim();
  return section === "" ? null : section;
}

function stateReasonOf(value: unknown): GitHubIssue["stateReason"] {
  return value === "completed" || value === "not_planned" || value === "reopened" ? value : null;
}

function labelsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names: string[] = [];
  for (const label of value) {
    if (typeof label === "string") names.push(label);
    else if (typeof label === "object" && label !== null && typeof (label as { name?: unknown }).name === "string") {
      names.push((label as { name: string }).name);
    }
  }
  return names;
}

/** One REST entry as a storeable issue, or null when the shape is not usable (the entry is skipped). */
export function parseIssue(value: unknown): GitHubIssue | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const number = record.number;
  const title = record.title;
  const state = record.state;
  const createdAt = record.created_at;
  if (typeof number !== "number" || !Number.isInteger(number)) return null;
  if (typeof title !== "string") return null;
  if (state !== "open" && state !== "closed") return null;
  if (typeof createdAt !== "string") return null;
  const body = typeof record.body === "string" ? record.body : null;
  return {
    number,
    title,
    body,
    description: descriptionSection(body),
    state,
    stateReason: stateReasonOf(record.state_reason),
    labels: labelsOf(record.labels),
    openedAt: createdAt,
    closedAt: typeof record.closed_at === "string" ? record.closed_at : null,
  };
}

type FetchPageResult =
  | { ok: true; entries: unknown[]; next: string | null }
  | { ok: false; reason: GitHubReadFailure; status?: number };

function firstPageUrl(base: string, source: GitHubSourceRef): URL {
  const url = new URL(
    `${base}/repos/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repo)}/issues`,
  );
  url.searchParams.set("state", "all");
  url.searchParams.set("per_page", String(PER_PAGE));
  if (source.since !== null && source.since !== "") url.searchParams.set("since", source.since);
  return url;
}

/** One page: fetch, auth and HTTP checks, JSON parse, and the next Link (A5: readGitHubIssues's loop stays short). */
async function fetchIssuePage(
  url: string,
  token: string,
  doFetch: typeof fetch,
): Promise<FetchPageResult> {
  let response: Response;
  try {
    response = await doFetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": USER_AGENT,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
  } catch {
    return { ok: false, reason: "network" };
  }
  if (response.status === 401) return { ok: false, reason: "unauthorized", status: 401 };
  if (!response.ok) return { ok: false, reason: "http_error", status: response.status };
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, reason: "http_error", status: response.status };
  }
  if (!Array.isArray(payload)) return { ok: false, reason: "http_error", status: response.status };
  return { ok: true, entries: payload, next: nextPageUrl(response.headers.get("link")) };
}

/** The label `github-notice.ts` sets; a testimonial notice is never a public issue (PRD C7). */
const TESTIMONIAL_NOTICE_LABEL = "type:testimonial";

/** True for a GitHub issue entry carrying the testimonial label, in either REST label shape. */
function isTestimonialNotice(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const labels = (value as { labels?: unknown }).labels;
  if (!Array.isArray(labels)) return false;
  return labels.some((label) =>
    label === TESTIMONIAL_NOTICE_LABEL ||
    (typeof label === "object" && label !== null &&
      (label as { name?: unknown }).name === TESTIMONIAL_NOTICE_LABEL));
}

function accountEntries(entries: unknown[], issues: GitHubIssue[]): number {
  let skipped = 0;
  for (const entry of entries) {
    if (typeof entry === "object" && entry !== null && "pull_request" in entry) {
      skipped += 1;
      continue;
    }
    if (isTestimonialNotice(entry)) {
      skipped += 1;
      continue;
    }
    const issue = parseIssue(entry);
    if (issue === null) {
      skipped += 1;
      continue;
    }
    issues.push(issue);
  }
  return skipped;
}

/** Every issue updated since `source.since` (or all of them), following Link pagination. */
export async function readGitHubIssues(
  source: GitHubSourceRef,
  config: GitHubReadConfig,
): Promise<GitHubReadResult> {
  const token = config.token?.trim() ?? "";
  if (token === "") return { ok: false, reason: "not_configured" };
  const base = (config.apiBase?.trim() || DEFAULT_GITHUB_API_BASE).replace(/\/+$/, "");
  let baseOrigin: string;
  try {
    baseOrigin = new URL(base).origin;
  } catch {
    return { ok: false, reason: "invalid_base" };
  }
  const doFetch = config.fetchImpl ?? fetch;
  const issues: GitHubIssue[] = [];
  let skipped = 0;
  let pageUrl = firstPageUrl(base, source).toString();
  for (let page = 0; ; page += 1) {
    if (page >= MAX_PAGES) return { ok: false, reason: "too_many_pages" };
    const result = await fetchIssuePage(pageUrl, token, doFetch);
    if (!result.ok) return result;
    skipped += accountEntries(result.entries, issues);
    if (result.next === null) return { ok: true, issues, skipped };
    let nextUrl: URL;
    try {
      nextUrl = new URL(result.next, pageUrl);
    } catch {
      return { ok: false, reason: "foreign_link" };
    }
    if (nextUrl.origin !== baseOrigin) return { ok: false, reason: "foreign_link" };
    pageUrl = nextUrl.toString();
  }
}

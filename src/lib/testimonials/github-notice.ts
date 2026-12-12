import "server-only";

/**
 * EBATT-966 (TM_S2) — the private GitHub notice that a testimonial is waiting (PRD C7). It carries
 * no words, name or email: only the first eight characters of the row id (in the title), a fixed
 * body that links to the admin console, and the `type:testimonial` label the public issue log
 * skips (src/lib/public-issues/github-read.ts). A failure is returned, never thrown.
 */
const GITHUB_API = "https://api.github.com";
const TESTIMONIAL_LABEL = "type:testimonial";
const NOTICE_BODY =
  "A testimonial is waiting under Testimonials in the admin console at https://ebatt.ai/admin-13. " +
  "Its words are kept there and not here, so a withdrawal removes them everywhere.";

export type NoticeFailure = "not_configured" | "http_error" | "exception";

export type NoticeResult =
  | { success: true; issueNumber: number }
  | { success: false; reason: NoticeFailure };

/** The PRD title: the first eight characters of the row id, never the words. */
export function testimonialNoticeTitle(id: string): string {
  return `Testimonial ${id.slice(0, 8)} awaiting review`;
}

/** Open the notice in GITHUB_FEEDBACK_OWNER/GITHUB_FEEDBACK_REPO; no PAT means no request. */
export async function openTestimonialNotice(id: string): Promise<NoticeResult> {
  const pat = process.env.GITHUB_PAT;
  if (!pat) return { success: false, reason: "not_configured" };
  const owner = process.env.GITHUB_FEEDBACK_OWNER ?? "ebatt-ai";
  const repo = process.env.GITHUB_FEEDBACK_REPO ?? "ebatt-feedback";
  try {
    const response = await fetch(`${GITHUB_API}/repos/${owner}/${repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${pat}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "ebatt-ai-testimonials/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({
        title: testimonialNoticeTitle(id),
        body: NOTICE_BODY,
        labels: [TESTIMONIAL_LABEL],
      }),
    });
    if (!response.ok) return { success: false, reason: "http_error" };
    const payload = (await response.json()) as { number?: unknown };
    if (typeof payload.number !== "number") return { success: false, reason: "http_error" };
    return { success: true, issueNumber: payload.number };
  } catch {
    return { success: false, reason: "exception" };
  }
}

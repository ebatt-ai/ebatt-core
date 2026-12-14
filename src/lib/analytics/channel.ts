export type Channel = "direct" | "internal" | "search" | "ai" | "social" | "referral";
export type DeviceType = "mobile" | "tablet" | "desktop";

const MAX_HOST_CHARS = 253;

/** Lowercase, strip one leading `www.` and one trailing dot. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase();
  if (h.startsWith("www.")) h = h.slice(4);
  if (h.endsWith(".")) h = h.slice(0, -1);
  return h;
}

/** Exact host or a dot-suffix. Inputs are already normalised by `sourceHost`/`normalizeHost`. */
function matchesHost(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** The referrer's host only, lowercased and `www.`-stripped; null for empty or unparseable input. */
export function sourceHost(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const value = raw.trim();
  if (value === "" || value.length > MAX_HOST_CHARS) return null;
  try {
    const url = new URL(value.includes("://") ? value : `https://${value}`);
    const host = normalizeHost(url.hostname);
    return host === "" ? null : host;
  } catch {
    return null;
  }
}

const SEARCH_HOSTS = [
  "bing.com",
  "duckduckgo.com",
  "search.yahoo.com",
  "yahoo.com",
  "search.brave.com",
  "brave.com",
  "ecosia.org",
  "yandex.ru",
  "yandex.com",
  "startpage.com",
  "qwant.com",
  "baidu.com",
] as const;

const AI_HOSTS = [
  "chatgpt.com",
  "chat.openai.com",
  "perplexity.ai",
  "claude.ai",
  "gemini.google.com",
  "copilot.microsoft.com",
  "grok.com",
  "poe.com",
  "phind.com",
] as const;

const SOCIAL_HOSTS = [
  "linkedin.com",
  "lnkd.in",
  "twitter.com",
  "x.com",
  "t.co",
  "facebook.com",
  "fb.com",
  "reddit.com",
  "redd.it",
  "news.ycombinator.com",
  "youtube.com",
  "youtu.be",
  "instagram.com",
  "threads.net",
  "mastodon.social",
  "bsky.app",
  "pinterest.com",
  "tiktok.com",
  "whatsapp.com",
  "telegram.org",
  "t.me",
] as const;

const AI_UA = /\b(chatgpt|claude|perplexity|copilot|gemini)\b/i;

/** `google.` + a dotted TLD: google.com, google.co.nz, google.com.au. */
function isGoogleHost(host: string): boolean {
  return /^google\.[a-z.]+$/.test(host);
}

function isSearchHost(host: string): boolean {
  return isGoogleHost(host) || SEARCH_HOSTS.some((d) => matchesHost(host, d));
}

/**
 * AI wins over search; then direct, internal, search, social, referral.
 * `source` is expected already normalised by `sourceHost`; `requestHost` is normalised here.
 */
export function channelFor(
  source: string | null,
  requestHost: string,
  userAgent: string | null,
): Channel {
  const ua = userAgent ?? "";
  const aiReferrer = source !== null && AI_HOSTS.some((d) => matchesHost(source, d));
  if (aiReferrer || AI_UA.test(ua)) return "ai";
  if (source === null) return "direct";
  if (source === normalizeHost(requestHost)) return "internal";
  if (isSearchHost(source)) return "search";
  if (SOCIAL_HOSTS.some((d) => matchesHost(source, d))) return "social";
  return "referral";
}

/** A null user agent is `desktop`; tablet is checked before mobile so Android-without-Mobile is a tablet. */
export function deviceType(userAgent: string | null): DeviceType {
  const ua = userAgent ?? "";
  if (/iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(ua)) return "tablet";
  if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|Opera Mini/i.test(ua)) return "mobile";
  return "desktop";
}

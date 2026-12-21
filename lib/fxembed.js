// FxEmbed v2 API client — FxTwitter (https://api.fxtwitter.com) and
// FxBluesky (https://api.fxbsky.app). Free, keyless JSON APIs; every
// response is an envelope { code, ... } whose `code` mirrors the HTTP
// status. Docs: https://docs.fxembed.com
//
// Endpoint reality check (2026-12, verified against the live instances):
// - FxTwitter: /2/status/{id}, /2/thread/{id}, /2/profile/{handle},
//   /2/profile/{handle}/statuses and /2/trends work. Keyword search
//   (/2/search, /2/search/users, /2/typeahead) is disabled upstream —
//   every call answers 503 "X/Twitter search is unavailable due to
//   current API limitations" — so this plugin never wires it up. The
//   fxApiBase config exists so a self-hosted instance that restores
//   search can be pointed at later.
// - FxBluesky: /2/profile and /2/trends work; /2/search is implemented
//   per spec but the public instance currently answers 500 (upstream
//   issue). Failures surface as ordinary engine/tool errors with the
//   usual cooldown/fallback behaviour.
//
// API bases are admin-set configuration (never model input), so custom
// self-hosted bases — including LAN/localhost instances — are accepted
// after a structural check only; the default bases are fixed public
// domains. The SSRF guard in ssrf.js still protects model-driven fetches.

const DEFAULT_TIMEOUT_MS = 20_000;
const FX_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 dsh-free-mini-search/0.3";

export const FXTWITTER_BASE = "https://api.fxtwitter.com";
export const FXBSKY_BASE = "https://api.fxbsky.app";

export class FxApiError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "FxApiError";
    this.code = Number(code) || 0;
  }
}

/** Structural validation of an API base: http(s), no embedded credentials. */
export function normalizeApiBase(raw, fallback) {
  const text = String(raw ?? "").trim() || String(fallback ?? "");
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`invalid API base URL: "${text}"`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`API base must be http(s): "${text}"`);
  }
  if (url.username || url.password) {
    throw new Error("API base must not embed credentials");
  }
  return url.toString().replace(/\/+$/, "");
}

// --- target parsing ---------------------------------------------------------

const TWITTER_HOST = /^(?:[a-z0-9-]+\.)*(?:x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/i;
// Profile-URL path segments that are never usernames.
const PATH_BLOCKLIST = new Set([
  "home", "search", "explore", "notifications", "messages", "settings",
  "hashtag", "intent", "share", "login", "signup", "compose", "i",
]);

/**
 * Parse an X/Twitter reference into a readable target:
 * - post URL (…/status/123, incl. /i/web/status/, tweet-fixing hosts)
 *   or a bare numeric post id → { kind: "status", id }
 * - @handle / bare handle / profile URL → { kind: "profile", handle }
 * Returns null when the input is neither.
 */
export function parseTwitterTarget(input) {
  const text = String(input ?? "").trim();
  if (!text) return null;
  if (/^\d{5,25}$/.test(text)) return { kind: "status", id: text };
  const bare = text.replace(/^@/, "");
  if (/^[A-Za-z0-9_]{1,15}$/.test(bare)) return { kind: "profile", handle: bare };
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!TWITTER_HOST.test(host)) return null;
  const statusMatch = url.pathname.match(/\/status(?:es)?\/(\d{5,25})/);
  if (statusMatch) return { kind: "status", id: statusMatch[1] };
  const handleMatch = url.pathname.match(/^\/@?([A-Za-z0-9_]{1,15})(?:\/|$)/);
  if (handleMatch && !PATH_BLOCKLIST.has(handleMatch[1].toLowerCase())) {
    return { kind: "profile", handle: handleMatch[1] };
  }
  return null;
}

// --- client -----------------------------------------------------------------

export function createFxClient({
  getBase,
  fallbackBase = FXTWITTER_BASE,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl,
} = {}) {
  const doFetch = typeof fetchImpl === "function" ? fetchImpl : (...args) => fetch(...args);
  return {
    /** GET `pathname?params` → parsed envelope. Throws FxApiError on HTTP or
     *  envelope-level errors (the envelope `code` mirrors the HTTP status). */
    async get(pathname, params = null, signal = null) {
      const base = normalizeApiBase(
        typeof getBase === "function" ? getBase() : getBase,
        fallbackBase,
      );
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(params ?? {})) {
        if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
      }
      const qs = query.toString();
      const url = `${base}${pathname}${qs ? `?${qs}` : ""}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onAbort = () => controller.abort();
      signal?.addEventListener?.("abort", onAbort, { once: true });
      let response;
      try {
        response = await doFetch(url, {
          headers: { accept: "application/json", "user-agent": FX_USER_AGENT },
          signal: controller.signal,
        });
      } catch (error) {
        if (signal?.aborted) throw error;
        if (controller.signal.aborted) {
          throw new Error(`FxEmbed request timed out after ${timeoutMs}ms`);
        }
        throw new Error(`connection error: ${error?.message ?? String(error)}`);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.("abort", onAbort);
      }
      const text = await response.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      const code = Number(json?.code) || response.status;
      if (response.status >= 400 || code >= 400) {
        const detail =
          String(json?.message ?? "").trim() ||
          text.slice(0, 160).trim() ||
          response.statusText ||
          "request failed";
        throw new FxApiError(`HTTP ${code} — ${detail}`, code);
      }
      if (!json || typeof json !== "object") {
        throw new FxApiError(`HTTP ${response.status} — invalid JSON response`, response.status);
      }
      return json;
    },
  };
}

// --- normalizers --------------------------------------------------------------

function formatNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Normalize an APITwitterStatus-shaped object (also used for Bluesky posts,
 *  whose search/timeline results share the FxTwitter status shape). */
export function normalizeTweet(status) {
  if (!status || typeof status !== "object") return null;
  const author = status.author && typeof status.author === "object" ? status.author : {};
  const out = {
    id: String(status.id ?? ""),
    url: String(status.url ?? ""),
    text: String(status.text ?? ""),
    author: {
      handle: String(author.screen_name ?? ""),
      name: String(author.name ?? ""),
    },
  };
  if (!out.id && !out.text) return null;
  if (typeof status.created_at === "string" && status.created_at) out.createdAt = status.created_at;
  if (typeof status.lang === "string" && status.lang) out.lang = status.lang;
  const stats = {};
  for (const key of ["replies", "reposts", "quotes", "likes", "views", "bookmarks"]) {
    const n = formatNumber(status[key]);
    if (n !== undefined) stats[key] = n;
  }
  if (Object.keys(stats).length > 0) out.stats = stats;
  const media = [];
  for (const photo of Array.isArray(status.media?.photos) ? status.media.photos : []) {
    if (photo && typeof photo.url === "string") media.push({ type: "photo", url: photo.url });
  }
  for (const video of Array.isArray(status.media?.videos) ? status.media.videos : []) {
    if (video && typeof video.url === "string") {
      media.push({
        type: "video",
        url: video.url,
        ...(typeof video.thumbnail_url === "string" ? { thumbnail: video.thumbnail_url } : {}),
      });
    }
  }
  const external = status.media?.external;
  if (external && typeof external.url === "string") {
    media.push({
      type: typeof external.type === "string" ? external.type : "external",
      url: external.url,
    });
  }
  if (media.length > 0) out.media = media;
  if (status.quote && typeof status.quote === "object") {
    const quote = normalizeTweet(status.quote);
    if (quote) {
      out.quote = {
        handle: quote.author.handle,
        text: quote.text.replace(/\s+/g, " ").slice(0, 280),
        url: quote.url,
      };
    }
  }
  if (
    status.replying_to &&
    typeof status.replying_to === "object" &&
    typeof status.replying_to.screen_name === "string"
  ) {
    out.replyingTo = status.replying_to.screen_name;
  }
  return out;
}

/** Normalize an APIUser-shaped profile object. */
export function normalizeProfile(user) {
  if (!user || typeof user !== "object") return null;
  const out = {
    handle: String(user.screen_name ?? ""),
    name: String(user.name ?? ""),
  };
  if (!out.handle) return null;
  const description = String(user.description ?? "").trim();
  if (description) out.bio = description;
  const location = String(user.location ?? "").trim();
  if (location) out.location = location;
  if (typeof user.url === "string" && user.url) out.url = user.url;
  for (const [key, field] of [
    ["followers", "followers"],
    ["following", "following"],
    ["posts", "statuses"],
  ]) {
    const n = formatNumber(user[field]);
    if (n !== undefined) out[key] = n;
  }
  if (typeof user.joined === "string" && user.joined) out.joined = user.joined;
  return out;
}

// --- renderers ----------------------------------------------------------------

function formatStatLine(tweet) {
  const stats = tweet.stats ?? {};
  const parts = [];
  if (stats.replies !== undefined) parts.push(`${stats.replies} replies`);
  if (stats.reposts !== undefined) parts.push(`${stats.reposts} reposts`);
  if (stats.likes !== undefined) parts.push(`${stats.likes} likes`);
  if (stats.views !== undefined) parts.push(`${stats.views} views`);
  return parts.join(" · ");
}

/** Render one normalized tweet as a compact plain-text block. */
export function renderTweet(tweet, { indent = "" } = {}) {
  if (!tweet) return "";
  const lines = [];
  const handle = tweet.author?.handle ? `@${tweet.author.handle}` : "unknown author";
  const name =
    tweet.author?.name && tweet.author.name !== tweet.author.handle
      ? ` (${tweet.author.name})`
      : "";
  lines.push(`${indent}${handle}${name}${tweet.createdAt ? ` — ${tweet.createdAt}` : ""}`);
  if (tweet.url) lines.push(`${indent}${tweet.url}`);
  const text = String(tweet.text ?? "").trim();
  for (const line of text.split("\n")) lines.push(`${indent}│ ${line}`);
  const statLine = formatStatLine(tweet);
  if (statLine) lines.push(`${indent}[${statLine}]`);
  for (const item of tweet.media ?? []) {
    lines.push(`${indent}[media: ${item.type} ${item.url}]`);
  }
  if (tweet.quote) {
    lines.push(
      `${indent}[quoting @${tweet.quote.handle}: ${String(tweet.quote.text ?? "").slice(0, 200)}]`,
    );
  }
  return lines.join("\n");
}

/** Render a profile block plus its recent posts. */
export function renderProfile(profile, recentTweets = []) {
  if (!profile) return "";
  const lines = [];
  lines.push(
    `Profile @${profile.handle}${profile.name && profile.name !== profile.handle ? ` (${profile.name})` : ""}`,
  );
  if (profile.url) lines.push(profile.url);
  if (profile.bio) lines.push(`Bio: ${profile.bio.replace(/\s+/g, " ").slice(0, 300)}`);
  if (profile.location) lines.push(`Location: ${profile.location}`);
  const counts = [];
  if (profile.followers !== undefined) counts.push(`${profile.followers} followers`);
  if (profile.following !== undefined) counts.push(`${profile.following} following`);
  if (profile.posts !== undefined) counts.push(`${profile.posts} posts`);
  if (counts.length > 0) lines.push(counts.join(" · "));
  if (profile.joined) lines.push(`Joined: ${profile.joined}`);
  if (recentTweets.length > 0) {
    lines.push("");
    lines.push(`Recent posts (${recentTweets.length}):`);
    recentTweets.forEach((tweet, index) => {
      const block = renderTweet(tweet);
      lines.push("");
      lines.push(
        block
          .split("\n")
          .map((line, i) => (i === 0 ? `${index + 1}. ${line}` : line))
          .join("\n"),
      );
    });
  }
  return lines.join("\n");
}

// --- Bluesky helpers ----------------------------------------------------------

/** Canonical bsky.app post URL for a search/timeline item (defensive: the
 *  public instance may or may not include `url`). */
export function blueskyPostUrl(item) {
  const url = typeof item?.url === "string" ? item.url.trim() : "";
  if (url && /^https?:\/\//i.test(url)) return url;
  const handle = item?.author?.screen_name;
  const rkey = item?.id;
  if (handle && rkey) {
    return `https://bsky.app/profile/${encodeURIComponent(String(handle))}/post/${encodeURIComponent(String(rkey))}`;
  }
  return "";
}

/** Map FxBluesky /2/search results (APITwitterStatus-shaped) to web-search
 *  sources { url, title, snippet }. */
export function blueskyResultsToSources(results, limit) {
  const out = [];
  for (const item of Array.isArray(results) ? results : []) {
    const url = blueskyPostUrl(item);
    if (!url) continue;
    const handle = item?.author?.screen_name ? String(item.author.screen_name) : "";
    const name = item?.author?.name ? String(item.author.name) : "";
    out.push({
      url,
      title: handle
        ? `@${handle}${name && name !== handle ? ` (${name})` : ""} — Bluesky`
        : "Bluesky post",
      snippet: typeof item?.text === "string" ? item.text : "",
    });
    if (out.length >= limit) break;
  }
  return out;
}

/** Short human-readable error description for tool output. */
export function describeFxError(error) {
  if (error instanceof FxApiError) return error.message;
  return String(error?.message ?? error).slice(0, 300);
}
// Direct fetch provider: global-fetch (undici) per hop with SSRF-safe DNS
// pre-validation, manual redirect following with per-hop re-validation, a
// byte cap and a timeout. Adapted from dsh-free-search (MIT); the browser/PDF
// quality chain is intentionally absent — direct connect only.
//
// X/Twitter exception: x.com / twitter.com post and profile URLs are behind a
// login wall and cannot be fetched directly, so they are read through the
// free FxTwitter API (lib/fxembed.js) instead — see fetchViaFxTwitter.
//
// Why global fetch and not node:https: on some networks (observed on this
// egress) raw node:https sockets are dropped by the middlebox while undici
// connections succeed everywhere. Trade-off: the SSRF address check happens
// before undici resolves the host itself, so a DNS-rebinding window exists
// between check and connect; acceptable for a personal plugin, documented.
//
// Contract: WebFetchResult { url, statusCode, body: {kind:'html'|'text',
// content}, truncated }. Non-2xx responses resolve descriptively (they are
// results, not throws).

import { assertPublicUrl } from "./ssrf.js";
import { stripLoneSurrogates, USER_AGENT } from "./engines.js";
import {
  parseTwitterTarget,
  createFxClient,
  FXTWITTER_BASE,
  normalizeTweet,
  normalizeProfile,
  renderTweet,
  renderProfile,
  describeFxError,
} from "./fxembed.js";

const HTML_TYPE = /text\/html|application\/xml|image\/svg/i;
const TEXTUAL = /text\/|json|xml|javascript|application\/(?:json|xml|\+xml)/i;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_HOPS = 5;

// --- X/Twitter via FxEmbed ---------------------------------------------------
// Returns a WebFetchResult for X post/profile URLs, null for everything else
// (which falls through to the direct fetch). FxTwitter failures resolve
// descriptively (statusCode 502) instead of throwing, per the contract above.
async function fetchViaFxTwitter(rawUrl, cfg, signal) {
  const target = parseTwitterTarget(rawUrl);
  if (!target) return null;
  const client = createFxClient({
    getBase: () => cfg.fxApiBase,
    fallbackBase: FXTWITTER_BASE,
    timeoutMs: Math.min(Number(cfg.fetchTimeoutMs) || 20_000, 30_000),
  });
  try {
    if (target.kind === "status") {
      const json = await client.get(`/2/status/${target.id}`, null, signal);
      const tweet = normalizeTweet(json?.status ?? json);
      if (!tweet) throw new Error("the API returned an empty status");
      return {
        url: rawUrl,
        statusCode: 200,
        body: { kind: "text", content: renderTweet(tweet) },
        truncated: false,
      };
    }
    const handle = encodeURIComponent(target.handle);
    const profileJson = await client.get(`/2/profile/${handle}`, null, signal);
    const profile = normalizeProfile(profileJson?.user ?? profileJson);
    if (!profile) throw new Error("the API returned an empty profile");
    let recentTweets = [];
    try {
      const statusesJson = await client.get(`/2/profile/${handle}/statuses`, { count: 10 }, signal);
      const items = Array.isArray(statusesJson?.results)
        ? statusesJson.results
        : Array.isArray(statusesJson?.status)
          ? statusesJson.status
          : [];
      recentTweets = items.map(normalizeTweet).filter(Boolean).slice(0, 10);
    } catch {
      // Recent posts are best-effort; the profile itself is the payload.
    }
    return {
      url: rawUrl,
      statusCode: 200,
      body: { kind: "text", content: renderProfile(profile, recentTweets) },
      truncated: false,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      url: rawUrl,
      statusCode: 502,
      body: { kind: "text", content: `X/Twitter lookup failed: ${describeFxError(error)}` },
      truncated: false,
    };
  }
}

async function requestOnce(url, signal, cfg) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.fetchTimeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  let response;
  try {
    response = await fetch(url, {
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8",
      },
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (controller.signal.aborted) throw new Error(`fetch timed out after ${cfg.fetchTimeoutMs}ms`);
    throw new Error(`connection error: ${error?.message ?? String(error)}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  // Read the body with a byte cap; undici decompresses gzip/br automatically.
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cfg.fetchMaxBytes) {
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(Buffer.from(value));
  }
  return {
    statusCode: response.status,
    headers: Object.fromEntries(response.headers),
    body: Buffer.concat(chunks).toString("utf8"),
    truncated,
  };
}

// `cfg` may be a plain object or a getter function (used by lib/index.js to
// pass liveCfg, so volatile config edits apply to the next fetch).
export function createFetchProvider(cfgOrGetter) {
  const getCfg = typeof cfgOrGetter === "function" ? cfgOrGetter : () => cfgOrGetter ?? {};
  return {
    id: "mini-fetch",
    title: "Mini direct fetch",
    description: {
      en: "Direct HTTP(S) fetch with SSRF-safe DNS and redirect validation; X/Twitter post and profile URLs are read through the free FxTwitter API.",
      zh: "直连 HTTP(S) 抓取，带 SSRF 防护与重定向校验；X/Twitter 帖子与主页经免费 FxTwitter API 读取。",
    },
    available: () => true,
    async fetch(request, signal) {
      const cfg = getCfg();
      const rawUrl = String(request?.url ?? "");
      if (cfg.xReader !== false && rawUrl) {
        const fxResult = await fetchViaFxTwitter(rawUrl, cfg, signal);
        if (fxResult) return fxResult;
      }
      let url = await assertPublicUrl(request?.url);
      for (let hop = 0; ; hop++) {
        const result = await requestOnce(url, signal, cfg);
        const location = result.headers?.location;
        if (REDIRECTS.has(result.statusCode) && location && hop < MAX_HOPS) {
          let next;
          try {
            next = new URL(location, url);
          } catch {
            next = null;
          }
          if (next) {
            url = await assertPublicUrl(next.href); // re-validate every hop
            continue;
          }
        }
        const contentType = String(result.headers?.["content-type"] ?? "");
        const kind = HTML_TYPE.test(contentType) ? "html" : "text";
        let body = result.body;
        if (!HTML_TYPE.test(contentType) && !TEXTUAL.test(contentType)) {
          body = `[binary content: ${contentType || "unknown type"} — not returned as text]`;
        }
        return {
          url: url.href,
          statusCode: result.statusCode,
          body: { kind, content: stripLoneSurrogates(body) },
          truncated: result.truncated,
        };
      }
    },
  };
}

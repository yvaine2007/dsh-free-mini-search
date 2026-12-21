// mini-free-search — keyless search engines.
// Adapted from dsh-free-search (MIT, github.com/DDDMUC/dsh-free-search),
// reduced to four keyless engines (Bing, DuckDuckGo HTML, SearXNG, AnySearch)
// plus three keyed API engines (Tavily, Firecrawl, Exa) whose request/response
// shapes follow the originals. Bluesky keyword search (keyless, via the
// public FxBluesky instance) is appended as a fifth keyless engine.
//
// Engine contract (matches what lib/index.js expects):
//   searchXxx(query, maxResults, options, signal)
//     -> { sources: [{url, title?, snippet?}], truncated: false }
//   An empty `sources` array is a normal outcome (rate-limit, irrelevant
//   SERP) and lets the fallback chain advance to the next engine.

import { createFxClient, FXBSKY_BASE, blueskyResultsToSources } from "./fxembed.js";

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
export const ACCEPT_LANG = "zh-CN,zh;q=0.9,en;q=0.8";

const BING_URL = "https://www.bing.com/search";
const DDG_HTML_URL = "https://html.duckduckgo.com/html/";
const ANYSEARCH_URL = "https://api.anysearch.com/v1/search";

export const SEARXNG_INSTANCES = [
  "https://opnxng.com",
  "https://priv.au",
  "https://searx.be",
  "https://searx.tiekoetter.com",
  "https://search.inetol.net",
  "https://paulgo.io",
];

// --- text helpers ----------------------------------------------------------

export function decodeEntities(text) {
  return String(text)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function stripTags(html) {
  return decodeEntities(String(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

/** Result text must be valid Unicode: a lone surrogate breaks every later request upstream. */
export function stripLoneSurrogates(text) {
  return String(text ?? "").replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g,
    "",
  );
}

function cleanSnippet(text) {
  return stripLoneSurrogates(String(text ?? "").replace(/\s+/g, " ").trim()).slice(0, 300);
}

function sanitizeSource(source) {
  const out = { url: stripLoneSurrogates(String(source.url)) };
  if (source.title) out.title = stripLoneSurrogates(String(source.title)).slice(0, 300);
  if (source.snippet) out.snippet = cleanSnippet(source.snippet);
  return out;
}

/** Dedupe by exact URL, cap the count, sanitize each entry. */
export function uniqueSources(sources, limit) {
  const seen = new Set();
  const out = [];
  for (const s of sources) {
    if (s?.url && !seen.has(s.url)) {
      seen.add(s.url);
      out.push(sanitizeSource(s));
    }
    if (out.length >= limit) break;
  }
  return out;
}

// --- relevance gate --------------------------------------------------------
// A result batch that shares too little vocabulary with the query is treated
// as empty so the fallback chain advances (same contract dsh-free-search uses
// for Bing's cached irrelevant pages).

export function queryOverlapTokens(query) {
  const tokens = new Set();
  for (const run of String(query).match(/[\u4e00-\u9fff]+/g) ?? []) {
    // Single characters (年/月/日) appear in almost every default page; keep bigrams only.
    if (run.length === 2) tokens.add(run);
    for (let i = 0; i + 1 < run.length; i++) tokens.add(run.slice(i, i + 2));
  }
  for (const word of String(query).toLowerCase().split(/[^a-z0-9]+/)) {
    if (word.length >= 2) tokens.add(word);
  }
  return [...tokens];
}

export function looksRelevant(query, sources) {
  const tokens = queryOverlapTokens(query);
  // Pure-symbol/single-character queries cannot be judged reliably; let them through.
  if (tokens.length === 0) return true;
  const strong = tokens.filter((t) => !/^\d+$/.test(t));
  const usable = strong.length > 0 ? strong : tokens;
  const titleStrong = strong.filter((t) => /[\u4e00-\u9fff]/.test(t) || t.length >= 4);
  const titleTokens = titleStrong.length > 0 ? titleStrong : usable;
  const matched = new Set();
  const titleMatched = new Set();
  let relevant = 0;
  for (const source of sources) {
    const title = String(source.title ?? "").toLowerCase();
    const hay = `${title} ${source.snippet ?? ""} ${source.url ?? ""}`.toLowerCase();
    const hits = usable.filter((t) => hay.includes(t.toLowerCase()));
    if (hits.length > 0) {
      relevant += 1;
      for (const hit of hits) matched.add(hit);
      for (const hit of titleTokens) {
        if (title.includes(hit.toLowerCase())) titleMatched.add(hit);
      }
    }
  }
  const enoughSources = relevant >= Math.max(1, Math.ceil(sources.length / 3));
  const enoughTokens = matched.size >= Math.min(2, usable.length) || matched.size / usable.length >= 0.5;
  return enoughSources && enoughTokens && titleMatched.size > 0;
}

// --- SERP fetch helpers ----------------------------------------------------

async function fetchHtml(url, signal, acceptLang) {
  // 12s per-attempt timeout so a hang is not mistaken for a slow SERP.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  let response;
  try {
    response = await fetch(url, {
      headers: { "user-agent": USER_AGENT, "accept-language": acceptLang ?? ACCEPT_LANG },
      signal: controller.signal,
      redirect: "follow",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(`connection error: ${error?.message ?? String(error)}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url.split("?")[0]}`);
  const html = await response.text();
  if (response.status === 202 || /anomaly|captcha|unusual traffic|robot check/i.test(html.slice(0, 4000))) {
    throw new Error("DuckDuckGo is rate-limited right now (anti-bot challenge, usually temporary) - Bing works");
  }
  return html;
}

/** Retry network errors / empty responses: 3 attempts, 1.5s apart. */
export async function fetchHtmlWithRetry(url, signal, acceptLang) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const html = await fetchHtml(url, signal, acceptLang);
      if (html.length > 500) return html;
      lastError = new Error(`empty response (${html.length} bytes)`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw lastError ?? new Error("fetch failed");
}

// --- URL unwrapping --------------------------------------------------------

function extractDdgUrl(rel) {
  if (!rel) return null;
  const m = rel.match(/uddg=([^&]+)/);
  if (m) {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  }
  if (rel.startsWith("//")) return `https:${rel}`;
  return rel;
}

/** Bing wraps result URLs in bing.com/ck/a redirects; the real address is the
 *  `u` parameter (base64url with an "a1" prefix). */
function extractBingUrl(href) {
  if (!href) return href;
  const url = decodeEntities(href);
  if (!/^https?:\/\/(www\.)?bing\.com\/ck\/a/i.test(url)) return href;
  try {
    const u = new URL(url).searchParams.get("u");
    if (!u) return href;
    const b64 = u.startsWith("a1") ? u.slice(2) : u;
    const decoded = Buffer.from(b64.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    return /^https?:\/\//i.test(decoded) ? decoded : href;
  } catch {
    return href;
  }
}

// --- engines ---------------------------------------------------------------

export async function searchBing(query, maxResults, options, signal) {
  // mkt is only sent when explicitly configured: mkt=zh-CN can return an empty
  // SERP for some exit IPs; Bing localizes from Accept-Language otherwise.
  const params = new URLSearchParams({ q: query, adlt: "off" });
  if (options?.bingMarket) params.set("mkt", options.bingMarket);
  const html = await fetchHtmlWithRetry(`${BING_URL}?${params}`, signal, ACCEPT_LANG);
  const blocks = html.match(/<li class="b_algo"[\s\S]*?<\/li>/g) ?? [];
  const sources = [];
  for (const block of blocks) {
    const hrefMatch = block.match(/<a[^>]*href="(https?:\/\/[^"]+)"/);
    const titleMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*>(.*?)<\/a>[\s\S]*?<\/h2>/);
    const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    if (!hrefMatch) continue;
    sources.push({
      url: extractBingUrl(hrefMatch[1]),
      ...(titleMatch ? { title: stripTags(titleMatch[1]) } : {}),
      ...(snippetMatch ? { snippet: stripTags(snippetMatch[1]) } : {}),
    });
  }
  // Bing answers cached irrelevant pages for no-result queries: treat as 0
  // results so the fallback chain advances.
  if (sources.length > 0 && !looksRelevant(query, sources)) return { sources: [], truncated: false };
  return { sources: uniqueSources(sources, maxResults ?? 10), truncated: false };
}

export async function searchDdg(query, maxResults, signal) {
  const params = new URLSearchParams({ q: query, adlt: "-1" });
  const html = await fetchHtmlWithRetry(`${DDG_HTML_URL}?${params}`, signal);
  const blocks = html.match(/<div class="result results_links[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/g) ?? [];
  const sources = [];
  for (const block of blocks) {
    const urlMatch = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]*)"/);
    const titleMatch = block.match(/<a[^>]*class="result__a"[^>]*>(.*?)<\/a>/);
    const snippetMatch = block.match(/<a[^>]*class="result__snippet"[^>]*>(.*?)<\/a>/);
    const url = extractDdgUrl(urlMatch?.[1]);
    if (!url) continue;
    sources.push({
      url,
      ...(titleMatch ? { title: stripTags(titleMatch[1]) } : {}),
      ...(snippetMatch ? { snippet: stripTags(snippetMatch[1]) } : {}),
    });
  }
  const unique = uniqueSources(sources, maxResults ?? 10);
  return { sources: looksRelevant(query, unique) ? unique : [], truncated: false };
}

export async function searchSearxng(query, maxResults, options, signal) {
  const instances = options?.searxngInstances?.length ? options.searxngInstances : SEARXNG_INSTANCES;
  const errors = [];
  for (const base of instances) {
    try {
      const params = new URLSearchParams({ q: query, format: "json" });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort);
      let response;
      try {
        response = await fetch(`${base}/search?${params}`, {
          headers: { "user-agent": USER_AGENT, accept: "application/json" },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      }
      if (!response.ok) {
        errors.push(`${base}: HTTP ${response.status}`);
        continue;
      }
      const data = await response.json().catch(() => null);
      if (!data || !Array.isArray(data.results)) {
        errors.push(`${base}: invalid JSON`);
        continue;
      }
      const sources = data.results
        .filter((r) => r.url)
        .map((r) => ({
          url: r.url,
          ...(r.title ? { title: String(r.title) } : {}),
          ...(r.content ? { snippet: String(r.content) } : {}),
        }));
      if (sources.length > 0) {
        const unique = uniqueSources(sources, maxResults ?? 10);
        if (!looksRelevant(query, unique)) {
          errors.push(`${base}: irrelevant results`);
          continue;
        }
        return { sources: unique, truncated: false };
      }
      errors.push(`${base}: 0 results`);
    } catch (error) {
      errors.push(`${base}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const detail = errors.length > 0 ? errors.join(", ") : "no instances configured";
  throw new Error(`all SearXNG instances failed: ${detail.slice(0, 300)}`);
}

export async function searchAnysearch(query, maxResults, signal, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort);
  let response;
  try {
    const headers = { "content-type": "application/json" };
    const key = String(apiKey ?? "").trim();
    if (key) headers.authorization = `Bearer ${key}`;
    response = await fetch(ANYSEARCH_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, max_results: Math.min(maxResults ?? 5, 20) }),
      signal: controller.signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(`AnySearch request failed: ${error?.message ?? String(error)}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `AnySearch key rejected (HTTP ${response.status}) — clear anysearchApiKey to use the anonymous tier`,
    );
  }
  if (!response.ok) throw new Error(`AnySearch API error (HTTP ${response.status})`);
  const data = await response.json();
  if (data.code !== 0) throw new Error(`AnySearch API error: ${data.message ?? data.code}`);
  const sources = (data.data?.results ?? [])
    .filter((r) => r.url)
    .map((r) => ({
      url: r.url,
      ...(r.title ? { title: String(r.title) } : {}),
      ...(r.snippet ? { snippet: String(r.snippet) } : {}),
    }));
  if (sources.length > 0 && !looksRelevant(query, sources)) return { sources: [], truncated: false };
  return { sources: uniqueSources(sources, maxResults ?? 5), truncated: false };
}

// --- keyed API engines ------------------------------------------------------
// Each takes an explicit apiKey (resolved by lib/index.js from config or env);
// the skip-when-missing gate lives in the provider loop, not here.

const TAVILY_URL = "https://api.tavily.com/search";
const FIRECRAWL_URL = "https://api.firecrawl.dev/v2/search";
const EXA_URL = "https://api.exa.ai/search";

async function postJson(url, { headers, body, timeoutMs, label, signal }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (controller.signal.aborted) throw new Error(`${label} request timed out after ${timeoutMs}ms`);
    throw new Error(`${label} request failed: ${error?.message ?? String(error)}`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
  return response;
}

export async function searchTavily(query, maxResults, apiKey, signal) {
  const response = await postJson(
    TAVILY_URL,
    {
      label: "Tavily",
      timeoutMs: 15_000,
      signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: { query, max_results: Math.min(Math.max(maxResults ?? 5, 1), 20), search_depth: "basic" },
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401) {
      throw new Error("Tavily API key is invalid (HTTP 401) — check tavilyApiKey / TAVILY_API_KEY");
    }
    throw new Error(`Tavily API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  const sources = (data.results ?? [])
    .filter((r) => r.url)
    .map((r) => ({
      url: r.url,
      ...(r.title ? { title: String(r.title) } : {}),
      ...(r.content ? { snippet: cleanSnippet(String(r.content)) } : {}),
    }));
  return { sources: uniqueSources(sources, maxResults ?? 5), truncated: false };
}

export async function searchFirecrawl(query, maxResults, apiKey, signal) {
  const response = await postJson(
    FIRECRAWL_URL,
    {
      label: "Firecrawl",
      timeoutMs: 20_000,
      signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: { query, limit: Math.min(Math.max(maxResults ?? 5, 1), 10) },
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401) {
      throw new Error("Firecrawl API key is invalid (HTTP 401) — check firecrawlApiKey / FIRECRAWL_API_KEY");
    }
    if (response.status === 429) {
      throw new Error("Firecrawl rate limit exceeded (HTTP 429) — quota or plan limit reached");
    }
    throw new Error(`Firecrawl API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  // v2 shape: { data: { web: [...] } }; tolerate the older { data: [...] } shape.
  const web = Array.isArray(data.data) ? data.data : (data.data?.web ?? []);
  const sources = web
    .filter((r) => r.url)
    .map((r) => ({
      url: r.url,
      ...(r.title ? { title: String(r.title) } : {}),
      ...(r.description ? { snippet: cleanSnippet(String(r.description)) } : {}),
    }));
  return { sources: uniqueSources(sources, maxResults ?? 5), truncated: false };
}

export async function searchExa(query, maxResults, apiKey, signal) {
  const response = await postJson(
    EXA_URL,
    {
      label: "Exa",
      timeoutMs: 20_000,
      signal,
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${apiKey}`,
        "user-agent": "mini-free-search",
      },
      body: {
        query,
        type: "auto",
        contents: { highlights: { highlightsPerUrl: 1 } },
        numResults: Math.min(Math.max(maxResults ?? 5, 1), 20),
      },
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    if (response.status === 401) {
      throw new Error("Exa API key is invalid (HTTP 401) — check exaApiKey / EXA_API_KEY");
    }
    if (response.status === 402) {
      throw new Error(
        `Exa quota/billing error (HTTP 402) — the key is valid but has no usable credits; check dashboard.exa.ai (${detail.slice(0, 150)})`,
      );
    }
    throw new Error(`Exa API error (HTTP ${response.status}): ${detail.slice(0, 200)}`);
  }
  const data = await response.json();
  const sources = (data.results ?? [])
    .map((result) => {
      if (!result.url) return null;
      const snippet = (result.highlights ?? []).find((h) => String(h).trim().length > 0);
      return {
        url: result.url,
        ...(result.title ? { title: String(result.title) } : {}),
        ...(snippet ? { snippet: cleanSnippet(String(snippet)) } : {}),
        ...(result.publishedDate ? { publishedAt: result.publishedDate } : {}),
      };
    })
    .filter(Boolean);
  return { sources: uniqueSources(sources, maxResults ?? 5), truncated: false };
}

// --- Bluesky (keyless, FxBluesky public instance) ----------------------------
// Keyword search over Bluesky posts. The upstream search can be impaired
// (the public instance currently answers 500); the error propagates so the
// fallback chain classifies it and advances, exactly like any other engine.
// The relevance gate is skipped: results are already keyword-matched by the
// upstream search, and a lexical-overlap check would only add false negatives.
export async function searchBluesky(query, maxResults, options, signal) {
  const count = Math.min(Math.max(Number(maxResults) || 10, 1), 30);
  const client = createFxClient({
    getBase: () => options?.fxBsApiBase,
    fallbackBase: FXBSKY_BASE,
    timeoutMs: Math.min(Number(options?.fetchTimeoutMs) || 20_000, 30_000),
  });
  const json = await client.get(
    "/2/search",
    { q: query, feed: "top", count },
    signal,
  );
  const sources = blueskyResultsToSources(json.results, count);
  return { sources: uniqueSources(sources, count), truncated: false };
}

// dsh-free-mini-search — minimal keyless web search + fetch for DSH.
//
// One search provider (mini-search) chains four keyless engines
// (Bing / DuckDuckGo / SearXNG / AnySearch) with categorized cooldown and
// fallback, plus an in-process TTL cache. One fetch provider (mini-fetch)
// does direct HTTP(S) with SSRF-safe DNS. Adapted from dsh-free-search (MIT).
//
// v0.3 additions (FxEmbed public APIs — free, keyless, no login):
// - Bluesky keyword search joins the engine chain as a keyless engine.
// - The fetch provider reads x.com / twitter.com post and profile URLs
//   through the FxTwitter API (direct fetch hits a login wall).
// - Three optional tools: x_read (post/thread/profile), bluesky_search,
//   x_trends — each gated by a volatile config toggle.
// X keyword search itself is NOT wired up: FxTwitter's search endpoints are
// disabled upstream (503). See lib/fxembed.js for the endpoint reality check.
//
// Provider selection: DSH picks its official provider when
// web.searchProvider / web.fetchProvider is unset, so registration alone is
// not enough — the plugin writes the selection through the settings service
// once it is mounted. Explicit values are never overwritten.
//
// Settings UI: the client half (lib/client.js) registers a configuration
// page on this plugin's row — engine selection, cache TTL and the three
// keyed-engine API keys — applied live through volatile config fields.

import {
  searchBing,
  searchDdg,
  searchSearxng,
  searchAnysearch,
  searchTavily,
  searchFirecrawl,
  searchExa,
  searchBluesky,
} from "./engines.js";
import { createFetchProvider } from "./fetch.js";
import {
  createFxClient,
  FXTWITTER_BASE,
  FXBSKY_BASE,
  parseTwitterTarget,
  normalizeTweet,
  normalizeProfile,
  renderTweet,
  renderProfile,
  blueskyResultsToSources,
  describeFxError,
  FxApiError,
} from "./fxembed.js";
import { defineTool } from "@deepseek-ai/dsh-tools";
import z from "@deepseek-ai/schemastery";

export const inject = ["web"];

export const SEARCH_PROVIDER_ID = "mini-search";
export const FETCH_PROVIDER_ID = "mini-fetch";

const DEFAULTS = {
  // Keyed API engines first (better snippets while quota lasts); engines whose
  // key is missing are skipped at zero cost, so this order works with or
  // without keys configured.
  engines: ["tavily", "firecrawl", "exa", "bing", "ddg", "searxng", "anysearch", "bluesky"],
  cacheMinutes: 5,
  botWallCooldownMs: 10 * 60 * 1000,
  transientCooldownMs: 60 * 1000,
  bingMarket: "", // "" = never send mkt (mkt=zh-CN can return empty SERPs abroad)
  searxngInstances: null, // null = built-in public instance list
  anysearchApiKey: "", // "" = anonymous tier
  tavilyApiKey: "", // falls back to TAVILY_API_KEY env
  firecrawlApiKey: "", // falls back to FIRECRAWL_API_KEY env
  exaApiKey: "", // falls back to EXA_API_KEY env
  takeOverFetch: true,
  fetchMaxBytes: 800_000,
  fetchTimeoutMs: 30_000,
  // X / Bluesky features (FxEmbed public APIs — free, keyless):
  xReader: true, // fetch-provider X post/profile reading + the x_read tool
  blueskySearch: true, // the bluesky search engine + the bluesky_search tool
  xTrends: true, // the x_trends tool
  fxApiBase: "", // "" = https://api.fxtwitter.com; set to self-host an instance
  fxBsApiBase: "", // "" = https://api.fxbsky.app; set to self-host an instance
};

// Config schema. Fields marked .volatile() are editable from the settings UI
// (Plugins page → this plugin's row): the loader keeps them as live
// references and applies UI edits without remounting the plugin. Plain
// fields are patch-file only. Secret fields are redacted from every client
// read; the UI shows only whether a slot holds a value.
export const Config = z.object({
  engines: z.array(z.string()).default(DEFAULTS.engines).volatile(),
  cacheMinutes: z.number().step(1).min(0).default(DEFAULTS.cacheMinutes).volatile(),
  tavilyApiKey: z.string().role("secret").default("").volatile(),
  firecrawlApiKey: z.string().role("secret").default("").volatile(),
  exaApiKey: z.string().role("secret").default("").volatile(),
  // X / Bluesky features (all volatile — editable from the settings UI):
  xReader: z.boolean().default(DEFAULTS.xReader).volatile(),
  blueskySearch: z.boolean().default(DEFAULTS.blueskySearch).volatile(),
  xTrends: z.boolean().default(DEFAULTS.xTrends).volatile(),
  fxApiBase: z.string().default("").volatile(),
  fxBsApiBase: z.string().default("").volatile(),
  // Patch-file-only fields (not exposed to the settings UI):
  anysearchApiKey: z.string().role("secret").default(""),
  takeOverFetch: z.boolean().default(DEFAULTS.takeOverFetch),
  botWallCooldownMs: z.number().step(1).min(0).default(DEFAULTS.botWallCooldownMs),
  transientCooldownMs: z.number().step(1).min(0).default(DEFAULTS.transientCooldownMs),
  bingMarket: z.string().default(DEFAULTS.bingMarket),
  fetchMaxBytes: z.number().step(1).min(1).default(DEFAULTS.fetchMaxBytes),
  fetchTimeoutMs: z.number().step(1).min(1).default(DEFAULTS.fetchTimeoutMs),
});

// Resolve a keyed engine's API key: config value first, env var fallback.
function resolveKey(configValue, envName) {
  const fromConfig = String(configValue ?? "").trim();
  if (fromConfig) return fromConfig;
  try {
    return String(process.env?.[envName] ?? "").trim();
  } catch {
    return "";
  }
}

const ENGINE_META = {
  bing: { needsKey: false },
  ddg: { needsKey: false },
  searxng: { needsKey: false },
  anysearch: { needsKey: false }, // anonymous tier works without a key
  bluesky: { needsKey: false }, // FxBluesky public instance, keyless
  tavily: { needsKey: true, key: (cfg) => resolveKey(cfg.tavilyApiKey, "TAVILY_API_KEY") },
  firecrawl: { needsKey: true, key: (cfg) => resolveKey(cfg.firecrawlApiKey, "FIRECRAWL_API_KEY") },
  exa: { needsKey: true, key: (cfg) => resolveKey(cfg.exaApiKey, "EXA_API_KEY") },
};

const ENGINE_RUNNERS = {
  bing: (query, maxResults, cfg, signal, apiKey) => searchBing(query, maxResults, cfg, signal),
  ddg: (query, maxResults, cfg, signal, apiKey) => searchDdg(query, maxResults, signal),
  searxng: (query, maxResults, cfg, signal, apiKey) => searchSearxng(query, maxResults, cfg, signal),
  anysearch: (query, maxResults, cfg, signal, apiKey) => searchAnysearch(query, maxResults, signal, cfg.anysearchApiKey),
  bluesky: (query, maxResults, cfg, signal, apiKey) => searchBluesky(query, maxResults, cfg, signal),
  tavily: (query, maxResults, cfg, signal, apiKey) => searchTavily(query, maxResults, apiKey, signal),
  firecrawl: (query, maxResults, cfg, signal, apiKey) => searchFirecrawl(query, maxResults, apiKey, signal),
  exa: (query, maxResults, cfg, signal, apiKey) => searchExa(query, maxResults, apiKey, signal),
};

function classifyError(error) {
  const message = String(error?.message ?? error);
  if (/captcha|anomaly|unusual traffic|robot check|rate-limited/i.test(message)) return "bot-wall";
  if (/\b429\b|\b40[123]\b|quota|insufficient|balance|key is invalid/i.test(message)) return "quota";
  if (/connection error|timed? out|ETIMEDOUT|ECONNRESET|EAI_AGAIN|fetch failed|HTTP 5\d\d/i.test(message)) {
    return "transient";
  }
  return "invalid-response";
}

// Volatile config fields arrive as live references (Volatile<T>) whose .get()
// answers the current value; plain fields (or a schema-less load) arrive as
// values. readField handles both shapes.
function readField(value, fallback) {
  if (value !== null && typeof value === "object" && typeof value.get === "function") {
    try {
      const current = value.get();
      return current === undefined || current === null ? fallback : current;
    } catch {
      return fallback;
    }
  }
  return value === undefined || value === null ? fallback : value;
}

// Register something (a tool, in practice) and keep it in sync with a boolean
// config toggle: apply on mount, then re-apply whenever the settings document
// changes. Mirrors dsh-free-search's localizedEffect without the i18n part;
// the `applied` key makes repeated events cheap no-ops.
function liveToolEffect(sctx, { label, getEnabled, register, logger }) {
  let dispose = null;
  let applied = null;
  const apply = () => {
    const enabled = getEnabled() !== false;
    if (applied === enabled) return;
    try {
      if (typeof dispose === "function") dispose();
    } catch {}
    applied = enabled;
    dispose = enabled ? register() ?? null : null;
  };
  sctx.effect(() => {
    apply();
    return () => {
      try {
        if (typeof dispose === "function") dispose();
      } catch {}
      dispose = null;
      applied = null;
    };
  }, label);
  sctx.on?.("settings/document-updated", () => {
    try {
      apply();
    } catch (error) {
      logger?.warn?.(
        `dsh-free-mini-search: failed to re-register ${label} after a settings change (${String(error?.message ?? error)})`,
      );
    }
  });
}

function clampInt(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

export function apply(ctx, config) {
  const raw = config ?? {};
  // Live state, re-read on every use: volatile edits from the settings UI
  // (engines, cacheMinutes, API keys) apply to the next search without a
  // plugin reload.
  const liveCfg = () => ({
    ...DEFAULTS,
    engines: readField(raw.engines, DEFAULTS.engines),
    cacheMinutes: readField(raw.cacheMinutes, DEFAULTS.cacheMinutes),
    botWallCooldownMs: readField(raw.botWallCooldownMs, DEFAULTS.botWallCooldownMs),
    transientCooldownMs: readField(raw.transientCooldownMs, DEFAULTS.transientCooldownMs),
    bingMarket: readField(raw.bingMarket, DEFAULTS.bingMarket),
    searxngInstances: readField(raw.searxngInstances, null),
    anysearchApiKey: readField(raw.anysearchApiKey, ""),
    tavilyApiKey: readField(raw.tavilyApiKey, ""),
    firecrawlApiKey: readField(raw.firecrawlApiKey, ""),
    exaApiKey: readField(raw.exaApiKey, ""),
    takeOverFetch: readField(raw.takeOverFetch, DEFAULTS.takeOverFetch),
    fetchMaxBytes: readField(raw.fetchMaxBytes, DEFAULTS.fetchMaxBytes),
    fetchTimeoutMs: readField(raw.fetchTimeoutMs, DEFAULTS.fetchTimeoutMs),
    xReader: readField(raw.xReader, DEFAULTS.xReader),
    blueskySearch: readField(raw.blueskySearch, DEFAULTS.blueskySearch),
    xTrends: readField(raw.xTrends, DEFAULTS.xTrends),
    fxApiBase: readField(raw.fxApiBase, ""),
    fxBsApiBase: readField(raw.fxBsApiBase, ""),
  });

  // Resolve keyed-engine API keys from the DSH credentials store so the source
  // config (cordis.patch.yml) can stay key-free and GitHub-safe. An explicit
  // config value — e.g. set live through the settings UI — always wins; the
  // store fills in whatever is missing. credentialRef brands the env-var name
  // into a CredentialRef; if the credentials package cannot be loaded we fall
  // back to the plain identifier, which resolve() accepts at runtime.
  const CREDENTIAL_KEY_FIELDS = [
    ["tavilyApiKey", "TAVILY_API_KEY"],
    ["firecrawlApiKey", "FIRECRAWL_API_KEY"],
    ["exaApiKey", "EXA_API_KEY"],
  ];
  let credentialRefFn;
  const hydrateKeysFromCredentials = async (cfg) => {
    let credentials;
    try {
      credentials = typeof ctx.get === "function" ? ctx.get("credentials") : undefined;
    } catch {
      credentials = undefined;
    }
    if (!credentials || typeof credentials.resolve !== "function") return;
    if (credentialRefFn === undefined) {
      try {
        const mod = await import("@deepseek-ai/dsh-credentials");
        credentialRefFn =
          typeof mod.credentialRef === "function" ? mod.credentialRef : (name) => name;
      } catch {
        credentialRefFn = (name) => name;
      }
    }
    await Promise.all(
      CREDENTIAL_KEY_FIELDS.map(async ([field, envName]) => {
        if (cfg[field]) return; // an explicit config value wins
        try {
          const hit = await credentials.resolve(credentialRefFn(envName));
          const value = String(hit?.value ?? "").trim();
          if (value) cfg[field] = value;
        } catch {
          // store error: leave the config/env fallback in place
        }
      }),
    );
  };

  const validEngines = (list) =>
    (Array.isArray(list) && list.length ? list : DEFAULTS.engines).filter(
      (id) => typeof id === "string" && ENGINE_META[id],
    );
  if (validEngines(liveCfg().engines).length === 0) {
    ctx.logger?.error?.("dsh-free-mini-search: no valid engines configured — every search will fail");
  }

  const cooldowns = new Map(); // engineId -> { until, category }
  const cache = new Map(); // key -> { expiresAt, value }
  const CACHE_MAX = 200;

  const isCooling = (id) => {
    const entry = cooldowns.get(id);
    if (!entry) return false;
    if (entry.until <= Date.now()) {
      cooldowns.delete(id);
      return false;
    }
    return true;
  };
  const markCooldown = (id, category, cfg) => {
    const ms =
      category === "bot-wall" || category === "quota" ? cfg.botWallCooldownMs : cfg.transientCooldownMs;
    if (ms > 0) cooldowns.set(id, { until: Date.now() + ms, category });
  };

  const cacheKey = (query, maxResults) => `${query}\u0000${maxResults}`;
  const cacheGet = (key) => {
    const entry = cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      cache.delete(key);
      return null;
    }
    cache.delete(key);
    cache.set(key, entry); // refresh LRU position
    return entry.value;
  };
  const cacheSet = (key, value, ttlMs) => {
    if (ttlMs <= 0) return;
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { expiresAt: Date.now() + ttlMs, value });
  };

  const provider = {
    id: SEARCH_PROVIDER_ID,
    title: "DSH Free Mini Search",
    description: {
      en: "Keyless Bing / DuckDuckGo / SearXNG / AnySearch / Bluesky with fallback and cooldown.",
      zh: "免 key 的 Bing / DuckDuckGo / SearXNG / AnySearch / Bluesky，自动回退与冷却。",
    },
    available: () => true,
    async search(request, signal) {
      const cfg = liveCfg();
      await hydrateKeysFromCredentials(cfg);
      const engines = validEngines(cfg.engines);
      if (engines.length === 0) {
        throw new Error("no engines configured — enable at least one engine in the plugin settings");
      }
      const query = String(request?.query ?? "").trim();
      if (!query) throw new Error("empty query");
      const maxResults = Math.min(Math.max(Number(request?.maxResults) || 10, 1), 20);
      const key = cacheKey(query, maxResults);
      const cached = cacheGet(key);
      if (cached) {
        if (signal?.aborted) throw new Error("search aborted");
        return cached;
      }
      const errors = [];
      for (const engineId of engines) {
        if (isCooling(engineId)) {
          errors.push(`${engineId}: cooling down`);
          continue;
        }
        const meta = ENGINE_META[engineId];
        const apiKey = meta.key ? meta.key(cfg) : "";
        if (meta.needsKey && !apiKey) {
          errors.push(`${engineId}: no API key — skipped`);
          continue; // skip at zero cost; no cooldown, no error classification
        }
        try {
          const result = await ENGINE_RUNNERS[engineId](query, maxResults, cfg, signal, apiKey);
          const sources = result?.sources ?? [];
          if (sources.length === 0) {
            markCooldown(engineId, "transient", cfg);
            errors.push(`${engineId}: 0 results`);
            continue;
          }
          const value = { sources, truncated: false };
          const ttlMs = Math.min(Math.max(Number(cfg.cacheMinutes) || 0, 0), 60) * 60_000;
          cacheSet(key, value, ttlMs);
          return value;
        } catch (error) {
          if (signal?.aborted) throw error;
          const category = classifyError(error);
          markCooldown(engineId, category, cfg);
          errors.push(`${engineId}: ${category} — ${String(error?.message ?? error).slice(0, 120)}`);
        }
      }
      throw new Error(`all engines failed: ${errors.join("; ").slice(0, 400)}`);
    },
  };

  const fetchProvider = createFetchProvider(liveCfg);

  ctx.effect(() => ctx.web.registerSearchProvider(provider), "dsh-free-mini-search: search provider");
  ctx.effect(() => ctx.web.registerFetchProvider(fetchProvider), "dsh-free-mini-search: fetch provider");

  // --- X / Bluesky tools (FxEmbed public APIs) -------------------------------
  // Three optional tools, each gated by a volatile toggle that re-registers
  // live through settings/document-updated. All of them fail soft: API errors
  // come back as { error, ... } values (plus a human-readable `text`), never
  // as thrown tool errors, so the model can decide how to react.
  const fxTimeoutMs = () => Math.min(Number(liveCfg().fetchTimeoutMs) || 20_000, 30_000);
  const fxTwitterClient = () =>
    createFxClient({
      getBase: () => liveCfg().fxApiBase,
      fallbackBase: FXTWITTER_BASE,
      timeoutMs: fxTimeoutMs(),
    });
  const fxBlueskyClient = () =>
    createFxClient({
      getBase: () => liveCfg().fxBsApiBase,
      fallbackBase: FXBSKY_BASE,
      timeoutMs: fxTimeoutMs(),
    });

  ctx.inject(["tools"], (sctx) => {
    const registerTool = (definition) => {
      const dispose = sctx.tools?.register?.(definition);
      return typeof dispose === "function" ? dispose : null;
    };

    liveToolEffect(sctx, {
      label: "dsh-free-mini-search: x_read",
      logger: ctx.logger,
      getEnabled: () => liveCfg().xReader !== false,
      register: () =>
        registerTool(
          defineTool({
            name: "x_read",
            description:
              "Read an X/Twitter post or profile through the free FxTwitter API (no login, no API key). Pass a post URL (x.com/.../status/...), a bare numeric post ID, or a @handle/username. Posts return full text, engagement stats and media URLs, optionally with thread context; profiles return bio, counts and recent posts. X keyword search is NOT available (disabled upstream) — use web_search for that.",
            parameters: {
              target: {
                type: "string",
                description:
                  "X/Twitter post URL, bare numeric post ID, or @handle/username for a profile.",
              },
              include_thread: {
                type: "boolean",
                description: "For posts: also fetch the thread context. Default false.",
              },
              recent_count: {
                type: "number",
                description: "For profiles: how many recent posts to include (1-25). Default 10.",
              },
            },
            output: {
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  error: { type: "string" },
                  kind: { type: "string", enum: ["post", "profile"] },
                  post: { type: "object" },
                  thread: { type: "array", items: { type: "object" } },
                  profile: { type: "object" },
                  recentPosts: { type: "array", items: { type: "object" } },
                  text: { type: "string" },
                },
              },
              render(args, value) {
                if (value?.error) {
                  return [{ type: "text", text: `x_read failed: ${value.error}` }];
                }
                return [{ type: "text", text: String(value?.text ?? "") }];
              },
            },
            async execute(args) {
              const target = parseTwitterTarget(args?.target);
              if (!target) {
                const message =
                  "could not read an X post or profile from the target — expected a post URL (x.com/.../status/...), a bare numeric post ID, or a @handle";
                return { error: message, text: `x_read failed: ${message}` };
              }
              const client = fxTwitterClient();
              try {
                if (target.kind === "status") {
                  const json = await client.get(`/2/status/${target.id}`, null);
                  const tweet = normalizeTweet(json?.status ?? json);
                  if (!tweet) {
                    throw new FxApiError("HTTP 404 — the API returned an empty status", 404);
                  }
                  let thread = [];
                  if (args?.include_thread === true || args?.include_thread === 1) {
                    try {
                      const threadJson = await client.get(`/2/thread/${target.id}`, null);
                      thread = (Array.isArray(threadJson?.thread) ? threadJson.thread : [])
                        .map(normalizeTweet)
                        .filter(Boolean);
                    } catch {
                      // Thread context is best-effort; the post itself is the payload.
                    }
                  }
                  let text = renderTweet(tweet);
                  if (thread.length > 0) {
                    text += `\n\nThread context (${thread.length} posts):`;
                    for (const item of thread) text += `\n\n${renderTweet(item)}`;
                  }
                  return { kind: "post", post: tweet, thread, text };
                }
                const handle = encodeURIComponent(target.handle);
                const profileJson = await client.get(`/2/profile/${handle}`, null);
                const profile = normalizeProfile(profileJson?.user ?? profileJson);
                if (!profile) {
                  throw new FxApiError("HTTP 404 — the API returned an empty profile", 404);
                }
                const recentCount = clampInt(args?.recent_count, 1, 25, 10);
                let recentPosts = [];
                try {
                  const statusesJson = await client.get(
                    `/2/profile/${handle}/statuses`,
                    { count: recentCount },
                    null,
                  );
                  const items = Array.isArray(statusesJson?.results)
                    ? statusesJson.results
                    : Array.isArray(statusesJson?.status)
                      ? statusesJson.status
                      : [];
                  recentPosts = items.map(normalizeTweet).filter(Boolean).slice(0, recentCount);
                } catch {
                  // Recent posts are best-effort; the profile itself is the payload.
                }
                return {
                  kind: "profile",
                  profile,
                  recentPosts,
                  text: renderProfile(profile, recentPosts),
                };
              } catch (error) {
                return {
                  error: describeFxError(error),
                  text: `x_read failed: ${describeFxError(error)}`,
                };
              }
            },
          }),
        ),
    });

    liveToolEffect(sctx, {
      label: "dsh-free-mini-search: bluesky_search",
      logger: ctx.logger,
      getEnabled: () => liveCfg().blueskySearch !== false,
      register: () =>
        registerTool(
          defineTool({
            name: "bluesky_search",
            description:
              "Search Bluesky posts by keyword through the free FxBluesky API (no API key). Returns posts as url/title/snippet. Note: the public instance's search upstream can be impaired (HTTP 500) — the error is reported and web_search remains the general-purpose path.",
            parameters: {
              query: { type: "string", description: "Keyword query." },
              max_results: {
                type: "number",
                description: "Maximum posts to return (1-30). Default 10.",
              },
              cursor: {
                type: "string",
                description: "Pagination cursor from a previous response's next_cursor. Optional.",
              },
            },
            output: {
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  error: { type: "string" },
                  sources: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        url: { type: "string" },
                        title: { type: "string" },
                        snippet: { type: "string" },
                      },
                    },
                  },
                  next_cursor: { type: "string" },
                },
              },
              render(args, value) {
                if (value?.error) {
                  return [{ type: "text", text: `bluesky_search failed: ${value.error}` }];
                }
                const sources = Array.isArray(value?.sources) ? value.sources : [];
                if (sources.length === 0) {
                  return [{ type: "text", text: "No Bluesky posts found." }];
                }
                const lines = sources.map((source, index) =>
                  [
                    `${index + 1}. ${source.title ?? "Bluesky post"}`,
                    `   ${source.url ?? ""}`,
                    source.snippet ? `   ${source.snippet}` : "",
                  ]
                    .filter(Boolean)
                    .join("\n"),
                );
                if (value?.next_cursor) {
                  lines.push(
                    "",
                    `More results available — pass cursor="${value.next_cursor}" to fetch the next page.`,
                  );
                }
                return [{ type: "text", text: lines.join("\n") }];
              },
            },
            async execute(args) {
              const query = String(args?.query ?? "").trim();
              if (!query) return { error: "empty query", sources: [] };
              const count = clampInt(args?.max_results, 1, 30, 10);
              try {
                const json = await fxBlueskyClient().get(
                  "/2/search",
                  {
                    q: query,
                    feed: "top",
                    count,
                    ...(args?.cursor ? { cursor: String(args.cursor) } : {}),
                  },
                  null,
                );
                return {
                  sources: blueskyResultsToSources(json.results, count),
                  next_cursor:
                    typeof json?.cursor?.bottom === "string" ? json.cursor.bottom : undefined,
                };
              } catch (error) {
                return { error: describeFxError(error), sources: [] };
              }
            },
          }),
        ),
    });

    liveToolEffect(sctx, {
      label: "dsh-free-mini-search: x_trends",
      logger: ctx.logger,
      getEnabled: () => liveCfg().xTrends !== false,
      register: () =>
        registerTool(
          defineTool({
            name: "x_trends",
            description:
              "Get current trending topics on X/Twitter or Bluesky through the free FxEmbed API (no API key).",
            parameters: {
              platform: {
                type: "string",
                enum: ["twitter", "bluesky"],
                description: "Which platform's trends to fetch. Default twitter.",
              },
              count: {
                type: "number",
                description: "Number of trends to return (1-50). Default 20.",
              },
            },
            output: {
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  error: { type: "string" },
                  platform: { type: "string" },
                  trends: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        name: { type: "string" },
                        rank: { type: "string" },
                        context: { type: "string" },
                      },
                    },
                  },
                },
              },
              render(args, value) {
                if (value?.error) {
                  return [{ type: "text", text: `x_trends failed: ${value.error}` }];
                }
                const trends = Array.isArray(value?.trends) ? value.trends : [];
                if (trends.length === 0) {
                  return [
                    { type: "text", text: `No trends returned for ${value?.platform ?? "the platform"}.` },
                  ];
                }
                const lines = trends.map((trend) => {
                  const rank = trend.rank ? `${trend.rank}. ` : "";
                  return `${rank}${trend.name}${trend.context ? ` — ${trend.context}` : ""}`;
                });
                return [
                  { type: "text", text: `Trending on ${value?.platform ?? "the platform"}:\n${lines.join("\n")}` },
                ];
              },
            },
            async execute(args) {
              const platform = args?.platform === "bluesky" ? "bluesky" : "twitter";
              const count = clampInt(args?.count, 1, 50, 20);
              try {
                const json = await (platform === "bluesky" ? fxBlueskyClient() : fxTwitterClient()).get(
                  "/2/trends",
                  { type: "trending", count },
                  null,
                );
                const trends = (Array.isArray(json?.trends) ? json.trends : []).map((trend) => ({
                  name: String(trend?.name ?? ""),
                  rank: trend?.rank !== undefined && trend?.rank !== null ? String(trend.rank) : "",
                  context: typeof trend?.context === "string" ? trend.context : "",
                }));
                return { platform, trends };
              } catch (error) {
                return { error: describeFxError(error), platform, trends: [] };
              }
            },
          }),
        ),
    });
  });

  // Provider takeover — only while the selection is unset or dangling (points
  // at a provider id that is not registered, e.g. left behind by a disabled
  // plugin). Registered providers — even unavailable ones — are an explicit
  // choice and are never overwritten.
  ctx.inject(["settings"], (sctx) => {
    // The client half ships this plugin's settings page, so Settings should
    // not also generate one from the schema.
    if (typeof sctx.settings?.configure === "function") {
      sctx.effect(() => sctx.settings.configure({ auto: false }, ctx.fiber));
    }

    const web = ctx.web;
    const readCurrent = (key) => {
      const ref = web.config?.[key];
      if (ref && typeof ref.get === "function") return ref.get();
      return key === "searchProvider" ? web.searchProviderId : web.fetchProviderId;
    };
    let list = null;
    try {
      list = web.listProviders?.();
    } catch {
      list = null;
    }
    const registeredIds = (capability) =>
      new Set((Array.isArray(list?.[capability]) ? list[capability] : []).map((p) => p?.id));
    const searchRegistered = registeredIds("search");
    const fetchRegistered = registeredIds("fetch");
    const takeOver = (key, registered) => {
      const current = readCurrent(key);
      if (current === undefined || current === null || current === "") return true; // unset
      if (list === null) return false; // cannot tell dangling from registered — leave it
      return !registered.has(String(current)); // dangling reference
    };
    const ops = [];
    if (takeOver("searchProvider", searchRegistered)) {
      ops.push({ op: "set", path: ["searchProvider"], value: SEARCH_PROVIDER_ID });
    }
    if (liveCfg().takeOverFetch !== false && takeOver("fetchProvider", fetchRegistered)) {
      ops.push({ op: "set", path: ["fetchProvider"], value: FETCH_PROVIDER_ID });
    }
    if (ops.length === 0) {
      ctx.logger?.info?.(
        `dsh-free-mini-search: search="${readCurrent("searchProvider")}" fetch="${readCurrent("fetchProvider")}" already configured — not taking over`,
      );
      return;
    }
    if (typeof sctx.settings?.mutate !== "function") {
      ctx.logger?.warn?.("dsh-free-mini-search: cannot take over the web providers — the settings service is unavailable");
      return;
    }
    // Defer out of the current tick: when this plugin is (re)loaded through
    // HMR, apply runs inside an HMR transaction and settings.mutate refuses
    // nested transactions. Retry a few times in case the transaction outlives
    // the first macrotask.
    const attemptMutate = (attempt) => {
      void Promise.resolve(sctx.settings.mutate("web", ops))
        .then(() => {
          ctx.logger?.info?.(
            `dsh-free-mini-search: took over web providers — ${ops.map((op) => `${op.path[0]}=${op.value}`).join(", ")}`,
          );
        })
        .catch((error) => {
          const message = String(error?.message ?? error);
          if (attempt < 4 && /transaction/i.test(message)) {
            setTimeout(() => attemptMutate(attempt + 1), 500 * attempt);
            return;
          }
          ctx.logger?.warn?.(
            `dsh-free-mini-search: could not write the web provider selection — ${message}`,
          );
        });
    };
    setTimeout(() => attemptMutate(1), 0);
  });
}

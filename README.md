# dsh-free-mini-search

English | [中文](README.zh.md)

Minimal web search and fetch providers for DeepSeek Harness, reduced from
[dsh-free-search](https://github.com/DDDMUC/dsh-free-search) (MIT) to five
keyless engines (Bing, DuckDuckGo, SearXNG, AnySearch, Bluesky), three
optional keyed API engines (Tavily, Firecrawl, Exa), and a direct-connect
fetch provider. It reuses the host `web_search` / `web_fetch` tools and adds
three optional X / Bluesky tools backed by the free, keyless FxEmbed APIs,
with a compact settings panel for engine selection, cache TTL, API keys and
  the new features.

## Install

Works on both the desktop and WEB editions (pure JS, no platform dependencies, no build step). Three methods, pick one:

1. **Plugin page "Add plugin" dialog (recommended)**: npm package name `dsh-free-mini-search`, or GitHub repo `yvaine2007/dsh-free-mini-search`, or a local directory path.

2. **Terminal command** (requires the `dsh` CLI; desktop profile is named `desktop`, WEB profile is named `web`):

   ```sh
   dsh plugin --profile desktop add dsh-free-mini-search
   ```

   For a GitHub source, the cloned local path also works: `dsh plugin --profile desktop add /path/to/dsh-free-mini-search`.

3. **Manual** (without the CLI): add `"dsh-free-mini-search": "latest"` (or `link:/path/to/dsh-free-mini-search`) to `dependencies` in the profile's `package.json`, and add `"dsh-free-mini-search"` to the `dsh.profile.bundles` array.

After installing, quit and restart DeepSeek Harness completely (the registry is rebuilt); for the WEB edition, do the same on its server-side profile.

Requires Node 22+ and DSH ^0.3.0-rc.4. Keyless engines work out of the box; optional keys are documented in the Configuration section.

## What it registers

- **`mini-search`** (WebSearchProvider): chains
  `tavily → firecrawl → exa → bing → ddg → searxng → anysearch → bluesky`
  (order configurable). Keyed engines without a configured key are skipped at
  zero cost. Failed engines get a cooldown (bot-wall/quota: 10 min,
  transient: 60 s) and the chain advances. Results are deduped by URL,
  capped, sanitized (lone surrogates stripped), and cached in-process for
  5 minutes.
- **`mini-fetch`** (WebFetchProvider): direct HTTP(S) fetch with SSRF-safe DNS
  (private/loopback/link-local/multicast ranges blocked, every redirect hop
  re-validated), gzip/deflate/br decoding, 800 KB body cap, 30 s timeout.
  X/Twitter post and profile URLs are read through the FxTwitter API first
  (direct fetch hits a login wall); other URLs use the direct path.
- **Three optional tools** — `x_read`, `bluesky_search` and `x_trends`,
  registered on the host tools service and individually toggleable
  (see [X / Bluesky tools](#x--bluesky-tools-v03)).

Neither id clashes with the host built-ins, so both can coexist with the
official providers. The plugin takes over `web.searchProvider` /
`web.fetchProvider` **only while they are unset or dangling** (pointing at a
provider that is no longer registered, e.g. left behind by a disabled plugin);
explicit selections are never overwritten.

## Settings panel

Plugins page → **dsh-free-mini-search** → the row's configure button opens the
settings panel. It edits the volatile fields of the row config, and saves
take effect immediately — no plugin reload, no restart:

- **Engines** — checkboxes for all eight engines; the list order is the
  fallback order. Unchecking an engine removes it from the chain at once.
- **API keys** — Tavily / Firecrawl / Exa key slots with configured/not-set
  badges, a clear button, and environment-variable fallback notes. Keys are
  stored in the profile configuration file (the `cordis.patch.yml` override
  layer, plaintext) — the same place dsh-free-search kept them; they never
  leave this machine except to the matching engine's official API.
- **Cache TTL** — 0–60 minutes; 0 disables caching.
- **X / Bluesky** — three toggles (X reader, Bluesky search, trends) that
  apply as soon as you save, plus two optional text fields pointing at
  self-hosted FxEmbed instances.

Saves go through the host settings service, so the usual conflict handling
applies: if another window changed the configuration first, the panel
refreshes and asks you to retry. Fields not shown in the panel (cooldowns,
Bing market, fetch limits, `searxngInstances`, `anysearchApiKey`,
`takeOverFetch`) remain patch-file only.

## Configuration (cordis.patch.yml row `dsh-free-mini-search`)

| Key | Default | Meaning |
| --- | --- | --- |
| `engines` | `[tavily, firecrawl, exa, bing, ddg, searxng, anysearch]` | engine chain, first usable wins; keyless engines are skipped when their key is missing |
| `cacheMinutes` | `5` | in-process result cache TTL (0 disables) |
| `botWallCooldownMs` | `600000` | cooldown after captcha/rate-limit |
| `transientCooldownMs` | `60000` | cooldown after network/5xx errors |
| `bingMarket` | `""` | Bing market param; left empty by default (mkt=zh-CN can return empty SERPs on some exit IPs) |
| `searxngInstances` | `null` | custom SearXNG instance list |
| `anysearchApiKey` | `""` | anonymous tier when empty |
| `tavilyApiKey` | `""` | Tavily key; falls back to `TAVILY_API_KEY` env; engine skipped when empty |
| `firecrawlApiKey` | `""` | Firecrawl key; falls back to `FIRECRAWL_API_KEY` env; engine skipped when empty |
| `exaApiKey` | `""` | Exa key; falls back to `EXA_API_KEY` env; engine skipped when empty |
| `takeOverFetch` | `true` | write `web.fetchProvider` when unset |
| `fetchMaxBytes` | `800000` | fetch body cap |
| `fetchTimeoutMs` | `30000` | fetch timeout |
| `xReader` | `true` | read X post/profile URLs via FxTwitter (fetch provider + `x_read` tool) |
| `blueskySearch` | `true` | Bluesky search engine + `bluesky_search` tool |
| `xTrends` | `true` | `x_trends` tool |
| `fxApiBase` | `""` | FxTwitter API base; empty = official public instance |
| `fxBsApiBase` | `""` | FxBluesky API base; empty = official public instance |

`engines`, `cacheMinutes`, `tavilyApiKey`, `firecrawlApiKey`, `exaApiKey`,
`xReader`, `blueskySearch`, `xTrends`, `fxApiBase` and `fxBsApiBase` are
**volatile** fields: the settings panel edits them and saves apply without a
plugin reload. Every other key is patch-file only.

### Keyed engine notes

- **Tavily** — `POST https://api.tavily.com/search`, `search_depth: basic`,
  15 s timeout. Keys from <https://app.tavily.com>.
- **Firecrawl** — `POST https://api.firecrawl.dev/v2/search`, 20 s timeout.
  Keys from <https://firecrawl.dev>.
- **Exa** — `POST https://api.exa.ai/search`, `type: auto` with highlights,
  20 s timeout; HTTP 402 is reported as a quota/billing issue. Keys from
  <https://dashboard.exa.ai>.
- Keys are read from the config row first, then from the host process
  environment (`TAVILY_API_KEY` / `FIRECRAWL_API_KEY` / `EXA_API_KEY`).
  An invalid key (HTTP 401/402/403) triggers the 10-minute quota cooldown so
  the chain falls through to the keyless engines instead of retrying.

## X / Bluesky tools (v0.3)

Backed by the FxEmbed public APIs
([FxTwitter](https://github.com/FxEmbed/FxTwitter),
[FxBluesky](https://github.com/FxEmbed/FxBluesky)) — free, keyless, no
login. All three tools are registered on the host tools service and can be
toggled off in the settings panel; toggles apply as soon as you save.

- **`x_read`** — reads an X/Twitter post or profile. Accepts a post URL
  (`x.com/.../status/...`), a bare numeric post ID, or a `@handle`. Returns
  the full text, engagement stats and media URLs; `include_thread` adds the
  thread context, and profile lookups can include recent posts. The fetch
  provider (`web_fetch`) uses the same path, so fetching an X link just
  works.
- **`bluesky_search`** — keyword search over Bluesky posts, returned as
  url/title/snippet sources with cursor pagination. Bluesky also joins the
  `mini-search` engine chain as a keyless engine.
- **`x_trends`** — current trending topics on X or Bluesky. Note: the public
  FxTwitter instance serves one fixed region (verified: no region/`woeid`
  parameter is honored), so country-specific lists (e.g. China trends) are
  not available through it.

**Rate limits**: the public FxEmbed instances are free but rate-limited to
**1,000 requests per minute per IP**
([official docs](https://docs.fxembed.com/api/introduction)). That is far
beyond typical agent usage; if it is ever exceeded the API answers HTTP 429,
which the plugin treats as a quota failure — engines enter a cooldown and the
search chain advances, and the tools report the error as-is. Heavy users can
self-host FxEmbed and point `fxApiBase` / `fxBsApiBase` at their own instance.

Upstream reality check (December 2026): FxTwitter's keyword-search endpoints
are disabled upstream (HTTP 503), so X keyword search is not offered — use
`web_search` for that. The public FxBluesky instance's `/2/search` endpoint
was returning HTTP 500 (upstream outage) at the time of writing; the tool
and engine report the error gracefully and the search chain falls through to
the remaining engines. Both projects are open source and self-hostable —
point `fxApiBase` / `fxBsApiBase` at your own instance to restore any
impaired endpoint.

## Known limitations (vs dsh-free-search)

- No proxy support (uses the global fetch / undici; environment proxies are
  not applied to search requests). Raw `node:https` sockets were observed to
  be dropped by some network egresses while undici succeeds, so the fetch
  provider deliberately uses global fetch.
- No per-request time-range filters (the host `web_search` contract carries
  only query + maxResults).
- No domain blocklist, no engine test tooling.
- The SSRF check resolves DNS before undici connects, so a small DNS-rebinding
  window exists between check and connect (acceptable for personal use).
- Provider takeover writes `web.searchProvider` / `web.fetchProvider` through
  `settings.mutate`. When the plugin is (re)loaded via HMR, the settings
  service may reject the write with "HMR transactions cannot be nested"; the
  takeover retries a few times, and if it still fails you can pick
  "DSH Free Mini Search" manually in Settings → Web Search, or restart the host.
- Takeover treats a configured provider id that is no longer registered (a
  dangling reference, e.g. left behind by a disabled plugin) as take-over-able.

## Development notes

- The `Config` export needs `@deepseek-ai/schemastery` (the host's schema
  library). For a linked checkout, run `pnpm install` in this directory so it
  materializes under `node_modules/`; normally installed copies resolve it
  from the host install scope.
- `tools/smoke.mjs` exercises the lib modules outside the plugin with the
  bundled node (`node tools/smoke.mjs`).
- `defineTool` comes from `@deepseek-ai/dsh-tools`, declared as an *optional*
  peer dependency: the tools section registers only when the host provides
  the service, so the plugin still works (search + fetch only) on hosts
  without it.

## License

MIT - see [LICENSE](LICENSE).

This project is a minimal re-implementation derived from
[dsh-free-search](https://github.com/DDDMUC/dsh-free-search) by DDDMUC
(MIT License, (c) 2026 dsh-free-search contributors). The SSRF-safe DNS
resolution design in lib/ssrf.js follows the same approach as upstream.

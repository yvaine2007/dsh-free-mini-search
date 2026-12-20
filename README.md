# dsh-free-mini-search

English | [中文](README.zh.md)

Minimal web search and fetch providers for DeepSeek Harness, reduced from
[dsh-free-search](https://github.com/DDDMUC/dsh-free-search) (MIT) to four
keyless engines (Bing, DuckDuckGo, SearXNG, AnySearch), three optional keyed
API engines (Tavily, Firecrawl, Exa), and a direct-connect fetch provider.
No extra tools — it reuses the host `web_search` / `web_fetch` tools, with a
compact settings panel for engine selection, cache TTL and API keys.

## What it registers

- **`mini-search`** (WebSearchProvider): chains
  `tavily → firecrawl → exa → bing → ddg → searxng → anysearch` (order
  configurable). Keyed engines without a configured key are skipped at zero
  cost. Failed engines get a cooldown (bot-wall/quota: 10 min, transient:
  60 s) and the chain advances. Results are deduped by URL, capped, sanitized
  (lone surrogates stripped), and cached in-process for 5 minutes.
- **`mini-fetch`** (WebFetchProvider): direct HTTP(S) fetch with SSRF-safe DNS
  (private/loopback/link-local/multicast ranges blocked, every redirect hop
  re-validated), gzip/deflate/br decoding, 800 KB body cap, 30 s timeout.

Neither id clashes with the host built-ins, so both can coexist with the
official providers. The plugin takes over `web.searchProvider` /
`web.fetchProvider` **only while they are unset or dangling** (pointing at a
provider that is no longer registered, e.g. left behind by a disabled plugin);
explicit selections are never overwritten.

## Settings panel

Plugins page → **dsh-free-mini-search** → the row's configure button opens the
settings panel. It edits the volatile fields of the row config, and saves
take effect immediately — no plugin reload, no restart:

- **Engines** — checkboxes for all seven engines; the list order is the
  fallback order. Unchecking an engine removes it from the chain at once.
- **API keys** — Tavily / Firecrawl / Exa key slots with configured/not-set
  badges, a clear button, and environment-variable fallback notes. Keys are
  stored in the profile configuration file (the `cordis.patch.yml` override
  layer, plaintext) — the same place dsh-free-search kept them; they never
  leave this machine except to the matching engine's official API.
- **Cache TTL** — 0–60 minutes; 0 disables caching.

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

`engines`, `cacheMinutes`, `tavilyApiKey`, `firecrawlApiKey` and `exaApiKey`
are **volatile** fields: the settings panel edits them and saves apply
without a plugin reload. Every other key is patch-file only.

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

## License

MIT - see [LICENSE](LICENSE).

This project is a minimal re-implementation derived from
[dsh-free-search](https://github.com/DDDMUC/dsh-free-search) by DDDMUC
(MIT License, (c) 2026 dsh-free-search contributors). The SSRF-safe DNS
resolution design in lib/ssrf.js follows the same approach as upstream.

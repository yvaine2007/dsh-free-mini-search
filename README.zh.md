# dsh-free-mini-search

[English](README.md) | **中文**

DeepSeek Harness 的极简网页搜索与抓取提供方，由
[dsh-free-search](https://github.com/DDDMUC/dsh-free-search)（MIT）精简而来：
四个免密钥引擎（Bing、DuckDuckGo、SearXNG、AnySearch）、三个可选密钥 API
引擎（Tavily、Firecrawl、Exa），以及一个直连抓取提供方。不新增任何工具——
复用宿主的 `web_search` / `web_fetch` 工具，并配一个紧凑的设置面板，用于
引擎选择、缓存 TTL 与 API 密钥。

## 注册了什么

- **`mini-search`**（WebSearchProvider）：按
  `tavily → firecrawl → exa → bing → ddg → searxng → anysearch` 链式回退
  （顺序可配置）。未配置密钥的密钥型引擎会被零成本跳过。失败的引擎进入冷却
  （反爬/配额：10 分钟；瞬时错误：60 秒），链条继续向后推进。结果按 URL 去重、
  限量、净化（剥离孤立代理对），并在进程内缓存 5 分钟。
- **`mini-fetch`**（WebFetchProvider）：直连 HTTP(S) 抓取，带 SSRF 安全 DNS
  （屏蔽私网/回环/链路本地/组播网段，每一跳重定向都重新校验）、gzip/deflate/br
  解码、800 KB 响应体上限、30 秒超时。

两个 id 都不与宿主内置冲突，因此可与官方提供方共存。插件**仅当
`web.searchProvider` / `web.fetchProvider` 未设置或悬空时**（指向一个已不再
注册的提供方，例如被禁用插件遗留的引用）才接管它们；显式选择永远不会被覆盖。

## 设置面板

插件页面 → **dsh-free-mini-search** → 该行的配置按钮打开设置面板。它编辑行
配置中的易变字段，保存立即生效——无需重载插件、无需重启：

- **引擎（Engines）**——全部七个引擎的复选框；列表顺序即回退顺序。取消勾选
  某引擎会立即将其从链中移除。
- **API 密钥**——Tavily / Firecrawl / Exa 密钥槽位，带「已配置/未设置」徽标、
  清除按钮，以及环境变量回退说明。密钥保存在配置文件里（`cordis.patch.yml`
  覆盖层，明文）——与 dsh-free-search 存放密钥的位置相同；除发往对应引擎的
  官方 API 外，绝不离开本机。
- **缓存 TTL（Cache TTL）**——0–60 分钟；0 表示禁用缓存。

保存通过宿主设置服务进行，因此适用常规的冲突处理：若另一个窗口先修改了配置，
面板会刷新并要求你重试。面板中未显示的字段（冷却、Bing 市场、抓取限制、
`searxngInstances`、`anysearchApiKey`、`takeOverFetch`）仍只能在补丁文件中配置。

## 配置（cordis.patch.yml 行 `dsh-free-mini-search`）

| 键 | 默认值 | 含义 |
| --- | --- | --- |
| `engines` | `[tavily, firecrawl, exa, bing, ddg, searxng, anysearch]` | 引擎链，第一个可用者胜出；密钥型引擎在缺密钥时被跳过 |
| `cacheMinutes` | `5` | 进程内结果缓存 TTL（0 禁用） |
| `botWallCooldownMs` | `600000` | 验证码/限流后的冷却 |
| `transientCooldownMs` | `60000` | 网络/5xx 错误后的冷却 |
| `bingMarket` | `""` | Bing 市场参数；默认留空（某些出口 IP 上 mkt=zh-CN 会返回空结果页） |
| `searxngInstances` | `null` | 自定义 SearXNG 实例列表 |
| `anysearchApiKey` | `""` | 留空时使用匿名层 |
| `tavilyApiKey` | `""` | Tavily 密钥；回退到 `TAVILY_API_KEY` 环境变量；留空时引擎被跳过 |
| `firecrawlApiKey` | `""` | Firecrawl 密钥；回退到 `FIRECRAWL_API_KEY` 环境变量；留空时引擎被跳过 |
| `exaApiKey` | `""` | Exa 密钥；回退到 `EXA_API_KEY` 环境变量；留空时引擎被跳过 |
| `takeOverFetch` | `true` | 未设置时写入 `web.fetchProvider` |
| `fetchMaxBytes` | `800000` | 抓取响应体上限 |
| `fetchTimeoutMs` | `30000` | 抓取超时 |

`engines`、`cacheMinutes`、`tavilyApiKey`、`firecrawlApiKey` 和 `exaApiKey`
是**易变**字段：设置面板可编辑它们，保存无需重载插件即可生效。其余键只能在
补丁文件中配置。

### 密钥型引擎说明

- **Tavily**——`POST https://api.tavily.com/search`，`search_depth: basic`，
  15 秒超时。密钥来自 <https://app.tavily.com>。
- **Firecrawl**——`POST https://api.firecrawl.dev/v2/search`，20 秒超时。
  密钥来自 <https://firecrawl.dev>。
- **Exa**——`POST https://api.exa.ai/search`，`type: auto` 并带 highlights，
  20 秒超时；HTTP 402 会被报告为配额/计费问题。密钥来自
  <https://dashboard.exa.ai>。
- 密钥先从配置行读取，再从宿主进程环境读取（`TAVILY_API_KEY` /
  `FIRECRAWL_API_KEY` / `EXA_API_KEY`）。无效密钥（HTTP 401/402/403）会触发
  10 分钟配额冷却，使链条落到免密钥引擎，而不是反复重试。

## 已知限制（对比 dsh-free-search）

- 不支持代理（使用全局 fetch / undici；环境代理不会应用于搜索请求）。曾观察到
  原始 `node:https` 套接字被某些网络出口丢弃、而 undici 成功，因此抓取提供方
  刻意使用全局 fetch。
- 不支持按请求的时间范围过滤（宿主 `web_search` 契约只携带 query + maxResults）。
- 没有域名黑名单，没有引擎测试工具。
- SSRF 检查在 undici 连接之前解析 DNS，因此检查与连接之间存在一个小的 DNS
  重绑定窗口（个人使用可接受）。
- 提供方接管通过 `settings.mutate` 写入 `web.searchProvider` /
  `web.fetchProvider`。当插件经 HMR（重新）加载时，设置服务可能以
  「HMR transactions cannot be nested」拒绝写入；接管会重试几次，若仍失败，你
  可以在 设置 → 网页搜索 中手动选择 "DSH Free Mini Search"，或重启宿主。
- 接管会把一个已配置但已不再注册的提供方 id（悬空引用，例如被禁用插件遗留）
  视为可接管。

## 开发说明

- `Config` 导出需要 `@deepseek-ai/schemastery`（宿主的 schema 库）。对于链接
  检出，请在本目录运行 `pnpm install`，使其物化到 `node_modules/` 下；正常安装
  的副本则从宿主安装作用域解析。
- `tools/smoke.mjs` 用捆绑的 node 在插件之外演练 lib 模块
  （`node tools/smoke.mjs`）。

## 许可证

MIT——见 [LICENSE](LICENSE)。

本项目是基于 [dsh-free-search](https://github.com/DDDMUC/dsh-free-search)
（MIT 许可证，© 2026 dsh-free-search 贡献者）的极简重实现。lib/ssrf.js 中的
SSRF 安全 DNS 解析设计与上游一致。
# dsh-free-mini-search

[English](README.md) | **中文**

DeepSeek Harness 的极简网页搜索与抓取提供方，由
[dsh-free-search](https://github.com/DDDMUC/dsh-free-search)（MIT）精简而来：
五个免密钥引擎（Bing、DuckDuckGo、SearXNG、AnySearch、Bluesky）、三个可选
密钥 API 引擎（Tavily、Firecrawl、Exa），以及一个直连抓取提供方。复用宿主的
`web_search` / `web_fetch` 工具，并新增三个可选的 X / Bluesky 工具（基于免费、
免密钥的 FxEmbed 公共 API），配一个紧凑的设置面板，用于引擎选择、缓存 TTL、
  API 密钥与新功能开关。

## 安装 / Install

桌面版与 WEB 版通用（纯 JS，无平台依赖、无需构建）。三种方式任选其一：

1. **插件页「添加插件」对话框（推荐）**：填 npm 包名 `dsh-free-mini-search`，或 GitHub 仓库地址 `yvaine2007/dsh-free-mini-search`，或本地目录路径。

2. **终端命令**（需 `dsh` CLI；桌面版 profile 名为 `desktop`，WEB 版为 `web`）：

   ```sh
   dsh plugin --profile desktop add dsh-free-mini-search
   ```

   也可用 GitHub 源克隆后的本地路径：`dsh plugin --profile desktop add /path/to/dsh-free-mini-search`。

3. **手动**（无 CLI 时）：在 profile 的 `package.json` 的 `dependencies` 加 `"dsh-free-mini-search": "latest"`（或 `link:/path/to/dsh-free-mini-search`），并把 `"dsh-free-mini-search"` 加进 `dsh.profile.bundles` 数组。

安装后完全退出并重启 DeepSeek Harness（注册表重建）；WEB 版在其服务端 profile 上同样操作。

要求 Node 22+、DSH ^0.3.0-rc.4。免密钥引擎开箱即用；可选密钥见「配置」一节。

## 注册了什么

- **`mini-search`**（WebSearchProvider）：按
  `tavily → firecrawl → exa → bing → ddg → searxng → anysearch → bluesky`
  链式回退（顺序可配置）。未配置密钥的密钥型引擎会被零成本跳过。失败的引擎
  进入冷却（反爬/配额：10 分钟；瞬时错误：60 秒），链条继续向后推进。结果按
  URL 去重、限量、净化（剥离孤立代理对），并在进程内缓存 5 分钟。
- **`mini-fetch`**（WebFetchProvider）：直连 HTTP(S) 抓取，带 SSRF 安全 DNS
  （屏蔽私网/回环/链路本地/组播网段，每一跳重定向都重新校验）、gzip/deflate/br
  解码、800 KB 响应体上限、30 秒超时。
  X/Twitter 帖子与主页 URL 会优先经 FxTwitter API 读取（直连会撞上登录墙）；
  其余 URL 走直连路径。
- **三个可选工具**——`x_read`、`bluesky_search` 与 `x_trends`，注册在宿主
  工具服务上，可单独开关（见下文「X / Bluesky 工具」）。

两个 id 都不与宿主内置冲突，因此可与官方提供方共存。插件**仅当
`web.searchProvider` / `web.fetchProvider` 未设置或悬空时**（指向一个已不再
注册的提供方，例如被禁用插件遗留的引用）才接管它们；显式选择永远不会被覆盖。

## 设置面板

插件页面 → **dsh-free-mini-search** → 该行的配置按钮打开设置面板。它编辑行
配置中的易变字段，保存立即生效——无需重载插件、无需重启：

- **引擎（Engines）**——全部八个引擎的复选框；列表顺序即回退顺序。取消勾选
  某引擎会立即将其从链中移除。
- **API 密钥**——Tavily / Firecrawl / Exa 密钥槽位，带「已配置/未设置」徽标、
  清除按钮，以及环境变量回退说明。密钥保存在配置文件里（`cordis.patch.yml`
  覆盖层，明文）——与 dsh-free-search 存放密钥的位置相同；除发往对应引擎的
  官方 API 外，绝不离开本机。
- **缓存 TTL（Cache TTL）**——0–60 分钟；0 表示禁用缓存。
- **X / Bluesky**——三个开关（X 读取、Bluesky 搜索、趋势），保存后立即生效；
  另有两个可选文本框，可指向自托管的 FxEmbed 实例。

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
| `xReader` | `true` | 经 FxTwitter 读取 X 帖子/主页 URL（fetch 提供方 + `x_read` 工具） |
| `blueskySearch` | `true` | Bluesky 搜索引擎 + `bluesky_search` 工具 |
| `xTrends` | `true` | `x_trends` 工具 |
| `fxApiBase` | `""` | FxTwitter API 地址；留空 = 官方公共实例 |
| `fxBsApiBase` | `""` | FxBluesky API 地址；留空 = 官方公共实例 |

`engines`、`cacheMinutes`、`tavilyApiKey`、`firecrawlApiKey`、`exaApiKey`、
`xReader`、`blueskySearch`、`xTrends`、`fxApiBase` 和 `fxBsApiBase`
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

## X / Bluesky 工具（v0.3）

基于 FxEmbed 公共 API
（[FxTwitter](https://github.com/FxEmbed/FxTwitter)、
[FxBluesky](https://github.com/FxEmbed/FxBluesky)）——免费、免密钥、无需
登录。三个工具都注册在宿主工具服务上，可在设置面板中单独关闭；开关保存后
立即生效。

- **`x_read`**——读取 X/Twitter 帖子或主页。接受帖子 URL
  （`x.com/.../status/...`）、纯数字帖子 ID 或 `@handle`。返回完整正文、
  互动数据与媒体链接；`include_thread` 可附带上下文线程，主页查询可附带
  近期帖子。fetch 提供方（`web_fetch`）走同一条路径，因此抓取 X 链接
  开箱即用。
- **`bluesky_search`**——Bluesky 帖子关键词搜索，以 url/标题/摘要形式
  返回来源，支持游标分页。Bluesky 同时作为免密钥引擎加入 `mini-search`
  引擎链。
- **`x_trends`**——X 或 Bluesky 的当前趋势话题。注意：FxTwitter 公共实例
  只返回固定地区的榜单（实测不接受任何地区/`woeid` 参数），因此无法通过
  它查看分国家榜单（如中文榜/X 中国趋势）。

**额度说明**：FxEmbed 公共实例免费，但有速率限制——**每 IP 每分钟
1000 次请求**（[官方文档](https://docs.fxembed.com/api/introduction)）。
这一额度远超普通 Agent 使用场景；若真的超限，API 会返回 HTTP 429，
插件将其按配额型故障处理——引擎进入冷却并顺延到下一引擎，工具如实
报错。重度使用可自托管 FxEmbed，并把 `fxApiBase` / `fxBsApiBase` 指向
自己的实例。

上游现状核查（2026 年 12 月）：FxTwitter 的关键词搜索端点已被上游停用
（HTTP 503），因此本插件不提供 X 关键词搜索——请用 `web_search`。撰写时
FxBluesky 公共实例的 `/2/search` 端点正返回 HTTP 500（上游故障）；工具与
引擎会优雅地上报错误，搜索链继续落到其余引擎。两个项目均开源且可自托管——
把 `fxApiBase` / `fxBsApiBase` 指向你自己的实例即可恢复任何受损端点。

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
- `defineTool` 来自 `@deepseek-ai/dsh-tools`，声明为*可选* peer 依赖：
  只有宿主提供工具服务时才注册工具部分，因此在不提供该服务的宿主上插件
  仍可工作（仅搜索 + 抓取）。

## 许可证

MIT——见 [LICENSE](LICENSE)。

本项目是基于 [dsh-free-search](https://github.com/DDDMUC/dsh-free-search)
（MIT 许可证，© 2026 dsh-free-search 贡献者）的极简重实现。lib/ssrf.js 中的
SSRF 安全 DNS 解析设计与上游一致。

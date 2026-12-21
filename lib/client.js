// dsh-free-mini-search — settings page for the Plugins row.
//
// Hand-written React (no build step), registered on the plugins.row.config
// slot for the dsh-free-mini-search row. Mirrors the host Config schema in
// lib/index.js: engines, cacheMinutes and the three keyed-engine API keys are
// volatile fields, editable here and applied live. Saves go through the
// shared settings form (slotProps.form), which persists them as profile
// override layers; secret values never ride the form snapshot — presence is
// read from the settings describe view and shown as 已设置/未设置 badges.
window.__ModuleLoader__.load({
  id: "@local/dsh-free-mini-search",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    const react = require("react");
    const h = react.createElement;

    const NS = "dsh-free-mini-search";
    const ROW_KEY = "@local/dsh-free-mini-search#dsh-free-mini-search";

    // Canonical engine order — also the fallback order written back on save.
    const ENGINES = [
      { id: "tavily", zh: "Tavily（API Key）", en: "Tavily (API key)" },
      { id: "firecrawl", zh: "Firecrawl（API Key）", en: "Firecrawl (API key)" },
      { id: "exa", zh: "Exa（API Key）", en: "Exa (API key)" },
      { id: "bing", zh: "Bing（免 Key）", en: "Bing (keyless)" },
      { id: "ddg", zh: "DuckDuckGo（免 Key）", en: "DuckDuckGo (keyless)" },
      { id: "searxng", zh: "SearXNG（免 Key）", en: "SearXNG (keyless)" },
      { id: "anysearch", zh: "AnySearch（免 Key）", en: "AnySearch (keyless)" },
      { id: "bluesky", zh: "Bluesky（免 Key）", en: "Bluesky (keyless)" },
    ];

    const KEY_FIELDS = [
      { field: "tavilyApiKey", label: "Tavily", env: "TAVILY_API_KEY" },
      { field: "firecrawlApiKey", label: "Firecrawl", env: "FIRECRAWL_API_KEY" },
      { field: "exaApiKey", label: "Exa", env: "EXA_API_KEY" },
    ];

    const STR = {
      zh: {
        summary: "搜索引擎与 API Key 设置",
        enginesTitle: "搜索引擎",
        enginesHint:
          "勾选参与搜索的引擎，列表顺序即回退顺序；需要 API Key 的引擎在未配置 Key 时自动跳过，不影响其他引擎。",
        keysTitle: "API Key",
        keysHint:
          "Key 保存在本机配置文件中，仅发送给对应引擎的官方 API；留空则回退到宿主进程的同名环境变量。",
        keySet: "已设置",
        keyUnset: "未设置",
        keyPlaceholder: "输入新的 API Key",
        keyUnchangedHint: "留空保存 = 保持不变",
        clearKey: "清除",
        keyCleared: "已清除该 Key",
        envHint: (env) => `环境变量回退：${env}`,
        cacheTitle: "搜索结果缓存",
        cacheHint: "相同查询在缓存期内直接返回（0–60 分钟，0 = 不缓存）。",
        xTitle: "X / Bluesky 功能",
        xHint:
          "基于 FxEmbed 公共 API（免费、免 Key）。X 关键词搜索已被上游停用，这里提供的是：X 帖子/主页读取（web_fetch 增强 + x_read 工具）、Bluesky 关键词搜索（搜索引擎 + bluesky_search 工具）、趋势（x_trends 工具）。开关保存后立即生效。",
        xReaderLabel: "读取 X 帖子与主页（web_fetch 增强 + x_read 工具）",
        blueskySearchLabel: "Bluesky 关键词搜索（搜索引擎 + bluesky_search 工具）",
        xTrendsLabel: "X / Bluesky 趋势（x_trends 工具）",
        apiBaseTitle: "FxEmbed API 地址（可选）",
        apiBaseHint:
          "留空使用官方公共实例（api.fxtwitter.com / api.fxbsky.app）；也可改为自托管实例地址。",
        fxApiBaseLabel: "FxTwitter API",
        fxBsApiBaseLabel: "FxBluesky API",
        save: "保存",
        saving: "保存中…",
        saved: "已保存，立即生效",
        nothingToSave: "没有需要保存的修改",
        saveFailed: "保存失败",
        conflict: "保存未生效：配置可能已被其他窗口修改，页面已刷新，请重试",
        dirty: "有未保存的修改",
        readOnly: "当前配置为只读",
        loading: "正在加载配置…",
        unavailable: "配置页不可用：插件未激活，或宿主未开放该插件的配置写入",
      },
      en: {
        summary: "Search engines & API keys",
        enginesTitle: "Search engines",
        enginesHint:
          "Pick the engines that join a search; the list order is the fallback order. Keyed engines are skipped for free while no key is configured.",
        keysTitle: "API keys",
        keysHint:
          "Keys are stored in the local configuration file and sent only to the matching engine's official API; an empty key falls back to the host process environment variable of the same name.",
        keySet: "configured",
        keyUnset: "not set",
        keyPlaceholder: "Enter a new API key",
        keyUnchangedHint: "leave empty to keep the current key",
        clearKey: "Clear",
        keyCleared: "Key cleared",
        envHint: (env) => `Environment fallback: ${env}`,
        cacheTitle: "Result cache",
        cacheHint: "Identical queries are served from cache (0–60 minutes, 0 = off).",
        xTitle: "X / Bluesky features",
        xHint:
          "Powered by the free, keyless FxEmbed public APIs. X keyword search is disabled upstream, so what is offered here is: X post/profile reading (web_fetch enhancement + x_read tool), Bluesky keyword search (search engine + bluesky_search tool) and trends (x_trends tool). Toggles apply as soon as you save.",
        xReaderLabel: "Read X posts and profiles (web_fetch enhancement + x_read tool)",
        blueskySearchLabel: "Bluesky keyword search (search engine + bluesky_search tool)",
        xTrendsLabel: "X / Bluesky trends (x_trends tool)",
        apiBaseTitle: "FxEmbed API bases (optional)",
        apiBaseHint:
          "Leave empty to use the official public instances (api.fxtwitter.com / api.fxbsky.app), or point them at a self-hosted instance.",
        fxApiBaseLabel: "FxTwitter API",
        fxBsApiBaseLabel: "FxBluesky API",
        save: "Save",
        saving: "Saving…",
        saved: "Saved — applies immediately",
        nothingToSave: "Nothing to save",
        saveFailed: "Save failed",
        conflict: "Save did not apply: the configuration may have changed elsewhere; the page refreshed, please retry",
        dirty: "Unsaved changes",
        readOnly: "Configuration is read-only",
        loading: "Loading configuration…",
        unavailable: "Configuration unavailable: the plugin is not active, or the host does not allow writing its configuration",
      },
    };

    // Snapshot of the volatile X/Bluesky fields for the settings form.
    const readXFeatures = (value) => ({
      xReader: value?.xReader !== false,
      blueskySearch: value?.blueskySearch !== false,
      xTrends: value?.xTrends !== false,
      fxApiBase: String(value?.fxApiBase ?? ""),
      fxBsApiBase: String(value?.fxBsApiBase ?? ""),
    });

    // ---- locale (best effort; falls back to the browser, then zh) ----
    let localeFace = null;
    const langListeners = new Set();
    const bumpLang = () => {
      for (const fn of [...langListeners]) {
        try {
          fn();
        } catch {
          /* a stale listener must not break the others */
        }
      }
    };
    const localeId = (value) => String(value ?? "").trim().toLowerCase().split(/[-_]/)[0];
    function currentLangId() {
      try {
        const snapshot = localeFace?.getSnapshot?.() ?? localeFace?.getLocale?.();
        const active = typeof snapshot === "string" ? snapshot : snapshot?.active;
        const id = localeId(active);
        if (id) return id === "zh" ? "zh" : "en";
      } catch {
        /* face not ready yet */
      }
      try {
        const browser =
          typeof navigator === "undefined" ? "" : navigator.languages?.[0] || navigator.language || "";
        const id = localeId(browser);
        if (id === "zh") return "zh";
        if (id) return "en";
      } catch {
        /* no navigator */
      }
      return "zh";
    }
    function useLangId() {
      const [, setTick] = react.useState(0);
      react.useEffect(() => {
        const fn = () => setTick((v) => v + 1);
        langListeners.add(fn);
        return () => {
          langListeners.delete(fn);
        };
      }, []);
      return currentLangId();
    }

    // ---- theme-safe inline styles (no CSS variables to lean on) ----
    const S = {
      wrap: { display: "flex", flexDirection: "column", gap: 20, fontSize: 13, lineHeight: 1.55 },
      section: { display: "flex", flexDirection: "column", gap: 8 },
      sectionTitle: { fontSize: 13, fontWeight: 600 },
      hint: { opacity: 0.6, fontSize: 12 },
      engineRow: { display: "flex", alignItems: "center", gap: 8, cursor: "pointer" },
      keyBlock: { display: "flex", flexDirection: "column", gap: 6, padding: "8px 0", borderTop: "1px solid rgba(128,128,128,0.18)" },
      keyHead: { display: "flex", alignItems: "center", gap: 8 },
      keyLabel: { fontWeight: 600 },
      badge: { fontSize: 11, padding: "1px 8px", borderRadius: 999, border: "1px solid transparent" },
      badgeOk: { fontSize: 11, padding: "1px 8px", borderRadius: 999, background: "rgba(34,197,94,0.14)", color: "rgba(34,197,94,0.95)", border: "1px solid rgba(34,197,94,0.35)" },
      badgeOff: { fontSize: 11, padding: "1px 8px", borderRadius: 999, background: "rgba(128,128,128,0.12)", opacity: 0.75, border: "1px solid rgba(128,128,128,0.3)" },
      inputRow: { display: "flex", alignItems: "center", gap: 8 },
      input: {
        flex: 1, minWidth: 0, padding: "6px 8px", borderRadius: 6,
        border: "1px solid rgba(128,128,128,0.35)", background: "transparent", color: "inherit", fontSize: 13,
      },
      inputSmall: {
        width: 90, padding: "6px 8px", borderRadius: 6,
        border: "1px solid rgba(128,128,128,0.35)", background: "transparent", color: "inherit", fontSize: 13,
      },
      button: {
        padding: "5px 14px", borderRadius: 6, cursor: "pointer", fontSize: 13,
        border: "1px solid rgba(128,128,128,0.35)", background: "rgba(128,128,128,0.08)", color: "inherit",
      },
      buttonPrimary: {
        padding: "6px 18px", borderRadius: 6, cursor: "pointer", fontSize: 13, fontWeight: 600,
        border: "1px solid rgba(59,130,246,0.45)", background: "rgba(59,130,246,0.16)", color: "inherit",
      },
      footer: { display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" },
      ok: { color: "rgba(34,197,94,0.95)", fontSize: 12 },
      error: { color: "rgba(239,68,68,0.9)", fontSize: 12 },
      notice: { opacity: 0.7, fontSize: 13, padding: "8px 0" },
      summary: { opacity: 0.75, fontSize: 12 },
    };

    // ---- the page component ----
    function MiniSearchConfigPage({ slotProps, readSecretPresence }) {
      const lang = useLangId();
      const t = STR[lang] ?? STR.zh;
      const form = slotProps?.form;
      const state = form?.state;
      const value = state?.value;
      const revision = state?.revision;

      const [engines, setEngines] = react.useState(null); // null until first sync
      const [cacheMinutes, setCacheMinutes] = react.useState("");
      const [keyDrafts, setKeyDrafts] = react.useState({});
      const [secretSet, setSecretSet] = react.useState(null); // null = presence unknown
      const [status, setStatus] = react.useState(null); // {kind: 'ok'|'error'|'info', text}
      const [saving, setSaving] = react.useState(false);
      const [syncedRevision, setSyncedRevision] = react.useState(undefined);
      const [xFeatures, setXFeatures] = react.useState(null); // null until first sync

      const curEngines = Array.isArray(value?.engines) ? value.engines : [];
      const enginesDirty =
        engines !== null && JSON.stringify(engines) !== JSON.stringify(curEngines);
      const cacheDirty =
        engines !== null && String(cacheMinutes) !== String(value?.cacheMinutes ?? "");
      const keysDirty = KEY_FIELDS.some((kf) => (keyDrafts[kf.field] || "").trim() !== "");
      const xDirty =
        xFeatures !== null && JSON.stringify(xFeatures) !== JSON.stringify(readXFeatures(value));
      const dirty = enginesDirty || cacheDirty || keysDirty || xDirty;

      // First sync from the host snapshot, then re-sync when the host moves
      // (external edit / post-save) as long as nothing is pending locally.
      react.useEffect(() => {
        if (state?.status !== "ready") return;
        if (engines === null) {
          setEngines(curEngines.slice());
          setCacheMinutes(typeof value?.cacheMinutes === "number" ? String(value.cacheMinutes) : "");
          setXFeatures(readXFeatures(value));
          setSyncedRevision(revision);
          return;
        }
        if (syncedRevision === revision) return;
        if (dirty) return; // keep local edits; the conflict message covers writes
        setEngines(curEngines.slice());
        setCacheMinutes(typeof value?.cacheMinutes === "number" ? String(value.cacheMinutes) : "");
        setXFeatures(readXFeatures(value));
        setSyncedRevision(revision);
      }, [state?.status, revision, value]); // eslint-disable-line react-hooks/exhaustive-deps

      // Refresh key presence markers on mount and after every host change.
      react.useEffect(() => {
        let live = true;
        readSecretPresence()
          .then((map) => {
            if (live && map) setSecretSet(map);
          })
          .catch(() => {});
        return () => {
          live = false;
        };
      }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

      const toggleEngine = (id, on) => {
        setEngines((prev) => {
          const cur = Array.isArray(prev) ? prev : [];
          const set = new Set(cur);
          if (on) set.add(id);
          else set.delete(id);
          return ENGINES.map((e) => e.id).filter((eid) => set.has(eid));
        });
      };

      const refreshSecrets = () => {
        readSecretPresence()
          .then((map) => {
            if (map) setSecretSet(map);
          })
          .catch(() => {});
      };

      const save = async () => {
        if (!form || saving) return;
        const ops = [];
        if (enginesDirty) ops.push({ op: "set", path: ["engines"], value: engines.slice() });
        const cacheNum = Number(cacheMinutes);
        const currentCache = typeof value?.cacheMinutes === "number" ? value.cacheMinutes : null;
        if (Number.isFinite(cacheNum) && Math.round(cacheNum) !== currentCache) {
          ops.push({
            op: "set",
            path: ["cacheMinutes"],
            value: Math.min(60, Math.max(0, Math.round(cacheNum))),
          });
        }
        for (const kf of KEY_FIELDS) {
          const draft = (keyDrafts[kf.field] || "").trim();
          if (draft) ops.push({ op: "set", path: [kf.field], value: draft });
        }
        if (xDirty) {
          ops.push({ op: "set", path: ["xReader"], value: xFeatures.xReader === true });
          ops.push({ op: "set", path: ["blueskySearch"], value: xFeatures.blueskySearch === true });
          ops.push({ op: "set", path: ["xTrends"], value: xFeatures.xTrends === true });
          ops.push({ op: "set", path: ["fxApiBase"], value: String(xFeatures.fxApiBase ?? "").trim() });
          ops.push({ op: "set", path: ["fxBsApiBase"], value: String(xFeatures.fxBsApiBase ?? "").trim() });
        }
        if (ops.length === 0) {
          setStatus({ kind: "info", text: t.nothingToSave });
          return;
        }
        setSaving(true);
        setStatus(null);
        let ok = false;
        try {
          ok = await form.mutate(ops, revision);
        } catch (error) {
          ok = false;
          setStatus({ kind: "error", text: `${t.saveFailed}: ${String(error?.message ?? error)}` });
        }
        setSaving(false);
        if (ok) {
          setKeyDrafts({});
          setStatus({ kind: "ok", text: t.saved });
        } else {
          setStatus({ kind: "error", text: t.conflict });
        }
        refreshSecrets();
      };

      const clearKey = async (field) => {
        if (!form || saving) return;
        setSaving(true);
        setStatus(null);
        let ok = false;
        try {
          ok = await form.mutate([{ op: "unset", path: [field] }], revision);
        } catch {
          ok = false;
        }
        setSaving(false);
        setStatus(ok ? { kind: "ok", text: t.keyCleared } : { kind: "error", text: t.conflict });
        refreshSecrets();
      };

      if (slotProps?.view === "summary") {
        return h("span", { style: S.summary }, t.summary);
      }
      if (state === undefined || state?.status === "loading") {
        return h("div", { style: S.notice }, t.loading);
      }
      if (state?.status === "unavailable") {
        return h("div", { style: S.notice }, t.unavailable);
      }

      return h(
        "div",
        { style: S.wrap },
        h(
          "div",
          { style: S.section },
          h("div", { style: S.sectionTitle }, t.enginesTitle),
          h("div", { style: S.hint }, t.enginesHint),
          ENGINES.map((e) =>
            h(
              "label",
              { key: e.id, style: S.engineRow },
              h("input", {
                type: "checkbox",
                checked: engines !== null && engines.includes(e.id),
                disabled: saving || engines === null,
                onChange: (ev) => toggleEngine(e.id, ev?.target?.checked === true),
              }),
              h("span", null, lang === "zh" ? e.zh : e.en),
            ),
          ),
        ),
        h(
          "div",
          { style: S.section },
          h("div", { style: S.sectionTitle }, t.keysTitle),
          h("div", { style: S.hint }, t.keysHint),
          KEY_FIELDS.map((kf) => {
            const isSet = secretSet ? secretSet[kf.field] === true : undefined;
            const draft = keyDrafts[kf.field] || "";
            return h(
              "div",
              { key: kf.field, style: S.keyBlock },
              h(
                "div",
                { style: S.keyHead },
                h("span", { style: S.keyLabel }, kf.label),
                isSet === undefined
                  ? null
                  : h(
                      "span",
                      { style: isSet ? S.badgeOk : S.badgeOff },
                      isSet ? t.keySet : t.keyUnset,
                    ),
              ),
              h(
                "div",
                { style: S.inputRow },
                h("input", {
                  type: "password",
                  style: S.input,
                  placeholder: t.keyPlaceholder,
                  value: draft,
                  disabled: saving,
                  autoComplete: "off",
                  spellCheck: false,
                  onChange: (ev) =>
                    setKeyDrafts((prev) => ({ ...prev, [kf.field]: ev?.target?.value ?? "" })),
                }),
                isSet === true && draft === ""
                  ? h(
                      "button",
                      { type: "button", style: S.button, disabled: saving, onClick: () => clearKey(kf.field) },
                      t.clearKey,
                    )
                  : null,
              ),
              h(
                "div",
                { style: S.hint },
                draft === "" ? `${t.keyUnchangedHint} · ${t.envHint(kf.env)}` : t.envHint(kf.env),
              ),
            );
          }),
        ),
        h(
          "div",
          { style: S.section },
          h("div", { style: S.sectionTitle }, t.cacheTitle),
          h("div", { style: S.hint }, t.cacheHint),
          h("input", {
            type: "number",
            min: 0,
            max: 60,
            step: 1,
            style: S.inputSmall,
            value: cacheMinutes,
            disabled: saving || engines === null,
            onChange: (ev) => setCacheMinutes(ev?.target?.value ?? ""),
          }),
        ),
        h(
          "div",
          { style: S.section },
          h("div", { style: S.sectionTitle }, t.xTitle),
          h("div", { style: S.hint }, t.xHint),
          [
            ["xReader", t.xReaderLabel],
            ["blueskySearch", t.blueskySearchLabel],
            ["xTrends", t.xTrendsLabel],
          ].map(([field, label]) =>
            h(
              "label",
              { key: field, style: S.engineRow },
              h("input", {
                type: "checkbox",
                checked: xFeatures !== null && xFeatures[field] === true,
                disabled: saving || xFeatures === null,
                onChange: (ev) =>
                  setXFeatures((prev) => ({
                    ...(prev ?? readXFeatures(value)),
                    [field]: ev?.target?.checked === true,
                  })),
              }),
              h("span", null, label),
            ),
          ),
        ),
        h(
          "div",
          { style: S.section },
          h("div", { style: S.sectionTitle }, t.apiBaseTitle),
          h("div", { style: S.hint }, t.apiBaseHint),
          [
            ["fxApiBase", t.fxBApiBaseLabel, "https://api.fxtwitter.com"],
            ["fxBsApiBase", t.fxBsApiBaseLabel, "https://api.fxbsky.app"],
          ].map(([field, label, placeholder]) =>
            h(
              "label",
              { key: field, style: S.engineRow },
              h("span", { style: S.keyLabel }, label),
              h("input", {
                type: "text",
                style: S.inputSmall,
                value: xFeatures?.[field] ?? "",
                placeholder,
                disabled: saving || xFeatures === null,
                onChange: (ev) =>
                  setXFeatures((prev) => ({
                    ...(prev ?? readXFeatures(value)),
                    [field]: ev?.target?.value ?? "",
                  })),
              }),
            ),
          ),
        ),
        h(
          "div",
          { style: S.footer },
          h(
            "button",
            {
              type: "button",
              style: S.buttonPrimary,
              disabled: saving || state?.writable === false || engines === null,
              onClick: save,
            },
            saving ? t.saving : t.save,
          ),
          dirty ? h("span", { style: S.hint }, t.dirty) : null,
          status
            ? h(
                "span",
                { style: status.kind === "error" ? S.error : status.kind === "ok" ? S.ok : S.hint },
                status.text,
              )
            : null,
          state?.writable === false ? h("span", { style: S.error }, t.readOnly) : null,
        ),
      );
    }

    function apply(ctx) {
      // Locale face arrives asynchronously; re-render pages when it changes.
      ctx.inject(["locale"], (sctx) => {
        localeFace = sctx.get("locale");
        if (typeof sctx.on === "function") sctx.on("locale/change", bumpLang);
        bumpLang();
      });

      // Secret presence markers live in the settings describe view, not in the
      // form snapshot. Read them best-effort; the UI degrades to no badges.
      const readSecretPresence = async () => {
        try {
          const remote = ctx.get("remote");
          const settings = remote?.settings;
          if (!settings || typeof settings.describe !== "function") return null;
          const response = await settings.describe();
          const view = response?.value ?? response;
          const namespaces = Array.isArray(view?.namespaces) ? view.namespaces : [];
          const ns = namespaces.find((candidate) => candidate?.ns === NS);
          if (!ns) return null;
          const map = {};
          for (const secret of Array.isArray(ns.secrets) ? ns.secrets : []) {
            const path = Array.isArray(secret?.path) ? secret.path : [];
            const field = path[path.length - 1];
            if (typeof field === "string") map[field] = secret?.set === true;
          }
          return map;
        } catch {
          return null;
        }
      };

      ctx.slots.inject("plugins.row.config", () =>
        ctx.slots.register(
          { name: "plugins.row.config", key: ROW_KEY },
          (slotProps) => h(MiniSearchConfigPage, { slotProps, readSecretPresence }),
        ),
      );
    }

    exports.apply = apply;
    exports.inject = ["slots"];
    return module.exports;
  },
});

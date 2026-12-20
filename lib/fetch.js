// Direct fetch provider: global-fetch (undici) per hop with SSRF-safe DNS
// pre-validation, manual redirect following with per-hop re-validation, a
// byte cap and a timeout. Adapted from dsh-free-search (MIT); the browser/PDF
// quality chain is intentionally absent — direct connect only.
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

const HTML_TYPE = /text\/html|application\/xml|image\/svg/i;
const TEXTUAL = /text\/|json|xml|javascript|application\/(?:json|xml|\+xml)/i;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_HOPS = 5;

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

export function createFetchProvider(cfg) {
  return {
    id: "mini-fetch",
    title: "Mini direct fetch",
    description: {
      en: "Direct HTTP(S) fetch with SSRF-safe DNS and redirect validation.",
      zh: "直连 HTTP(S) 抓取，带 SSRF 防护与重定向校验。",
    },
    available: () => true,
    async fetch(request, signal) {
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
// Smoke test for mini-free-search lib modules (run outside the plugin).
import assert from "node:assert";
import { isPublicAddress, assertPublicUrl, safeLookup } from "../lib/ssrf.js";
import {
  looksRelevant,
  uniqueSources,
  stripLoneSurrogates,
  decodeEntities,
  stripTags,
  searchTavily,
  searchFirecrawl,
  searchExa,
} from "../lib/engines.js";
import { createFetchProvider } from "../lib/fetch.js";

// SSRF address checks
assert.equal(isPublicAddress("8.8.8.8"), true);
assert.equal(isPublicAddress("1.1.1.1"), true);
assert.equal(isPublicAddress("127.0.0.1"), false);
assert.equal(isPublicAddress("10.0.0.5"), false);
assert.equal(isPublicAddress("192.168.1.1"), false);
assert.equal(isPublicAddress("172.16.0.1"), false);
assert.equal(isPublicAddress("169.254.169.254"), false);
assert.equal(isPublicAddress("100.64.1.1"), false);
assert.equal(isPublicAddress("224.0.0.1"), false);
assert.equal(isPublicAddress("::1"), false);
assert.equal(isPublicAddress("::ffff:127.0.0.1"), false);
assert.equal(isPublicAddress("fc00::1"), false);
assert.equal(isPublicAddress("fe80::1"), false);
assert.equal(isPublicAddress("2002:7f00:0001::"), false); // 6to4
assert.equal(isPublicAddress("2606:4700::1111"), true); // Cloudflare public
assert.equal(isPublicAddress("not-an-ip"), false);

// assertPublicUrl
await assert.rejects(() => assertPublicUrl("http://127.0.0.1/x"), /SSRF blocked/);
await assert.rejects(() => assertPublicUrl("http://192.168.0.1/x"), /SSRF blocked/);
await assert.rejects(() => assertPublicUrl("file:///etc/passwd"), /only http\(s\)/);
await assert.rejects(() => assertPublicUrl("http://user:pass@example.com"), /credentials/);
const pub = await assertPublicUrl("https://example.com/");
assert.equal(pub.hostname, "example.com");

// safeLookup blocks private resolution
await new Promise((resolve, reject) => {
  safeLookup("localhost", { all: true }, (err, addrs) => {
    try {
      assert.ok(err, "localhost should be blocked by safeLookup");
      assert.match(err.message, /SSRF blocked/);
      resolve();
    } catch (e) { reject(e); }
  });
});

// text helpers
assert.equal(stripLoneSurrogates("a\uD83D\uDE00b\uD83Dc"), "a\uD83D\uDE00bc"); // keeps valid pair, drops lone high surrogate
assert.equal(decodeEntities("&amp;&lt;&gt;&#39;"), "&<>'");
assert.equal(stripTags("<p>Hello <b>world</b></p>"), "Hello world");

// relevance gate
assert.equal(looksRelevant("deepseek harness", [{ url: "https://x.dev/dsh", title: "DeepSeek Harness docs", snippet: "docs" }]), true);
assert.equal(looksRelevant("quantum chromodynamics", [{ url: "https://spam.io", title: "Buy cheap watches", snippet: "watches sale" }]), false);

// uniqueSources dedupe + cap + sanitize
const uniq = uniqueSources(
  [
    { url: "https://a.com", title: "A" },
    { url: "https://a.com", title: "A dup" },
    { url: "https://b.com", title: "B", snippet: "x".repeat(500) },
    { url: "https://c.com" },
  ],
  3,
);
assert.equal(uniq.length, 3);
assert.equal(uniq[1].snippet.length, 300);
assert.equal(uniq[0].url, "https://a.com");

// live fetch through the provider (real network; example.com hangs on this
// egress, bing.com is reachable)
const provider = createFetchProvider({ fetchMaxBytes: 800_000, fetchTimeoutMs: 15_000 });
const result = await provider.fetch({ url: "https://www.bing.com/" });
assert.ok(result.statusCode >= 200 && result.statusCode < 400, `unexpected status ${result.statusCode}`);
assert.equal(result.body.kind, "html");
assert.equal(result.truncated, false);
console.log("FETCH OK — bing.com:", result.statusCode, result.body.kind, result.body.content.length, "chars");

// keyed API engines — error paths with an intentionally invalid key (live HTTP;
// verifies request wiring, timeouts, and descriptive errors for the chain)
const fakeKey = "sk-INVALID-smoke-test-key";
for (const [name, fn] of [
  ["Tavily", searchTavily],
  ["Firecrawl", searchFirecrawl],
  ["Exa", searchExa],
]) {
  try {
    const r = await fn("smoke test connectivity", 3, fakeKey, AbortSignal.timeout(25_000));
    console.log(`${name} UNEXPECTED 2xx with fake key:`, r.sources?.length ?? 0, "sources");
  } catch (error) {
    const message = String(error?.message ?? error);
    assert.match(
      message,
      new RegExp(`${name}|HTTP \\d{3}|timed out|failed`, "i"),
      `${name} error should be descriptive`,
    );
    console.log(`${name} ERROR PATH OK —`, message.slice(0, 140));
  }
}
console.log("SMOKE OK");

// live search through the Bing engine (query Bing answers well; rare-token
// queries get rejected by the relevance gate on purpose → fallback chain)
import { searchBing, searchSearxng, searchAnysearch } from "../lib/engines.js";
const search = await searchBing("DeepSeek V4", 5, {}, AbortSignal.timeout(30_000));
assert.ok(search.sources.length > 0, "bing returned 0 sources");
assert.ok(search.sources.every((s) => /^https?:\/\//.test(s.url)), "non-http url in results");
console.log("SEARCH OK — bing engine:", search.sources.length, "sources; first:", search.sources[0].url);

// live SearXNG (public instances)
try {
  const sx = await searchSearxng("DeepSeek V4", 5, {}, AbortSignal.timeout(30_000));
  console.log("SEARCH OK — searxng:", sx.sources.length, "sources; first:", sx.sources[0]?.url ?? "-");
} catch (e) {
  console.log("SEARCH SKIP — searxng all instances failed:", String(e.message).slice(0, 120));
}

// live AnySearch anonymous tier
try {
  const ay = await searchAnysearch("DeepSeek V4", 5, AbortSignal.timeout(20_000), "");
  console.log("SEARCH OK — anysearch:", ay.sources.length, "sources; first:", ay.sources[0]?.url ?? "-");
} catch (e) {
  console.log("SEARCH SKIP — anysearch:", String(e.message).slice(0, 120));
}
console.log("SMOKE TEST PASSED");

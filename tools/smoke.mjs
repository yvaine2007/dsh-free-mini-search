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
// --- v0.3: FxEmbed helpers (pure unit tests, no network) ---------------------
import {
  FXTWITTER_BASE,
  FXBSKY_BASE,
  FxApiError,
  normalizeApiBase,
  parseTwitterTarget,
  createFxClient,
  normalizeTweet,
  normalizeProfile,
  renderTweet,
  renderProfile,
  blueskyPostUrl,
  blueskyResultsToSources,
  describeFxError,
} from "../lib/fxembed.js";

// normalizeApiBase: structural validation only — custom bases may point at
// private networks (admin-configured, never model input)
assert.equal(normalizeApiBase("", FXTWITTER_BASE), "https://api.fxtwitter.com");
assert.equal(normalizeApiBase("http://127.0.0.1:3000/", FXBSKY_BASE), "http://127.0.0.1:3000");
assert.throws(() => normalizeApiBase("ftp://x.com", FXTWITTER_BASE), /http\(s\)/);
assert.throws(() => normalizeApiBase("https://user:pass@api.fxtwitter.com", FXTWITTER_BASE), /credentials/);
assert.throws(() => normalizeApiBase("not a url", FXTWITTER_BASE), /invalid API base/);

// parseTwitterTarget
assert.deepEqual(parseTwitterTarget("1234567890123456789"), { kind: "status", id: "1234567890123456789" });
assert.deepEqual(parseTwitterTarget("https://x.com/user/status/1234567890123456789"), { kind: "status", id: "1234567890123456789" });
assert.deepEqual(parseTwitterTarget("https://twitter.com/i/web/status/1234567890"), { kind: "status", id: "1234567890" });
assert.deepEqual(parseTwitterTarget("https://fxtwitter.com/foo/status/9876543210"), { kind: "status", id: "9876543210" });
assert.deepEqual(parseTwitterTarget("@deepseek"), { kind: "profile", handle: "deepseek" });
assert.deepEqual(parseTwitterTarget("deepseek"), { kind: "profile", handle: "deepseek" });
assert.deepEqual(parseTwitterTarget("https://x.com/deepseek"), { kind: "profile", handle: "deepseek" });
assert.equal(parseTwitterTarget("https://x.com/home"), null); // blocklisted path segment
assert.equal(parseTwitterTarget("https://example.com/user/status/1234567890"), null);
assert.equal(parseTwitterTarget(""), null);

// createFxClient: URL building, envelope handling, error classification
const calls = [];
const stubOk = async (url) => {
  calls.push(String(url));
  return {
    status: 200,
    statusText: "OK",
    text: async () => JSON.stringify({ code: 200, message: "OK", echo: String(url) }),
  };
};
const echoClient = createFxClient({ getBase: () => "", fallbackBase: FXBSKY_BASE, fetchImpl: stubOk });
const echo = await echoClient.get("/2/search", { q: "hello world", count: 5, empty: "" });
assert.equal(echo.code, 200);
assert.equal(calls[0], "https://api.fxbsky.app/2/search?q=hello+world&count=5"); // empty params dropped

const stubErr = async () => ({
  status: 500,
  statusText: "Internal Server Error",
  text: async () => JSON.stringify({ code: 500, message: "upstream broken" }),
});
const errClient = createFxClient({ getBase: () => FXBSKY_BASE, fetchImpl: stubErr });
await assert.rejects(
  () => errClient.get("/2/search", null),
  (e) => e instanceof FxApiError && e.code === 500 && /HTTP 500 — upstream broken/.test(e.message),
);
assert.match(describeFxError(new FxApiError("HTTP 429 — slow down", 429)), /HTTP 429/);

// createFxClient: timeouts surface as descriptive errors
const stubHang = (_url, opts) =>
  new Promise((_resolve, reject) => {
    opts.signal.addEventListener("abort", () => reject(new Error("aborted")));
  });
const hangClient = createFxClient({ getBase: () => FXBSKY_BASE, timeoutMs: 50, fetchImpl: stubHang });
await assert.rejects(() => hangClient.get("/2/trends", null), /timed out/);

// normalizeTweet / renderTweet
const tweet = normalizeTweet({
  id: "42",
  url: "https://x.com/a/status/42",
  text: "hello\nworld",
  author: { screen_name: "a", name: "A" },
  likes: 1234,
  media: {
    photos: [{ url: "https://pbs.twimg.com/x.jpg" }],
    videos: [{ url: "https://video.twimg.com/y.mp4", thumbnail_url: "https://pbs.twimg.com/t.jpg" }],
  },
});
assert.equal(tweet.id, "42");
assert.equal(tweet.stats.likes, 1234);
assert.equal(tweet.media.length, 2);
assert.equal(normalizeTweet({}), null); // no id, no text → null
const rendered = renderTweet(tweet);
assert.match(rendered, /@a \(A\)/);
assert.match(rendered, /hello/);
assert.match(rendered, /world/);
assert.match(rendered, /\[media: photo https:\/\/pbs\.twimg\.com\/x\.jpg\]/);

// normalizeProfile / renderProfile
const profile = normalizeProfile({ screen_name: "deepseek", name: "DeepSeek", statuses: 99, description: "AI" });
assert.equal(profile.handle, "deepseek");
assert.equal(profile.posts, 99);
assert.equal(normalizeProfile({ name: "no handle" }), null);
const profileText = renderProfile(profile, [tweet]);
assert.match(profileText, /Profile @deepseek/);
assert.match(profileText, /99 posts/);
assert.match(profileText, /Recent posts \(1\)/);

// Bluesky helpers
assert.equal(
  blueskyPostUrl({ author: { screen_name: "alice.bsky.social" }, id: "rkey1" }),
  "https://bsky.app/profile/alice.bsky.social/post/rkey1",
);
assert.equal(blueskyPostUrl({ url: "https://bsky.app/profile/x/post/y" }), "https://bsky.app/profile/x/post/y");
const bsSources = blueskyResultsToSources(
  [
    { id: "r1", text: "first post", author: { screen_name: "alice", name: "Alice" } },
    { id: "r2", text: "second post", author: { screen_name: "bob" } },
    { id: "r3", text: "no author, no url" },
  ],
  10,
);
assert.equal(bsSources.length, 2); // the third item cannot produce a URL
assert.equal(bsSources[0].title, "@alice (Alice) — Bluesky");
assert.equal(bsSources[1].title, "@bob — Bluesky");
assert.equal(bsSources[0].snippet, "first post");

// searchBluesky with a stubbed global fetch (no network): mapping + the
// impaired-upstream error path (the public instance currently answers 500)
import { searchBluesky } from "../lib/engines.js";
const realFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => ({
    status: 200,
    statusText: "OK",
    text: async () =>
      JSON.stringify({
        code: 200,
        results: [{ id: "r1", text: "stubbed bluesky post", author: { screen_name: "carol" } }],
        cursor: { bottom: "next-cursor" },
      }),
  });
  const bs = await searchBluesky("stub query", 5, {}, null);
  assert.equal(bs.sources.length, 1);
  assert.match(bs.sources[0].url, /^https:\/\/bsky\.app\/profile\/carol\/post\/r1$/);
  globalThis.fetch = stubErr;
  await assert.rejects(() => searchBluesky("stub query", 5, {}, null), /HTTP 500/);
} finally {
  globalThis.fetch = realFetch;
}

// fetch provider: X branch via FxTwitter + the xReader toggle gate
// (stubbed global fetch; the direct path uses real Response objects).
// DNS for x.com is stubbed too: this egress has been observed returning a
// Teredo-range AAAA for x.com, which the SSRF guard correctly blocks — the
// direct-path test would otherwise depend on the whims of the local resolver.
import dns from "node:dns";
const realDnsLookup = dns.promises.lookup;
dns.promises.lookup = async (host, options) => {
  if (String(host).toLowerCase() === "x.com") {
    return [{ address: "93.184.216.34", family: 4 }];
  }
  return realDnsLookup.call(dns.promises, host, options);
};
try {
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("/2/status/")) {
      return {
        status: 200,
        statusText: "OK",
        text: async () =>
          JSON.stringify({
            code: 200,
            status: { id: "42", url: u, text: "stubbed post text", author: { screen_name: "stub" } },
          }),
      };
    }
    if (u.includes("/2/profile/")) {
      return { status: 404, statusText: "Not Found", text: async () => JSON.stringify({ code: 404, message: "user not found" }) };
    }
    throw new Error("unexpected fetch target: " + u);
  };
  const xProvider = createFetchProvider({ xReader: true, fetchTimeoutMs: 5000 });
  const ok = await xProvider.fetch({ url: "https://x.com/stub/status/1234567890" });
  assert.equal(ok.statusCode, 200);
  assert.match(ok.body.content, /stubbed post text/);
  const bad = await xProvider.fetch({ url: "https://x.com/@nosuchuser123" });
  assert.equal(bad.statusCode, 502); // resolves with a descriptive 502, never throws
  assert.match(bad.body.content, /X\/Twitter lookup failed/);
  // xReader disabled → X URLs take the direct path (proven by the stub
  // answering with real HTML instead of an FxEmbed envelope)
  globalThis.fetch = async () =>
    new Response("<html>direct path</html>", { status: 200, headers: { "content-type": "text/html" } });
  const offProvider = createFetchProvider({ xReader: false, fetchTimeoutMs: 5000 });
  const off = await offProvider.fetch({ url: "https://x.com/stub/status/1234567890" });
  assert.equal(off.statusCode, 200);
  assert.equal(off.body.kind, "html");
  assert.match(off.body.content, /direct path/);
} finally {
  globalThis.fetch = realFetch;
  dns.promises.lookup = realDnsLookup;
}
console.log("FXEMBED OK — parsers, client, renderers, bluesky engine, fetch X branch");

console.log("SMOKE TEST PASSED");

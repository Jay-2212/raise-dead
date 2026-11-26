# /api/feed security review (Meta muse-spark-1.3-contributor)

**Verdict: NOT safe to deploy. Do not ship as-is - trivial SSRF to metadata/internal via DNS.**

Critical / High:

1. **DNS -> private IP not checked - full SSRF.** `validateFeedUrl` only checks hostname string. `http://169.254.169.254.nip.io/`, `http://10.0.0.1.sslip.io/`, attacker domain `A -> 127.0.0.1/10/172.16/192.168/169.254/metadata.google` all pass: contains `.`, last label not numeric, not blocklisted. Same for every redirect hop.
   Fix: Workers has no `dns/net` to `resolve+check`. You cannot safely TOCTOU-proof this in Workers. Options: a) client-side fetch only, b) allowlist of feed hosts, c) DoH resolve (`cloudflare-dns.com`) + reject `10/8,172.16/12,192.168/16,127/8,0/8,169.254/16,::1,fc00::/7,fe80::/10,::ffff:0:0/96` + rely on platform block + re-check each hop. Without that, remove feature.

2. **IPv6 check is dead code.** `u.hostname` strips `[]`: `new URL('http://[::1]/').hostname == '::1'`, never starts with `[`. Pure v6 accidentally blocked by `!h.includes('.')`, but `::ffff:127.0.0.1`-style with `.` depends on fragile `last-label-is-digit` check. Explicit `0:0:0:0:0:ffff:127.0.0.1` variants bypass intent.
   Fix: `if(h.includes(':')) return blocked` - reject all IPv6 literals.

3. **Hex/octal IP bypass.** Only blocks `^[0-9.]+$` or `^0x`. Misses `http://127.0x0.0x1/`, `http://127.0.0.01/`, `http://0xC0.0xA8.0.1/` (doesn't start with `0x` in 2nd label), `http://2130706433.com/`-style. WHATWG `URL` normalizes some but don't rely on it.
   Fix: reject if `/[^0-9a-z\-\.]/` fails + parse each dot-label as `dec/octal/hex` (`/^0x/i,/^0[0-7]+/,/^\d+$/)` and reject if all labels numeric. Simpler: reject `/^[0-9a-fx\.]+$/i` with any `x` or all-numeric labels.

4. **Stored XSS in `body`.** `title` uses `plain()` (strips tags), `body` returns raw CDATA/HTML up to 20k: `<script>,<img onerror>,<svg/onload>` passed through as JSON. If any client does `innerHTML=item.body` -> XSS. Cache makes it persistent 600s.
   Fix: `body=plain(...).slice()` too, or allowlist sanitizer server-side. Add `charset=utf-8` to `Content-Type`, keep `nosniff`. `safeLink` http/https-only is correct, but frontend must still attribute-escape.

5. **Open-proxy / DoS amplifier.** Any `http(s)://host:80/443` fetchable. Edge cache key is exact URL, so `?x=<rand>` bypasses cache, forces 2MB/8s fetch. 60/day/IP x botnet = attack on victim origin + your D1/bandwidth. Also fetches `text/html/binaries` wasting 2MB then `422`.
   Fix: check `Content-Type: xml/rss/atom` before body, reduce to `512KB`, hops `2`, overall deadline `5s`, per-host upstream throttle + global throttle, don't cache URLs with `?query` as `public`.

6. **Shared public cache leaks secrets.** `public,max-age=600` + `caches.default` keyed only by feed URL. Feeds with `?token=secret` cached cross-user, probeable.
   Fix: `private` / `s-maxage=0`, or `no-store` if `url.search` non-empty.

Medium:

7. **Error oracle for port-scan.** `blocked:400` vs `fetch_failed:502` vs `not_a_feed:422` vs `too_big` lets attacker map internal hosts/ports/content.
   Fix: return generic `{error:'fetch_failed'},502` for all upstream/parse/size failures. Log detail server-side only.

8. **Time budget exceeds Pages limits.** `8s x 4 hops = 32s` + parse regex on 2MB. Pages Functions timeout ~30s. Streaming `reader.read()` loop never resets timer.
   Fix: single `AbortSignal.timeout(6000)` overall, `MAX_BYTES=512*1024`, `MAX_ITEMS=30` ok.

9. **ReDoS/CPU on 2MB regex parser.** `xml.match(/<entry...>.../gi)`, `tag()` per-item `new RegExp` with `[\s\S]*?` on attacker XML can burn CPU.
   Fix: smaller cap + early `Content-Type` + length check + abort if `blocks==null && !/<(rss|feed)/` early.

10. **Rate-limit / state-change on GET.** `quota` does D1 write per cache-miss before fetch. Good that cache-checked first, but: no try around `cache.match/put` (throws -> 500), `cache.put` failure after fetch -> 500 instead of return, `new URL(loc)` throw caught as `fetch_failed` not `blocked`, `CF-Connecting-IP` spoofable outside CF, `getIpKey` must be HMAC-SHA256 not plain hash, CSRF `GET` burns quota.
    Fix: wrap cache ops in try/catch and still return, use `RETURNING` correctly, move quota increment after success or use KV sliding window, verify `checkOriginForGet` enforcement.

Workers compat notes:

* `setTimeout/clearTimeout+AbortController` works, prefer `AbortSignal.timeout()`.
* `caches.default` with `https://feed-cache.invalid/?u=` works but must be `GET-only,200` + `Cache-Control: public` to store; your `reply(feed,200,'public...')` qualifies, error `no-store` correctly not cached. Add try/catch.
* `res.body?.getReader()`, `reader.cancel()`, `TextDecoder` OK. Handle `res.body==null` (204).
* `parseInt(Content-Length||'0')` trusts compressed length; you correctly cap decompressed `total`, keep that. Also check `Content-Encoding` bombs.
* D1 `INSERT...ON CONFLICT...WHERE used<? RETURNING` + `.all()` is OK but verify `FEED_PER_IP` parse, D1 unavailable fail-closed `503` is correct.

Fix 1-6 first; until DNS/private-IP and XSS fixed, keep disabled.

## Kiro response (2026-11-26)

Cloudflare Workers/Pages Functions run on Cloudflare's edge and cannot open connections into a private network (RFC1918 addresses are unreachable from `fetch`), so most of the SSRF risk is theoretical on this platform. The checks below are defence in depth.

| # | Verdict | What was done |
|---|---|---|
| 1 DNS to private IP | **Accepted** | New `functions/api/_feedGuard.ts`: `hostResolvesPublic()` queries `cloudflare-dns.com/dns-query` (A and AAAA, `application/dns-json`, 3 s). Every answer must be public: rejects 0/8, 10/8, 100.64/10 (CGNAT), 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, TEST-NETs, multicast and reserved, plus `::`, `::1`, `::ffff:0:0/96` mapped, `fc00::/7`, `fe80::/10`, multicast, NAT64, 6to4, Teredo, documentation. Fails closed on any DoH error or empty answer. Applied to the first URL and each redirect hop. Live check: `127.0.0.1.nip.io` is rejected. Residual risk: DoH and the runtime's own resolver could disagree (rebinding); the platform's network isolation covers that. |
| 2 IPv6 dead code | **Confirmed, fixed** | `URL.hostname` drops brackets, so the `[` test never fired (pure IPv6 was blocked only by the "must contain a dot" rule). Now any host containing `:` is rejected. |
| 3 Hex/octal IP | **Partly confirmed, fixed** | WHATWG `URL` already normalises `127.0x0.0x1`, `0177.0.0.1` and `2130706433` to dotted decimal, which the old check blocked. Hardened anyway: host must match `[a-z0-9.-]`, is rejected when all labels are decimal/hex/octal-looking or the last label is numeric/hex. `2130706433.com` is a real DNS name, so it is handled by the DoH check, not the syntax check. |
| 4 Stored XSS in `body` | **Not a server-side bug, defended in depth** | Returning raw feed HTML in JSON is by design (stripping it server-side would lose formatting and still need a client sanitiser). The only sink is `GoogleReader.renderArticle`, which writes `body.innerHTML = clean(it.body)`, and `clean()` is DOMPurify with a forbid list. Titles, dates and sources are set with `textContent`; links use `href` only after `http(s)` checks. The response is always `application/json; charset=utf-8` with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`, so it can never be rendered as HTML. The bundled Gazette feed contains a script/onerror probe and the QA run asserts it is stripped. |
| 5 Open proxy / DoS | **Partly accepted** | Added: Content-Type must be xml/rss/atom/text-plain before reading the body, body cap 2 MB to 1 MB, max 3 redirects, one 8 s deadline (`AbortSignal.timeout`) for DNS, hops and body. Kept: 60 uncached loads per IP per day via D1. Not added: per-host and global throttles (the hosted D1 limit and the per-IP cap are enough for a demo). |
| 6 Shared cache leaks | **Accepted** | URLs with a query string are no longer put in the shared edge cache and are answered `private, max-age=300`. Query-less URLs stay cached for 10 min. |
| 7 Error oracle | **Partly accepted** | Upstream, redirect and DNS-after-first-hop failures now all return `fetch_failed` (502). Kept distinct: `blocked` (rejected before any request) and `not_a_feed`/`too_big`, which only occur for public hosts and drive useful messages in the Add box. |
| 8 Time budget | **Accepted** | Single 8 s deadline replaces 8 s per hop. |
| 9 ReDoS/CPU | **Mitigated** | Body cap halved, content-type gate, 30-item cap, per-item body cap 20 kB. Patterns are lazy and anchored on closing tags; no nested quantifiers. |
| 10 Misc | **Partly accepted** | Edge cache calls wrapped in try/catch (a cache failure no longer 500s a good fetch); `res.body == null` handled. Rejected: HMAC for the IP key (`getIpKey` already hashes with a secret salt, which a client cannot precompute); moving the quota increment after success (that would let failures be hammered for free); KV sliding window (extra binding). GET CSRF: `checkOriginForGet` rejects `Sec-Fetch-Site: cross-site` and bad Origins. `CF-Connecting-IP` is set by Cloudflare at the edge; requests without it are refused in production. |

Tests: `node scripts/test-feed-guard.mjs` (URL shapes, IPv4/IPv6 ranges, DoH logic with stubs, plus two live DoH lookups when online).

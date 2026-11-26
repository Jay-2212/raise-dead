/**
 * GET /api/feed?url=<encoded>  ->  { title, items: [{ id, title, date, body, link }] } | { error }
 * Google Reader grave: fetches one RSS/Atom feed server-side (no CORS in the browser) and returns
 * normalised JSON. No parsing dependency: a small tolerant RSS 2.0 / Atom / RDF reader below.
 * Guards (see _feedGuard.ts): http(s) only, ports 80/443, no credentials, no IP literals or numeric hosts,
 * DoH check that every A/AAAA answer is public, applied to the first URL and every redirect hop.
 * 8 s overall deadline, 1 MB cap, XML/text content types only, 60 feed loads per hashed IP per day.
 * Always answers JSON with nosniff and a locked-down CSP; item bodies are raw feed HTML and MUST be
 * sanitised by the client (DOMPurify in src/graves/google-reader).
 */
import { Env, getEnv, getIpKey, checkOriginForGet } from './clicky/_lib';
import { validateFeedUrl, hostResolvesPublic } from './_feedGuard';

const H = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};
const reply = (b: unknown, s = 200, cache = 'no-store') =>
  new Response(JSON.stringify(b), { status: s, headers: { ...H, 'Cache-Control': cache } });

const MAX_BYTES = 1024 * 1024;
const MAX_HOPS = 3;
const DEADLINE_MS = 8000;
const MAX_ITEMS = 30;
const MAX_BODY = 20000;

/** One overall deadline covers DNS checks, every hop and the body read. */
async function fetchLimited(start: URL): Promise<{ text: string } | { error: string }> {
  const signal = AbortSignal.timeout(DEADLINE_MS);
  let url = start;
  try {
    for (let hop = 0; hop <= MAX_HOPS; hop++) {
      // Every hop (the first URL included) must resolve to public addresses only.
      if (!(await hostResolvesPublic(url.hostname))) return { error: hop === 0 ? 'blocked' : 'fetch_failed' };
      const res = await fetch(url.toString(), {
        redirect: 'manual',
        signal,
        headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9', 'User-Agent': 'RaiseDeadReader/1.0 (+https://raise-dead.pages.dev)' },
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('Location');
        if (!loc) return { error: 'fetch_failed' };
        const next = validateFeedUrl(new URL(loc, url).toString());
        if (!next.url) return { error: 'fetch_failed' };
        url = next.url;
        continue;
      }
      if (!res.ok || !res.body) return { error: 'fetch_failed' };
      const ctype = (res.headers.get('Content-Type') || '').toLowerCase();
      if (!/(xml|rss|atom|text\/plain)/.test(ctype)) return { error: 'not_a_feed' };
      if (parseInt(res.headers.get('Content-Length') || '0') > MAX_BYTES) return { error: 'too_big' };
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BYTES) { await reader.cancel(); return { error: 'too_big' }; }
        chunks.push(value);
      }
      const all = new Uint8Array(total);
      let o = 0;
      for (const c of chunks) { all.set(c, o); o += c.byteLength; }
      return { text: new TextDecoder('utf-8').decode(all) };
    }
  } catch {
    return { error: 'fetch_failed' };
  }
  return { error: 'fetch_failed' };
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}
/** Inner text of the first <tag>, with CDATA unwrapped; XML entities decoded otherwise. */
function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  const cd = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cd ? cd[1] : decode(m[1])).trim();
}
const plain = (s: string) => decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
function atomLink(block: string): string {
  const links = [...block.matchAll(/<link\b([^>]*)>/gi)].map((m) => m[1]);
  const pick = links.find((a) => /rel=["']alternate["']/i.test(a)) ?? links.find((a) => !/rel=/i.test(a)) ?? links[0] ?? '';
  return pick.match(/href=["']([^"']+)["']/i)?.[1] ?? '';
}
const safeLink = (l: string) => { try { const u = new URL(decode(l)); return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : ''; } catch { return ''; } };
function isoDate(s: string): string {
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}

export function parseFeed(xml: string): { title: string; items: Array<{ id: string; title: string; date: string; body: string; link: string }> } | null {
  const isAtom = /<feed[\s>]/i.test(xml);
  const itemRe = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  const blocks = xml.match(itemRe);
  if (!blocks && !/<(rss|feed|rdf:RDF)[\s>]/i.test(xml)) return null;
  const head = xml.split(isAtom ? /<entry[\s>]/i : /<item[\s>]/i)[0];
  const title = plain(tag(head.replace(/<image[\s\S]*?<\/image>/gi, ''), 'title')) || 'Untitled feed';
  const items = (blocks ?? []).slice(0, MAX_ITEMS).map((b, i) => {
    const link = safeLink(isAtom ? atomLink(b) : tag(b, 'link'));
    const t = plain(tag(b, 'title')) || '(untitled)';
    const body = (isAtom ? (tag(b, 'content') || tag(b, 'summary')) : (tag(b, 'content:encoded') || tag(b, 'description'))).slice(0, MAX_BODY);
    const date = isoDate(tag(b, isAtom ? 'updated' : 'pubDate') || tag(b, 'published') || tag(b, 'dc:date'));
    const id = (tag(b, isAtom ? 'id' : 'guid') || link || t + i).slice(0, 300);
    return { id, title: t.slice(0, 300), date, body, link };
  });
  return { title: title.slice(0, 120), items };
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const isDev = env.DEV === '1';
  if (!checkOriginForGet(env, request.headers.get('Origin'), request.headers.get('Sec-Fetch-Site'), isDev)) return new Response(null, { status: 403 });
  const v = validateFeedUrl(new URL(request.url).searchParams.get('url'));
  if (!v.url) return reply({ error: v.error }, 400);

  // Edge cache first: a cache hit costs no quota and no upstream fetch. URLs with a query string may
  // carry secret tokens, so those are never stored in the shared cache and are sent as private.
  const cacheable = !v.url.search;
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request('https://feed-cache.invalid/?u=' + encodeURIComponent(v.url.toString()));
  if (cacheable) {
    try {
      const hit = await cache.match(key);
      if (hit) return new Response(hit.body, { status: 200, headers: hit.headers });
    } catch { /* cache unavailable: carry on without it */ }
  }

  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip && !isDev) return new Response(null, { status: 403 });
  try {
    const day = new Date().toISOString().slice(0, 10);
    const k = 'f-' + (await getIpKey(env, ip || '127.0.0.1')) + ':' + day;
    const cap = parseInt(getEnv(env, 'FEED_PER_IP' as keyof Env, '60'));
    const now = Math.floor(Date.now() / 1000);
    const r = await env.DB.prepare('INSERT INTO quota(k, used, updated) VALUES(?, 1, ?) ON CONFLICT(k) DO UPDATE SET used = used + 1, updated = ? WHERE used < ? RETURNING used').bind(k, now, now, cap).all();
    if (!(r.results?.length)) return reply({ error: 'rate_limited' }, 429);
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }

  const got = await fetchLimited(v.url);
  if ('error' in got) return reply({ error: got.error }, got.error === 'blocked' ? 400 : got.error === 'not_a_feed' ? 422 : 502);
  const feed = parseFeed(got.text);
  if (!feed) return reply({ error: 'not_a_feed' }, 422);
  const res = reply(feed, 200, cacheable ? 'public, max-age=600' : 'private, max-age=300');
  if (cacheable) {
    try { await cache.put(key, res.clone()); } catch { /* still return the feed */ }
  }
  return res;
};

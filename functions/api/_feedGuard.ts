/**
 * SSRF guard for /api/feed. Pure functions, no imports, so `scripts/test-feed-guard.mjs` can run them in node.
 * Layer 1: validateFeedUrl (syntax: scheme, port, credentials, host shape).
 * Layer 2: hostResolvesPublic (DNS-over-HTTPS A and AAAA, every answer must be a public address).
 * Cloudflare Workers also cannot reach private networks, so this is defence in depth. A DoH answer can differ
 * from the address the runtime later resolves (rebinding), which is why redirects are re-checked per hop too.
 */

export function validateFeedUrl(raw: string | null): { url?: URL; error?: string } {
  if (!raw || raw.length > 2000) return { error: 'bad_url' };
  let u: URL;
  try { u = new URL(raw); } catch { return { error: 'bad_url' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'bad_url' };
  if (u.username || u.password) return { error: 'bad_url' };
  if (u.port && u.port !== '80' && u.port !== '443') return { error: 'blocked' };
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  // Any IPv6 literal (WHATWG strips the brackets, so look for ':'), mapped forms included.
  if (h.includes(':') || h.startsWith('[')) return { error: 'blocked' };
  if (!/^[a-z0-9.-]+$/.test(h) || !h.includes('.')) return { error: 'blocked' };
  const labels = h.split('.');
  // Dotted, decimal, octal or hex IPv4 spellings: every label numeric-ish means an IP, not a name.
  if (labels.every((l) => /^(0x[0-9a-f]*|[0-9]+)$/.test(l))) return { error: 'blocked' };
  if (/^(0x[0-9a-f]*|[0-9]+)$/.test(labels[labels.length - 1])) return { error: 'blocked' };
  if (/(^|\.)(localhost|local|internal|lan|home|corp|intranet|localdomain|arpa)$/.test(h)) return { error: 'blocked' };
  return { url: u };
}

export function isPrivateIPv4(ip: string): boolean {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)            // CGNAT 100.64/10
    || (a === 169 && b === 254)                       // link-local, cloud metadata
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && (c === 0 || c === 2)) // 192.0.0/24, TEST-NET-1
    || (a === 192 && b === 88 && c === 99)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113);
}

/** Expands an IPv6 text address to 8 hextets, or null if it does not parse. */
function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const q = v4[1].split('.').map(Number);
    if (q.some((n) => n > 255)) return null;
    s = s.slice(0, -v4[1].length) + ((q[0] << 8) | q[1]).toString(16) + ':' + ((q[2] << 8) | q[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - left.length - right.length;
  if ((halves.length === 1 && fill !== 0) || fill < 0 || (halves.length === 2 && fill < 1)) return null;
  const all = [...left, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...right];
  if (all.length !== 8 || all.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return all.map((x) => parseInt(x, 16));
}

export function isPrivateIPv6(ip: string): boolean {
  const w = expandV6(ip);
  if (!w) return true;
  if (w.every((x) => x === 0)) return true;                                // ::
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return true;       // ::1
  if (w.slice(0, 5).every((x) => x === 0) && w[5] === 0xffff) return true;  // ::ffff:0:0/96 mapped
  if (w.slice(0, 6).every((x) => x === 0)) return true;                      // ::/96 compatible
  if ((w[0] & 0xfe00) === 0xfc00) return true;                               // fc00::/7 ULA
  if ((w[0] & 0xffc0) === 0xfe80) return true;                               // fe80::/10 link-local
  if ((w[0] & 0xff00) === 0xff00) return true;                               // multicast
  if (w[0] === 0x64 && w[1] === 0xff9b) return true;                         // NAT64
  if (w[0] === 0x2002) return true;                                          // 6to4
  if (w[0] === 0x2001 && (w[1] === 0 || w[1] === 0xdb8)) return true;       // Teredo, documentation
  if (w[0] === 0x100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true; // discard
  return false;
}

type DohAnswer = { type: number; data: string };

/**
 * Resolves host via Cloudflare DoH (A and AAAA). True only when at least one address came back and
 * every address is public. Any DoH failure counts as "not safe" (fail closed).
 */
export async function hostResolvesPublic(host: string, doFetch: typeof fetch = fetch): Promise<boolean> {
  try {
    const lookups = await Promise.all((['A', 'AAAA'] as const).map(async (type) => {
      const res = await doFetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error('doh');
      const j = (await res.json()) as { Status?: number; Answer?: DohAnswer[] };
      if (j.Status !== 0 && j.Status !== 3) throw new Error('doh'); // NOERROR or NXDOMAIN
      return (j.Answer ?? []).filter((a) => a.type === 1 || a.type === 28);
    }));
    const answers = lookups.flat();
    if (!answers.length) return false;
    return answers.every((a) => (a.type === 1 ? !isPrivateIPv4(a.data) : !isPrivateIPv6(a.data)));
  } catch {
    return false;
  }
}

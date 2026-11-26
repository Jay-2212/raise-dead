import type { FeedItem } from './ReaderStore';
import { GAZETTE_URL } from './ReaderStore';
import { gazetteItems } from './gazette';

export type FeedResult = { title: string; items: FeedItem[] } | { error: string };

const MESSAGES: Record<string, string> = {
  blocked: 'That address is not allowed. Try a public feed URL.',
  bad_url: 'That does not look like a web address.',
  not_a_feed: 'That page is not an RSS or Atom feed.',
  rate_limited: 'You have raised many feeds today. Rest a while.',
  too_big: 'That feed is too large to unearth.',
};

/** Loads one feed through /api/feed. Never throws; failures come back as `{ error }`. */
export async function fetchFeed(url: string): Promise<FeedResult> {
  if (url === GAZETTE_URL) return { title: 'The Graveyard Gazette', items: gazetteItems(url) };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}api/feed?url=${encodeURIComponent(url)}`, { signal: ctl.signal });
    const data = (await res.json().catch(() => null)) as { title?: string; items?: Array<Omit<FeedItem, 'feedUrl'>>; error?: string } | null;
    if (!res.ok || !data || !Array.isArray(data.items)) {
      return { error: MESSAGES[data?.error ?? ''] ?? 'The signal is lost in the ether…' };
    }
    return { title: String(data.title || url), items: data.items.map((i) => ({ ...i, id: `${url}#${i.id}`, feedUrl: url })) };
  } catch {
    return { error: 'The signal is lost in the ether…' };
  } finally {
    clearTimeout(timer);
  }
}

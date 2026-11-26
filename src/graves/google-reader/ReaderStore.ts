/** Google Reader grave: subscriptions, read and starred state, all in localStorage. */
export interface Subscription { url: string; title: string }
export interface FeedItem {
  id: string; feedUrl: string; title: string; date: string; body: string; link: string;
}

const SUBS_KEY = 'rd-subscriptions';
const READ_KEY = 'rd-reader-read';
const STAR_KEY = 'rd-reader-starred';
const MAX_READ = 3000;
const MAX_STARS = 200;

/** Pseudo feed URL for the bundled, offline Graveyard Gazette. */
export const GAZETTE_URL = 'rd:gazette';

export const SEED_FEEDS: Subscription[] = [
  { url: GAZETTE_URL, title: 'The Graveyard Gazette' },
  { url: 'https://hnrss.org/frontpage', title: 'Hacker News' },
  { url: 'https://feeds.bbci.co.uk/news/rss.xml', title: 'BBC News' },
  { url: 'https://www.nasa.gov/feed/', title: 'NASA' },
  { url: 'https://xkcd.com/rss.xml', title: 'xkcd' },
  { url: 'https://hackaday.com/feed/', title: 'Hackaday' },
];

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch { return fallback; }
}
function save(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: state stays in memory */ }
}

export class ReaderStore {
  private subs: Subscription[];
  private read: string[];
  private readSet: Set<string>;
  private stars: FeedItem[];
  private items = new Map<string, FeedItem[]>();

  constructor() {
    const stored = load<unknown>(SUBS_KEY, null);
    this.subs = Array.isArray(stored)
      ? stored.filter((s): s is Subscription => !!s && typeof (s as Subscription).url === 'string' && typeof (s as Subscription).title === 'string')
      : SEED_FEEDS.map((s) => ({ ...s }));
    const r = load<unknown>(READ_KEY, []);
    this.read = Array.isArray(r) ? r.filter((x): x is string => typeof x === 'string') : [];
    this.readSet = new Set(this.read);
    const s = load<unknown>(STAR_KEY, []);
    this.stars = Array.isArray(s) ? s.filter((x): x is FeedItem => !!x && typeof (x as FeedItem).id === 'string') : [];
  }

  getSubscriptions(): Subscription[] { return this.subs; }
  addSubscription(url: string, title: string): boolean {
    if (this.subs.some((s) => s.url === url)) return false;
    this.subs.push({ url, title });
    save(SUBS_KEY, this.subs);
    return true;
  }
  removeSubscription(url: string): void {
    this.subs = this.subs.filter((s) => s.url !== url);
    this.items.delete(url);
    save(SUBS_KEY, this.subs);
  }
  setItems(feedUrl: string, items: FeedItem[]): void { this.items.set(feedUrl, items); }
  hasItems(feedUrl: string): boolean { return this.items.has(feedUrl); }
  getItems(feedUrl: string): FeedItem[] { return this.items.get(feedUrl) ?? []; }
  getAllItems(): FeedItem[] {
    return [...this.items.values()].flat().sort((a, b) => b.date.localeCompare(a.date));
  }
  getStarred(): FeedItem[] { return this.stars; }

  isRead(id: string): boolean { return this.readSet.has(id); }
  markRead(id: string): void {
    if (this.readSet.has(id)) return;
    this.readSet.add(id);
    this.read.push(id);
    if (this.read.length > MAX_READ) this.readSet.delete(this.read.shift() as string);
    save(READ_KEY, this.read);
  }
  markAllRead(feedUrl: string): void {
    for (const it of this.getItems(feedUrl)) this.markRead(it.id);
  }
  unreadCount(feedUrl: string): number {
    return this.getItems(feedUrl).filter((i) => !this.readSet.has(i.id)).length;
  }

  isStarred(id: string): boolean { return this.stars.some((s) => s.id === id); }
  toggleStar(item: FeedItem): boolean {
    const i = this.stars.findIndex((s) => s.id === item.id);
    if (i >= 0) this.stars.splice(i, 1);
    else {
      this.stars.unshift({ ...item });
      if (this.stars.length > MAX_STARS) this.stars.length = MAX_STARS;
    }
    save(STAR_KEY, this.stars);
    return i < 0;
  }
}

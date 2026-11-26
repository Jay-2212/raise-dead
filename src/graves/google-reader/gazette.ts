import type { FeedItem } from './ReaderStore';

/** Bundled offline feed (original text) so the grave always has something to read. Includes an XSS probe. */
const ENTRIES: Array<{ id: string; title: string; date: string; body: string }> = [
  { id: 'g1', title: 'Reader closes its doors; 1,000+ unread left behind', date: '2013-07-01T00:00:00Z',
    body: '<p>The reader of feeds was laid to rest on 1 July 2013. Its subscribers exported their lists and wandered off to other places.</p><p>Its epitaph: <em>Unread: 1,000+. Forever.</em></p>' },
  { id: 'g2', title: 'Notes on RSS: the quiet protocol that would not die', date: '2024-03-14T00:00:00Z',
    body: '<p>RSS is a plain text list of recent posts. Anyone can publish one, and any program can read it. That is the whole trick.</p><ul><li>Pick a site</li><li>Find its feed</li><li>Read without an algorithm</li></ul>' },
  { id: 'g3', title: 'How to add your own feed', date: '2024-03-15T00:00:00Z',
    body: '<p>Type a feed address into the box at the bottom of the left pane and press Enter. Feeds are fetched by the graveyard keeper, so most public sites work.</p>' },
  { id: 'g4', title: 'Safety check: scripts are turned to dust', date: '2024-03-16T00:00:00Z',
    body: '<p>This item hides a script tag and an inline handler. If you see no alert, the sanitiser did its job.</p><script>alert(1)</script><img src="x" onerror="alert(2)"><p>End of the safety check.</p>' },
];

export function gazetteItems(feedUrl: string): FeedItem[] {
  return ENTRIES.map((e) => ({ ...e, id: 'gazette#' + e.id, feedUrl, link: '' })).sort((a, b) => b.date.localeCompare(a.date));
}

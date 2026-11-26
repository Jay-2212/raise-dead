# Google Reader Grave — Tasks

## GraveApp scaffold
- [x] 1. Create `src/graves/google-reader/index.ts` (directory matches the grave id) default-exporting a `GraveApp` implementing `GraveApp`.
- [x] 2. `mount()`: inject three-pane HTML layout into container; initialise `ReaderStore`; render sidebar.
- [x] 3. `dispose()`: remove event listeners; clear DOM.

## Store
- [x] 4. Create `src/graves/googlereader/ReaderStore.ts` — class managing subscriptions, items, read/starred state in `localStorage`.
- [x] 5. Methods: `getSubscriptions()`, `addSubscription(url, title)`, `removeSubscription(url)`, `getItems(feedUrl)`, `markRead(id)`, `toggleStar(id)`, `markAllRead(feedUrl)`.
- [x] 6. On `mount()`, load `SEED_FEEDS` if `localStorage` has no existing subscriptions.

## Worker: feed endpoint
- [x] 7. Create `functions/api/feed.ts` (Pages Function, not a Worker) with `onRequestGet`.
- [x] 8. Implement URL validation: allow only `http://` / `https://`; resolve hostname; block RFC-1918 + loopback ranges.
- [x] 9. Implement `fetchWithTimeout(url, 8000, 2MB)` using `AbortController`.
- [x] 10. Parse response with a small built-in RSS/Atom reader (feedsmith dropped to avoid a Functions dependency); normalise to `{ title, items[] }` shape.
- [x] 11. Cache result in the edge Cache API (no KV binding needed) with `expirationTtl: 600`.
- [x] 12. Return JSON same-origin only (Origin and Sec-Fetch-Site checked; no CORS header) and `Cache-Control: max-age=600`.

## Feed fetching (client)
- [x] 13. Create `src/graves/googlereader/api.ts` — `fetchFeed(url): Promise<FeedResponse>` calling `GET /api/feed?url=<encoded>`.
- [x] 14. Handle errors (non-2xx, timeout) and return `{ error: string }` shape.

## Three-pane UI
- [x] 15. Implement sidebar: render subscription list with unread counts; "Starred items" virtual feed at top; "All items" virtual feed; "+ Add subscription" input at bottom.
- [x] 16. On subscription click, call `fetchFeed(url)`, merge items into store, render article list in centre pane.
- [x] 17. Implement article list: show title, date, bold=unread/normal=read; "Mark all read" button.
- [x] 18. On article click, mark as read, render sanitised body in right pane via DOMPurify.
- [x] 19. Add star icon to each article row; toggle `starred` in store on click; update "Starred items" virtual feed.
- [x] 20. Implement "+ Add subscription" form: validate non-empty input, call `fetchFeed`, on success add to store; show inline error on failure.
- [x] 21. Implement subscription removal (× icon in sidebar).

## DOMPurify
- [x] 22. Add `dompurify@3.x` (installed 3.5.0) (Apache-2.0) to `package.json`.
- [x] 23. Wrap all `innerHTML` assignments from feed item bodies with `DOMPurify.sanitize(..., { USE_PROFILES: { html: true } })`.
- [x] 24. Add DOMPurify credit to CREDITS.md.

## Responsive layout
- [x] 25. Apply CSS: three columns on desktop; stacked single column on mobile (width < 640 px) with back navigation between panes.

## QA
- [x] 26. Test XSS: feed item containing `<script>alert(1)</script>` renders sanitised (no alert).
- [x] 27. Test private-IP URL (e.g. `http://192.168.1.1/feed`) returns error response without crashing.
- [x] 28. Test add → remove → reload subscription cycle persists correctly.
- [x] 29. Credit: feedsmith not used; CREDITS.md notes the built-in parser.

## Notes (final polish pass, 2026-11-26)
- Tasks 26-28 verified headless on desktop and a 390 px phone (`scripts/qa-polish.mjs`, `/api/feed` mocked because Pages Functions don't run under `vite preview`). Parser and URL guard also run against the five live seed feeds in node. The deployed `/api/feed` itself is untested until deploy.
- Seed feed 'Killed by Google' has no RSS, so it was replaced by Hackaday; 'The Graveyard Gazette' is a bundled offline feed.
- Remote feed images are replaced by `[image omitted]` because the site CSP only allows same-origin images.
- Per-IP cap: 60 uncached feed loads a day (`FEED_PER_IP`), stored in the existing D1 `quota` table. No migration needed.

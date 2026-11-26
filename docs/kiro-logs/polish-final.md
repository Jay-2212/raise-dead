# Final polish pass (2026-11-26)

## Google Reader grave (now resurrectable)
- `data/graves.json` and `public/data/graves.json`: `google-reader.resurrectable = true`. The ritual incantation and medal already existed.
- `src/graves/google-reader/`: `index.ts` (GraveApp), `GoogleReader.ts` (three-pane UI, phone layout with back buttons), `ReaderStore.ts` (subscriptions, read and starred state in localStorage), `api.ts`, `gazette.ts` (bundled offline feed, includes an XSS probe).
- `functions/api/feed.ts`: GET `/api/feed?url=`. http(s) only, ports 80/443, no credentials, no IP literals or internal names, redirects re-validated per hop, 8 s timeout, 2 MB cap, edge Cache API for 10 min, 60 uncached loads per hashed IP per day (existing D1 `quota` table, no migration), same-origin check.
- Deviations from the spec: feedsmith replaced by a small built-in parser; Cache API instead of KV; "Killed by Google" seed replaced by Hackaday (it has no RSS). Details in the spec's tasks.md. All 29 tasks ticked.
- Sanitising: DOMPurify 3.5.0 removes scripts, handlers, forms, frames and styles. Links are forced to `target=_blank rel=noopener`. Remote images become `[image omitted]` because the site CSP allows only same-origin images.

## Fixes
- `npm run lint` never worked (eslint not installed, no config). Added an ESLint 9 flat config, fixed 2 errors (useless regex escape; control-char regex with a justified disable) and 10 unused-variable warnings. 10 `any` warnings remain (Phaser scene refs, rex joystick, GraveOverlay handler stash).
- Grave overlay on phones (<640 px): slimmer frame, padding and header. On a 390 px screen the tribute area grew from roughly 300x330 to 360x600 px. Applies to every grave.

## Verification (headless Chromium, `scripts/qa-polish.mjs`, built bundle via `vite preview`)
Desktop 1280x720 and phone 390x844 touch: one press enters; rotating the viewport keeps the canvas inside the window; ritual to overlay and Esc close work for Reader and Clicky; reader feeds, items, sanitising, star, add, blocked-URL error, remove and localStorage persistence all work. All 26 checks PASS. Console shows no errors or warnings except the 400 from the deliberately blocked test URL (mocked).
`/api/feed` is mocked because Pages Functions don't run under `vite preview`. The parser and URL guard were run in node against the live HN, BBC, NASA, xkcd and Hackaday feeds. The deployed endpoint is untested.
Chromium needed libatk, libatspi, libXcomposite and libXdamage; these were unpacked from Debian debs into /tmp (nothing installed system-wide). Run with `LD_LIBRARY_PATH` pointing at them and `CHROME=<headless_shell>`.

## Not done
- polish-pass task 11 (commit, push, deploy, live check) is left to the orchestrator.
- Loading feedback: PreloadScene already has a progress bar and no new flashes showed up in the headless runs, so no loading changes were made.
- The Phaser chunk-size build warning (1.4 MB) is unchanged.

## Checks
typecheck, typecheck:functions, build: clean. lint: 0 errors, 10 warnings.

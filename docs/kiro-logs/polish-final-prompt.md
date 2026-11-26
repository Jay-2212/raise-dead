# Raise Dead: final Kiroween quality pass

Repo: Phaser 3 + Vite + TypeScript game deployed to Cloudflare Pages (functions/ = Pages Functions, migrations/ = D1). Read README.md, PLAN.md, .kiro/specs/polish-pass, .kiro/specs/google-reader-grave, and relevant src/ before changing anything.

1) Quality pass: find and fix bugs, console errors/warnings, mobile and window-resize/layout issues, and loading jank (e.g. asset loading flashes, missing loading feedback). Finish any unchecked tasks in .kiro/specs/polish-pass/tasks.md. Use a headless browser (playwright/chromium may be cached under ~/.cache/ms-playwright; `npx vite preview` after build) to load the game at desktop and mobile viewport sizes, collect console errors, and verify the resurrection ritual still works end to end. Do not remove features or change the art direction.
2) Google Reader grave: it is currently decorative. If achievable without risk to the rest of the game, implement it as a small working tribute following .kiro/specs/google-reader-grave (requirements/design/tasks), ticking tasks as done. Keep it self-contained, no new paid services, no new network dependencies beyond what the spec allows. If it's too risky or large, implement the smallest meaningful slice and note what's left in tasks.md.
3) Run `npm run typecheck`, `npm run typecheck:functions`, `npm run lint`, `npm run build`; all must be clean (fix errors, don't disable rules wholesale).
4) Update the Kiro spec task lists, CREDITS/README if new assets or credits are added, and write docs/kiro-logs/polish-final.md summarising the session.

Do NOT git commit, push, or deploy; the orchestrator will. Never touch .dev.vars, .env or secrets. If the same failure repeats more than twice, stop that sub-goal and note it. End with a concise summary: user-visible changes, bugs fixed, Google Reader status, build/lint/typecheck results.

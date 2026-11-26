// Final-pass QA. Usage: CHROME=/path/to/chrome node scripts/qa-polish.mjs [baseUrl] [outDir]
// Needs `npx vite preview --port 4173` running. /api/feed is mocked (Pages Functions don't run under vite preview).
import { chromium } from 'playwright-core';
import fs from 'fs';
const BASE = process.argv[2] || 'http://127.0.0.1:4173/';
const OUT = process.argv[3] || '/tmp/qa';
fs.mkdirSync(OUT, { recursive: true });
// Remote runs from a sandbox: Chromium ignores HTTPS_PROXY, so hand it to Playwright explicitly.
const proxyEnv = process.env.HTTPS_PROXY || process.env.https_proxy;
let proxy;
if (proxyEnv && !/^https?:\/\/(127\.0\.0\.1|localhost)/.test(BASE)) {
  const u = new URL(proxyEnv);
  proxy = { server: `${u.protocol}//${u.host}`, username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
}
const b = await chromium.launch({ proxy, executablePath: process.env.CHROME || '/usr/bin/chromium',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
const REMOTE = !/^https?:\/\/(127\.0\.0\.1|localhost)/.test(BASE);
const results = []; const logs = [];
// Screenshots are evidence only: never let a slow font or paint fail a functional run.
const shot = async (pg, name) => {
  try { await pg.screenshot({ path: `${OUT}/${name}.png`, timeout: 8000, animations: 'disabled', caret: 'initial' }); }
  catch (e) { logs.push(`[screenshot skipped] ${name}: ${String(e.message).split('\n')[0]}`); }
};
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

async function session(label, ctxOpts, tapEnter) {
  const ctx = await b.newContext(ctxOpts);
  const pg = await ctx.newPage();
  const errs = [];
  await pg.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  if (!REMOTE) await pg.route('**/api/feed**', async r => {
    const u = new URL(r.request().url()).searchParams.get('url') || '';
    if (u.includes('192.168')) return r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"blocked"}' });
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ title: 'Test Feed', items: [{ id: 'a1', title: 'Hello & welcome', date: '2026-11-25T10:00:00Z', body: '<p>Body <b>one</b></p><script>window.__xss=1</script><img src="https://x.test/i.png" alt="pic"><a href="javascript:alert(1)">bad</a>', link: 'https://example.com/a' }] }) });
  });
  pg.on('console', m => { if (['error', 'warning'].includes(m.type())) errs.push(`[${m.type()}] ${m.text()}`); });
  pg.on('pageerror', e => errs.push(`[pageerror] ${e}`));
  pg.on('requestfailed', r => { if (!/fonts\./.test(r.url())) errs.push(`[reqfailed] ${r.url()}`); });
  await pg.goto(BASE + '?debug=1', { waitUntil: 'commit', timeout: 60000 });
  const act = k => pg.evaluate(`window.__RD.game.scene.isActive("${k}")`);
  for (let i = 0; i < 160; i++) { await pg.waitForTimeout(500); if (await pg.evaluate(() => !!window.__RD && window.__RD.game.scene.isActive('TitleScene')).catch(() => false)) break; }
  await pg.waitForTimeout(1500);
  await shot(pg, `${label}_title`);
  const vp = pg.viewportSize();
  if (tapEnter) await pg.touchscreen.tap(vp.width / 2, vp.height / 2); else await pg.keyboard.press('Enter');
  await pg.waitForTimeout(4000);
  check(`${label}: one press enters graveyard`, await act('GraveyardWorld'));
  await pg.waitForTimeout(2500);
  await shot(pg, `${label}_world`);
  await pg.setViewportSize({ width: vp.height, height: vp.width }); await pg.waitForTimeout(800);
  const cs = await pg.evaluate(() => { const c = document.querySelector('canvas'); const r = c.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), window.innerWidth, window.innerHeight]; });
  check(`${label}: canvas fits after rotate`, cs[0] <= cs[2] + 1 && cs[1] <= cs[3] + 1, JSON.stringify(cs));
  await shot(pg, `${label}_rotated`);
  await pg.setViewportSize(vp); await pg.waitForTimeout(600);
  for (const id of ['google-reader', 'clippy']) {
    await pg.evaluate(`window.__RD.teleportToGrave('${id}')`); await pg.waitForTimeout(1200);
    await pg.keyboard.press('f'); await pg.waitForTimeout(600);
    if (!(await act('ResurrectionRitual'))) await pg.evaluate(`window.__RD.raise('${id}')`);
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await pg.waitForTimeout(500); up = await pg.evaluate(() => !!document.getElementById('grave-overlay')); }
    check(`${label}: ritual -> overlay for ${id}`, up);
    await pg.waitForTimeout(1200);
    if (id === 'google-reader') {
      await shot(pg, `${label}_reader_1`);
      logs.push(label + ' viewport ' + await pg.evaluate(() => innerWidth + 'x' + innerHeight + ' panel ' + JSON.stringify(document.querySelector('#grave-overlay > div > div').getBoundingClientRect())));
      const q = (s, o) => pg.locator(s, o);
      const back = async () => { const bb = q('.rdgr-back:visible'); if (await bb.count()) await bb.first().click(); };
      check(`${label}: reader has >=3 feeds`, (await q('.rdgr-side .rdgr-scroll > div').count()) >= 5);
      if (await pg.evaluate(() => document.querySelector('.rdgr').classList.contains('narrow'))) {
        await q('.rdgr-side .rdgr-scroll > div').nth(3).locator('button').first().click();
      }
      await pg.waitForTimeout(500);
      const itemCount = await q('.rdgr-it').count();
      check(`${label}: gazette lists items`, itemCount >= 3, String(itemCount));
      if (REMOTE) {
        await back();
        await q('.rdgr-side .rdgr-scroll > div', { hasText: 'Hacker News' }).first().locator('button').first().click();
        let n = 0;
        for (let i = 0; i < 40 && n < 5; i++) { await pg.waitForTimeout(500); n = await q('.rdgr-it').count(); }
        check(`${label}: real /api/feed returns Hacker News items`, n >= 5, n >= 5 ? String(n) : `${n} :: ${(await q('.rdgr-list').innerText()).replace(/\s+/g, ' ').slice(0, 160)}`);
        await back();
        await q('.rdgr-add input').fill('http://127.0.0.1/feed'); await q('.rdgr-add input').press('Enter'); await pg.waitForTimeout(1500);
        check(`${label}: real /api/feed blocks 127.0.0.1`, /not allowed/.test(await q('.rdgr-err').innerText()));
        await back();
        await q('.rdgr-side .rdgr-scroll > div').nth(3).locator('button').first().click(); await pg.waitForTimeout(400);
      }
      await q('.rdgr-it').first().click(); await pg.waitForTimeout(300);
      await shot(pg, `${label}_reader_2`);
      await back(); await pg.waitForTimeout(200);
      // the XSS probe is the 'Safety check' item
      await q('.rdgr-it', { hasText: 'Safety check' }).first().click(); await pg.waitForTimeout(300);
      const xss = await pg.evaluate(() => ({ x: window.__xss, scripts: document.querySelectorAll('.rdgr-art script').length, h: document.querySelector('.rdgr-art').innerHTML.includes('onerror') }));
      check(`${label}: article sanitised`, !xss.x && xss.scripts === 0 && !xss.h);
      await back();
      await q('.rdgr-star').first().click(); await pg.waitForTimeout(200);
      check(`${label}: star persisted`, (await pg.evaluate(() => JSON.parse(localStorage.getItem('rd-reader-starred') || '[]').length)) === 1);
      await back();
      if (!REMOTE) {
      await q('.rdgr-add input').fill('https://example.org/feed.xml'); await q('.rdgr-add input').press('Enter'); await pg.waitForTimeout(600);
      check(`${label}: add feed persists`, (await pg.evaluate(() => JSON.parse(localStorage.getItem('rd-subscriptions')).length)) === 7);
      await back();
      await q('.rdgr-add input').fill('http://192.168.1.1/bad'); await q('.rdgr-add input').press('Enter'); await pg.waitForTimeout(500);
      check(`${label}: blocked url shows error`, /not allowed/.test(await q('.rdgr-err').innerText()));
      await q('.rdgr-x').last().click(); await pg.waitForTimeout(200);
      check(`${label}: remove feed`, (await pg.evaluate(() => JSON.parse(localStorage.getItem('rd-subscriptions')).length)) === 6);
      }
    }
    await pg.keyboard.press('Escape'); await pg.waitForTimeout(2200);
    check(`${label}: Esc closes ${id}`, !(await pg.evaluate(() => !!document.getElementById('grave-overlay'))));
  }
  logs.push(`--- ${label} console (${errs.length})`, ...errs);
  await ctx.close();
}

await session('desktop', { viewport: { width: 1280, height: 720 } }, false);
await session('mobile', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }, true);
console.log(results.join('\n')); console.log(logs.join('\n'));
await b.close();

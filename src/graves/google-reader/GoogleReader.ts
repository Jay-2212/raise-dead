import DOMPurify from 'dompurify';
import { ReaderStore, GAZETTE_URL, type FeedItem } from './ReaderStore';
import { fetchFeed } from './api';

const STARRED = 'rd:starred';
const ALL = 'rd:all';
const NARROW_PX = 640;

const CSS = `
.rdgr{--hd:#1a73e8;--sb:#f1f3f4;--bg:#fff;--tx:#202124;--mut:#5f6368;--ln:#dadce0;
  display:flex;flex-direction:column;width:100%;height:100%;min-height:0;background:var(--bg);color:var(--tx);
  font:14px/1.45 Arial,Helvetica,sans-serif;border:1px solid #2b3a4f;border-radius:6px;overflow:hidden;text-align:left}
.rdgr *{box-sizing:border-box}
.rdgr-hd{background:var(--hd);color:#fff;padding:6px 12px;display:flex;align-items:center;gap:8px;flex:none;min-height:38px}
.rdgr-hd b{font-weight:700;font-size:15px;flex:1}
.rdgr button{font:inherit;cursor:pointer;touch-action:manipulation}
.rdgr-hd button{background:rgba(255,255,255,.18);color:#fff;border:1px solid rgba(255,255,255,.5);border-radius:3px;padding:3px 10px}
.rdgr-hd button:hover{background:rgba(255,255,255,.3)}
.rdgr-main{display:flex;flex:1;min-height:0}
.rdgr-side{width:210px;background:var(--sb);border-right:1px solid var(--ln);display:flex;flex-direction:column;flex:none;min-height:0}
.rdgr-list{width:300px;border-right:1px solid var(--ln);display:flex;flex-direction:column;flex:none;min-height:0}
.rdgr-art{flex:1;overflow:auto;padding:16px 20px;min-width:0;min-height:0}
.rdgr-scroll{overflow:auto;flex:1;min-height:0}
.rdgr-row{display:flex;align-items:center;gap:4px;padding:6px 10px;cursor:pointer;border-left:3px solid transparent;width:100%;background:none;border-top:0;border-right:0;border-bottom:0;color:inherit;text-align:left}
.rdgr-row:hover{background:#e4e7ea}
.rdgr-row.sel{background:#d2e3fc;border-left-color:var(--hd);font-weight:700}
.rdgr-row .t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rdgr-row .n{color:var(--mut);font-size:12px}
.rdgr-x{background:none;border:0;color:var(--mut);padding:0 4px;font-size:16px}
.rdgr-x:hover{color:#c5221f}
.rdgr-add{border-top:1px solid var(--ln);padding:8px;display:flex;flex-direction:column;gap:4px;flex:none}
.rdgr-add input{width:100%;padding:6px;border:1px solid #bbb;border-radius:3px;font:inherit;min-width:0}
.rdgr-err{color:#c5221f;font-size:12px;min-height:0}
.rdgr-sec{font-size:11px;color:var(--mut);text-transform:uppercase;padding:8px 10px 2px}
.rdgr-bar{padding:6px 10px;border-bottom:1px solid var(--ln);display:flex;gap:8px;align-items:center;flex:none;background:#fafafa}
.rdgr-bar b{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rdgr-bar button{background:#fff;border:1px solid #bbb;border-radius:3px;padding:2px 8px}
.rdgr-it{display:flex;gap:6px;padding:8px 10px;border-bottom:1px solid #eee;cursor:pointer;align-items:flex-start;width:100%;background:none;border-top:0;border-left:3px solid transparent;border-right:0;color:inherit;text-align:left}
.rdgr-it:hover{background:#f5f8ff}
.rdgr-it.sel{background:#e8f0fe;border-left-color:var(--hd)}
.rdgr-it.unread .tt{font-weight:700}
.rdgr-it .tt{font-weight:400;display:block}
.rdgr-it .dt{font-size:12px;color:var(--mut)}
.rdgr-star{background:none;border:0;font-size:18px;line-height:1;color:#b0b0b0;padding:0 2px}
.rdgr-star.on{color:#f4b400}
.rdgr-art h2{margin:0 0 4px;font-size:20px}
.rdgr-art h2 a{color:var(--hd);text-decoration:none}
.rdgr-art .dt{color:var(--mut);font-size:12px;margin-bottom:12px}
.rdgr-art img{max-width:100%;height:auto}
.rdgr-art pre{overflow:auto}
.rdgr-art a{color:var(--hd)}
.rdgr-msg{padding:24px 16px;color:var(--mut);text-align:center}
.rdgr-back{display:none}
.rdgr.narrow .rdgr-side,.rdgr.narrow .rdgr-list{width:100%;border-right:0}
.rdgr.narrow .rdgr-back{display:inline-block}
.rdgr.narrow[data-view=subs] .rdgr-list,.rdgr.narrow[data-view=subs] .rdgr-art,
.rdgr.narrow[data-view=list] .rdgr-side,.rdgr.narrow[data-view=list] .rdgr-art,
.rdgr.narrow[data-view=article] .rdgr-side,.rdgr.narrow[data-view=article] .rdgr-list{display:none}
.rdgr button:focus-visible,.rdgr input:focus-visible{outline:2px solid #f4b400;outline-offset:1px}
`;

/** Sanitise feed HTML: no scripts, handlers, forms, frames or styles; links open safely in a new tab. */
function clean(html: string): string {
  const out = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
    FORBID_ATTR: ['style'],
    RETURN_DOM_FRAGMENT: true,
  }) as DocumentFragment;
  out.querySelectorAll('img').forEach((img) => {
    // The page CSP only allows our own images, so remote pictures would show as broken icons.
    const note = document.createElement('em');
    note.textContent = img.getAttribute('alt') ? `[image: ${img.getAttribute('alt')}]` : '[image omitted]';
    img.replaceWith(note);
  });
  out.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') ?? '';
    if (/^https?:/i.test(href)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer nofollow'); }
    else a.removeAttribute('href');
  });
  const box = document.createElement('div');
  box.appendChild(out);
  return box.innerHTML;
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
}

export class GoogleReader {
  private store = new ReaderStore();
  private root!: HTMLElement;
  private style!: HTMLStyleElement;
  private ro: ResizeObserver | null = null;
  private current = GAZETTE_URL;
  private openId: string | null = null;
  private loading = false;
  private addError = '';
  private listError = '';
  private token = 0;
  private disposed = false;

  constructor(private container: HTMLElement) {}

  async mount(): Promise<void> {
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    this.root = document.createElement('div');
    this.root.className = 'rdgr';
    this.root.dataset.view = 'subs';
    this.root.setAttribute('role', 'application');
    this.root.setAttribute('aria-label', 'Feed reader');
    this.container.style.overflow = 'hidden';
    this.container.append(this.style, this.root);
    this.ro = new ResizeObserver(() => this.root.classList.toggle('narrow', this.container.clientWidth < NARROW_PX));
    this.ro.observe(this.container);
    this.root.classList.toggle('narrow', this.container.clientWidth < NARROW_PX);
    // Desktop: open the first feed straight away. Mobile starts on the subscription list.
    this.render();
    await this.select(this.current, true);
  }

  dispose(): void {
    this.disposed = true;
    this.token++;
    this.ro?.disconnect();
    this.root?.remove();
    this.style?.remove();
  }

  private virtualItems(url: string): FeedItem[] {
    if (url === STARRED) return this.store.getStarred();
    if (url === ALL) return this.store.getAllItems();
    return this.store.getItems(url);
  }

  private async select(url: string, stay = false): Promise<void> {
    this.current = url;
    this.openId = null;
    this.listError = '';
    if (!stay) this.root.dataset.view = 'list';
    const real = url !== STARRED && url !== ALL;
    if (real && !this.store.hasItems(url)) {
      const my = ++this.token;
      this.loading = true;
      this.render();
      const res = await fetchFeed(url);
      if (this.disposed || my !== this.token) return;
      this.loading = false;
      if ('error' in res) this.listError = res.error;
      else {
        this.store.setItems(url, res.items);
        const sub = this.store.getSubscriptions().find((s) => s.url === url);
        if (sub && /^https?:\/\//.test(sub.title)) sub.title = res.title;
      }
    }
    this.render();
  }

  private title(url: string): string {
    if (url === STARRED) return 'Starred items';
    if (url === ALL) return 'All items';
    return this.store.getSubscriptions().find((s) => s.url === url)?.title ?? 'Feed';
  }

  private el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  private render(): void {
    const view = this.root.dataset.view ?? 'subs';
    const keep = this.root.querySelector<HTMLInputElement>('.rdgr-add input');
    const typed = keep?.value ?? '';
    const hadFocus = !!keep && document.activeElement === keep;
    this.root.replaceChildren();

    const hd = this.el('div', 'rdgr-hd');
    hd.append(this.el('b', '', 'Reader (2005–2013)'));
    this.root.append(hd);

    const main = this.el('div', 'rdgr-main');
    main.append(this.renderSide(typed), this.renderList(), this.renderArticle());
    this.root.append(main);
    this.root.dataset.view = view;
    if (hadFocus) this.root.querySelector<HTMLInputElement>('.rdgr-add input')?.focus();
  }

  private row(label: string, url: string, count?: number, removable = false): HTMLElement {
    const wrap = this.el('div', 'rdgr-row' + (this.current === url ? ' sel' : ''));
    wrap.style.padding = '0';
    const b = this.el('button', 'rdgr-row' + (this.current === url ? ' sel' : ''));
    b.style.border = '0';
    b.append(this.el('span', 't', label));
    if (count) b.append(this.el('span', 'n', `(${count})`));
    b.addEventListener('click', () => void this.select(url));
    wrap.className = '';
    wrap.style.display = 'flex';
    wrap.append(b);
    if (removable) {
      const x = this.el('button', 'rdgr-x', '×');
      x.title = 'Unsubscribe';
      x.setAttribute('aria-label', `Unsubscribe from ${label}`);
      x.addEventListener('click', () => {
        this.store.removeSubscription(url);
        if (this.current === url) { this.current = ALL; this.openId = null; }
        this.render();
      });
      wrap.append(x);
    }
    return wrap;
  }

  private renderSide(typed: string): HTMLElement {
    const side = this.el('div', 'rdgr-side');
    const sc = this.el('div', 'rdgr-scroll');
    sc.append(this.row(`Starred items`, STARRED, this.store.getStarred().length), this.row('All items', ALL));
    sc.append(this.el('div', 'rdgr-sec', 'Subscriptions'));
    for (const s of this.store.getSubscriptions()) sc.append(this.row(s.title, s.url, this.store.unreadCount(s.url), s.url !== GAZETTE_URL));
    side.append(sc);

    const add = this.el('form', 'rdgr-add');
    const input = this.el('input');
    input.type = 'url';
    input.placeholder = 'Add feed URL, press Enter';
    input.setAttribute('aria-label', 'Add subscription');
    input.value = typed;
    input.maxLength = 500;
    const err = this.el('div', 'rdgr-err', this.addError);
    err.setAttribute('role', 'alert');
    add.append(input, err);
    add.addEventListener('submit', (e) => { e.preventDefault(); void this.addFeed(input.value.trim()); });
    side.append(add);
    return side;
  }

  private async addFeed(url: string): Promise<void> {
    if (!url) { this.addError = 'Type a feed address first.'; this.render(); return; }
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    if (this.store.getSubscriptions().some((s) => s.url === url)) { this.addError = 'You already follow that one.'; this.render(); return; }
    this.addError = 'Summoning…';
    this.render();
    const res = await fetchFeed(url);
    if (this.disposed) return;
    if ('error' in res) { this.addError = res.error; this.render(); return; }
    this.store.addSubscription(url, res.title);
    this.store.setItems(url, res.items);
    this.addError = '';
    this.current = url;
    this.openId = null;
    this.listError = '';
    this.root.dataset.view = 'list';
    this.render();
    const input = this.root.querySelector<HTMLInputElement>('.rdgr-add input');
    if (input) input.value = '';
  }

  private renderList(): HTMLElement {
    const col = this.el('div', 'rdgr-list');
    const bar = this.el('div', 'rdgr-bar');
    const back = this.el('button', 'rdgr-back', '‹ Feeds');
    back.addEventListener('click', () => { this.root.dataset.view = 'subs'; this.render(); });
    bar.append(back, this.el('b', '', this.title(this.current)));
    const mark = this.el('button', '', 'Mark all read');
    mark.addEventListener('click', () => {
      if (this.current === ALL) this.store.getAllItems().forEach((i) => this.store.markRead(i.id));
      else if (this.current === STARRED) this.store.getStarred().forEach((i) => this.store.markRead(i.id));
      else this.store.markAllRead(this.current);
      this.render();
    });
    bar.append(mark);
    col.append(bar);

    const sc = this.el('div', 'rdgr-scroll');
    const items = this.virtualItems(this.current);
    if (this.loading) sc.append(this.el('div', 'rdgr-msg', 'Raising the feed…'));
    else if (this.listError) {
      sc.append(this.el('div', 'rdgr-msg', this.listError));
      const retry = this.el('button', '', 'Try again');
      retry.style.cssText = 'display:block;margin:0 auto;padding:4px 12px';
      retry.addEventListener('click', () => void this.select(this.current, true));
      sc.append(retry);
    } else if (!items.length) sc.append(this.el('div', 'rdgr-msg', this.current === STARRED ? 'Nothing starred yet. Click ☆ on an article.' : 'No articles here yet. Open a subscription first.'));
    for (const it of items) {
      const unread = !this.store.isRead(it.id);
      const row = this.el('div', `rdgr-it${unread ? ' unread' : ''}${this.openId === it.id ? ' sel' : ''}`);
      const star = this.el('button', `rdgr-star${this.store.isStarred(it.id) ? ' on' : ''}`, this.store.isStarred(it.id) ? '★' : '☆');
      star.setAttribute('aria-label', 'Star this article');
      star.setAttribute('aria-pressed', String(this.store.isStarred(it.id)));
      star.addEventListener('click', (e) => { e.stopPropagation(); this.store.toggleStar(it); this.render(); });
      const txt = this.el('span');
      txt.style.cssText = 'flex:1;min-width:0';
      txt.append(this.el('span', 'tt', it.title), this.el('span', 'dt', `${fmtDate(it.date)}${it.date ? ' · ' : ''}${this.sourceName(it.feedUrl)}`));
      row.append(star, txt);
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      const open = () => { this.openId = it.id; this.store.markRead(it.id); this.root.dataset.view = 'article'; this.render(); };
      row.addEventListener('click', open);
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      sc.append(row);
    }
    col.append(sc);
    return col;
  }

  private sourceName(feedUrl: string): string {
    return this.store.getSubscriptions().find((s) => s.url === feedUrl)?.title ?? '';
  }

  private renderArticle(): HTMLElement {
    const art = this.el('div', 'rdgr-art');
    const it = this.openId ? [...this.virtualItems(this.current)].find((i) => i.id === this.openId) : undefined;
    if (!it) {
      art.append(this.el('div', 'rdgr-msg', 'Pick an article to read.'));
      return art;
    }
    const back = this.el('button', 'rdgr-back', '‹ Articles');
    back.style.marginBottom = '8px';
    back.addEventListener('click', () => { this.root.dataset.view = 'list'; this.render(); });
    const h = this.el('h2');
    if (it.link) {
      const a = this.el('a', '', it.title);
      a.href = it.link; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
      h.append(a);
    } else h.textContent = it.title;
    art.append(back, h, this.el('div', 'dt', `${fmtDate(it.date)} · ${this.sourceName(it.feedUrl)}`));
    const body = this.el('div');
    body.innerHTML = clean(it.body);
    art.append(body);
    return art;
  }
}

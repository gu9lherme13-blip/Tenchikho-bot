(() => {
'use strict';
const $app = document.getElementById('app');
let boot = null, timers = [], panelOpen = false;
const TZS = [['America/Sao_Paulo', 'Brasília'], ['America/Manaus', 'Manaus'], ['America/Fortaleza', 'Nordeste'], ['Europe/Lisbon', 'Lisboa'], ['America/New_York', 'Nova York'], ['UTC', 'UTC']];
const tzName = (tz) => (TZS.find((t) => t[0] === tz) || [0, tz])[1];
const NAV = [['/news', 'Início'], ['/news/noticias', 'Notícias'], ['/news/atualizacoes', 'Atualizações'], ['/news/eventos', 'Eventos'], ['/news/anuncios', 'Anúncios'], ['/news/chat', 'Chat'], ['/news/sobre', 'Sobre']];

// ───── utilidades ─────
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (x) => { if (x == null || x === false) return; if (Array.isArray(x)) x.forEach(add); else el.append(x instanceof Node ? x : document.createTextNode(String(x))); };
  kids.forEach(add);
  return el;
}
async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/news/api' + path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-TK-News': '1' }, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch { /* sem corpo */ }
  if (!r.ok) { const e = new Error(j.error || 'Algo deu errado. Tente de novo.'); e.status = r.status; e.code = j.code; throw e; }
  return j;
}
const fmtDT = (t, tz) => new Date(t).toLocaleString('pt-BR', { timeZone: tz || undefined, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtD = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
const fmtT = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function toast(msg) { const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const setTitle = (t) => { document.title = t ? `${t} — TENCHIKHO NEWS` : 'TENCHIKHO NEWS'; };

// ───── Markdown seguro (tudo vira nós DOM; nada de innerHTML) ─────
const safeUrl = (u) => /^https:\/\/[^\s"'<>]+$/i.test(u) || /^\/news\/[A-Za-z0-9\/_.#?=&-]*$/.test(u);
function link(u, text) {
  if (!safeUrl(u)) return text;
  const ext = u.startsWith('http');
  return h('a', { href: u, target: ext ? '_blank' : null, rel: ext ? 'noopener noreferrer nofollow ugc' : null, 'data-link': ext ? null : '1' }, text);
}
function inline(s) {
  const out = []; const re = /(\*\*[^*]+\*\*)|(\*[^*\s][^*]*\*)|(`[^`]+`)|(\[[^\]]+\]\([^)\s]+\))|(https:\/\/[^\s<]+)/g; let i = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > i) out.push(s.slice(i, m.index));
    let t = m[0];
    if (m[1]) out.push(h('strong', {}, inline(t.slice(2, -2))));
    else if (m[2]) out.push(h('em', {}, t.slice(1, -1)));
    else if (m[3]) out.push(h('code', {}, t.slice(1, -1)));
    else if (m[4]) { const mm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t); out.push(link(mm[2], mm[1])); }
    else { const tail = (/[.,;:!?)]+$/.exec(t) || [''])[0]; if (tail) t = t.slice(0, -tail.length); out.push(link(t, t)); if (tail) out.push(tail); }
    i = m.index + m[0].length;
  }
  if (i < s.length) out.push(s.slice(i));
  return out;
}
function md(src) {
  const root = h('div', { class: 'prose' }); const L = String(src || '').split('\n'); let i = 0;
  const blockStart = (l) => /^(#{1,3}\s|[-*]\s|\d+\.\s|>\s?|---+$|!\[|@\[video\])/.test(l);
  while (i < L.length) {
    const l = L[i]; let m;
    if (!l.trim()) { i++; continue; }
    if ((m = /^(#{1,3})\s+(.+)$/.exec(l))) { root.append(h(m[1].length === 1 ? 'h2' : 'h3', {}, inline(m[2]))); i++; continue; }
    if ((m = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(l.trim()))) { if (safeUrl(m[2])) root.append(h('img', { src: m[2], alt: m[1], loading: 'lazy' })); i++; continue; }
    if ((m = /^@\[video\]\(([^)\s]+)\)$/.exec(l.trim()))) {
      const yt = /^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(m[1]);
      if (yt) root.append(h('iframe', { class: 'embed', src: 'https://www.youtube-nocookie.com/embed/' + yt[1], loading: 'lazy', allowfullscreen: true, title: 'Vídeo', sandbox: 'allow-scripts allow-same-origin allow-presentation', referrerpolicy: 'strict-origin-when-cross-origin' }));
      else if (/^https:\/\/[^\s"'<>]+\.(mp4|webm)(\?[^\s"'<>]*)?$/i.test(m[1])) root.append(h('video', { src: m[1], controls: true, preload: 'metadata', playsinline: true }));
      i++; continue;
    }
    if (/^---+$/.test(l.trim())) { root.append(h('hr')); i++; continue; }
    if (/^[-*]\s+/.test(l) || /^\d+\.\s+/.test(l)) {
      const ord = /^\d+\./.test(l); const re = ord ? /^\d+\.\s+(.*)$/ : /^[-*]\s+(.*)$/; const ul = h(ord ? 'ol' : 'ul');
      while (i < L.length && re.test(L[i])) { ul.append(h('li', {}, inline(re.exec(L[i])[1]))); i++; }
      root.append(ul); continue;
    }
    if (/^>\s?/.test(l)) { const q = []; while (i < L.length && /^>\s?/.test(L[i])) { q.push(L[i].replace(/^>\s?/, '')); i++; } root.append(h('blockquote', {}, inline(q.join(' ')))); continue; }
    const p = []; while (i < L.length && L[i].trim() && (p.length === 0 || !blockStart(L[i]))) { p.push(L[i]); i++; }
    const para = h('p'); p.forEach((x, n) => { if (n) para.append(h('br')); para.append(...inline(x)); }); root.append(para);
  }
  return root;
}

// ───── Roteamento ─────
function go(path, replace) { history[replace ? 'replaceState' : 'pushState']({}, '', path); render(); window.scrollTo(0, 0); }
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault(); go(a.getAttribute('href'));
});
addEventListener('popstate', render);

function layout(active) {
  const unread = boot ? boot.unread : 0;
  const bell = h('button', { class: 'iconbtn', 'aria-label': 'Notificações', onclick: () => togglePanel() }, '🔔', unread ? h('span', { class: 'dot' }, unread > 9 ? '9+' : unread) : null);
  const top = h('header', { class: 'top' },
    h('div', { class: 'row' },
      h('a', { class: 'brand', href: '/news', 'data-link': '1' }, h('img', { src: '/assets/resources/news-logo.png', alt: '' }), h('span', {}, 'TENCHIKHO ', h('b', {}, 'NEWS'))),
      h('span', { class: 'grow' }), h('a', { class: 'btn ghost sm', href: '/' }, '← Site'), bell),
    h('nav', { class: 'nav', 'aria-label': 'Navegação do Tenchikho News' }, NAV.map(([href, label]) => h('a', { href, 'data-link': '1', class: active === href ? 'on' : null, 'aria-current': active === href ? 'page' : null }, label))));
  const main = h('main', { class: 'wrap' });
  const foot = h('footer', { class: 'ft' }, h('div', { class: 'wrap' }, '♡ Feito para comunidades que brilham no escuro. ', h('a', { href: '/' }, 'tenchikho.site'), ' · ', h('a', { href: '/news/admin', 'data-link': '1' }, 'Área do TENCHIKHO')));
  $app.replaceChildren(top, main, foot);
  return main;
}

async function togglePanel() {
  document.querySelector('.panel')?.remove();
  if (panelOpen) { panelOpen = false; return; }
  panelOpen = true;
  const box = h('div', { class: 'panel' }, h('div', { class: 'pad muted' }, 'Carregando…'));
  document.body.append(box);
  try {
    const d = await api('/notifications');
    const lastRead = d.lastRead;
    const list = d.notifications.length ? d.notifications.map((n) => h('a', { class: 'mini', href: n.url, 'data-link': '1', onclick: () => { box.remove(); panelOpen = false; } },
      h('div', {}, h('div', { class: 't' }, (n.createdAt > lastRead ? '● ' : '') + n.title), h('small', {}, n.text), h('br'), h('small', {}, fmtDT(n.createdAt))))) : [h('div', { class: 'empty' }, h('b', {}, 'Tudo em dia'), 'As novidades reais do portal aparecem aqui.')];
    const prefs = boot.me.prefs;
    const pref = (k, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: prefs[k] !== false, onchange: async (e) => { try { const r = await api('/prefs', { method: 'POST', body: { [k]: e.target.checked } }); boot.me.prefs = r.prefs; } catch (er) { toast(er.message); } } }), label);
    box.replaceChildren(...list, h('div', { class: 'pad', style: 'border-top:1px solid var(--line)' }, h('b', {}, 'Quero receber avisos de:'), pref('posts', 'Novas publicações'), pref('events', 'Novos eventos'), pref('replies', 'Respostas aos meus comentários')));
    await api('/notifications/read', { method: 'POST' }); boot.unread = 0;
    document.querySelector('.iconbtn .dot')?.remove();
  } catch (e) { box.replaceChildren(h('div', { class: 'pad err' }, e.message)); }
}

function nameBar() {
  const wrap = h('div', { class: 'muted', style: 'font-size:14px;margin-bottom:8px' });
  const draw = () => {
    wrap.replaceChildren('Você participa como ', h('b', { style: 'color:#fff' }, boot.me.name), boot.me.isAdmin ? h('span', { class: 'adm-badge', style: 'margin-left:6px' }, 'OFICIAL') : null, ' ',
      boot.me.canRename && !boot.me.isAdmin ? h('button', { class: 'link', onclick: edit }, 'alterar nome') : null);
  };
  const edit = () => {
    const inp = h('input', { type: 'text', maxlength: '20', value: boot.me.name, style: 'max-width:200px;padding:6px 10px' });
    const ok = h('button', { class: 'btn sm', onclick: async () => { try { const r = await api('/me', { method: 'POST', body: { name: inp.value } }); boot.me.name = r.name; toast('Nome atualizado'); draw(); } catch (e) { toast(e.message); } } }, 'Salvar');
    wrap.replaceChildren(inp, ' ', ok, ' ', h('button', { class: 'link', onclick: draw }, 'cancelar'));
    inp.focus();
  };
  draw(); return wrap;
}

// ───── Componentes ─────
function postCard(p, feat) {
  return h('article', { class: 'card post' + (feat ? ' feat' : '') },
    p.cover ? h('a', { class: 'cover', href: '/news/p/' + p.slug, 'data-link': '1', 'aria-label': p.title }, h('img', { src: p.cover, alt: '', loading: 'lazy' })) : null,
    h('div', { class: 'body' },
      h('div', { class: 'inline' }, h('span', { class: 'badge' }, `${p.categoryEmoji} ${p.categoryName}`), p.featured ? h('span', { class: 'badge star' }, '⭐ Destaque') : null),
      h('h3', {}, h('a', { href: '/news/p/' + p.slug, 'data-link': '1', style: 'color:#fff' }, p.title)),
      p.subtitle ? h('p', { class: 'sub' }, p.subtitle) : null,
      p.excerpt ? h('p', { class: 'ex' }, p.excerpt + (p.excerpt.length >= 220 ? '…' : '')) : null,
      h('div', { class: 'meta' }, h('span', {}, '🛡️ ' + p.author), h('span', {}, `${fmtD(p.publishedAt)} · ${fmtT(p.publishedAt)}`), h('span', {}, '👁 ' + p.views), h('span', {}, '❤️ ' + sum(p.reactions)), h('span', {}, '💬 ' + p.comments)),
      h('p', { style: 'margin:14px 0 0' }, h('a', { class: 'btn sm', href: '/news/p/' + p.slug, 'data-link': '1' }, 'Abrir publicação'))));
}
const miniPost = (p) => h('a', { class: 'mini', href: '/news/p/' + p.slug, 'data-link': '1' }, h('div', {}, h('div', { class: 't' }, p.title), h('small', {}, `${p.categoryEmoji} ${p.categoryName} · ${fmtD(p.publishedAt)}`)));
const emptyBox = (t, s) => h('div', { class: 'card empty' }, h('b', {}, t), s);
function evStatus(e, now) { const end = e.endsAt || e.startsAt + 7200000; return now < e.startsAt ? 'em_breve' : now < end ? 'agora' : 'encerrado'; }
const STATUS = { em_breve: ['Em breve', 'badge'], agora: ['Acontecendo agora', 'badge live'], encerrado: ['Encerrado', 'badge end'] };
const miniEvent = (e) => h('a', { class: 'mini', href: '/news/eventos', 'data-link': '1' }, h('div', {}, h('div', { class: 't' }, e.title), h('small', {}, `${fmtDT(e.startsAt, e.tz)} (${tzName(e.tz)})`), h('br'), h('span', { class: STATUS[e.status][1] }, STATUS[e.status][0])));

// ───── Páginas ─────
async function viewHome(main) {
  setTitle('');
  const d = await api('/feed');
  main.append(h('section', { class: 'hero' }, h('span', { class: 'eyebrow' }, 'Central oficial'), h('h1', { class: 'title' }, 'As novidades do universo TENCHIKHO'),
    h('p', { class: 'muted', style: 'max-width:620px;margin:0' }, 'Notícias, atualizações, eventos e anúncios. Reaja, comente e converse com a comunidade.'),
    h('div', { class: 'chips' }, boot.categories.map((c) => h('a', { class: 'chip', href: '/news/noticias?cat=' + c.id, 'data-link': '1' }, `${c.emoji} ${c.name}`)))));
  if (d.featured.length) main.append(h('section', { class: 'sec' }, h('h2', {}, 'Em destaque'), h('div', { class: 'grid g2' }, d.featured.map((p) => postCard(p, true)))));
  const side = [];
  side.push(h('section', { class: 'sec' }, h('h2', {}, 'Próximos eventos'), h('div', { class: 'card' }, d.upcoming.length ? d.upcoming.map(miniEvent) : h('div', { class: 'empty' }, 'Nenhum evento marcado por enquanto.'))));
  if (d.updates.length) side.push(h('section', { class: 'sec' }, h('h2', {}, 'Últimas atualizações'), h('div', { class: 'card' }, d.updates.map(miniPost))));
  if (d.important.length) side.push(h('section', { class: 'sec' }, h('h2', {}, 'Notícias importantes'), h('div', { class: 'card' }, d.important.map(miniPost))));
  main.append(h('div', { class: 'two' },
    h('section', { class: 'sec' }, h('h2', {}, 'Publicações recentes'), d.recent.length ? h('div', { class: 'grid' }, d.recent.map((p) => postCard(p))) : emptyBox('Ainda não há publicações', 'Assim que o TENCHIKHO publicar a primeira novidade, ela aparece aqui.'), d.recent.length ? h('p', { style: 'margin-top:16px' }, h('a', { class: 'btn ghost', href: '/news/noticias', 'data-link': '1' }, 'Ver todas as notícias')) : null),
    h('div', {}, side)));
}

async function viewList(main, { fixed, title }) {
  const q = new URLSearchParams(location.search); let cat = fixed || q.get('cat') || ''; let page = 1;
  setTitle(title);
  main.append(h('p', { class: 'eyebrow', style: 'margin-top:8px' }, title), h('h1', { class: 'title' }, fixed ? (boot.categories.find((c) => c.id === fixed) || { name: title }).name : 'Todas as notícias'));
  const chips = h('div', { class: 'chips' }); const list = h('div', { class: 'grid g2', style: 'margin-top:20px' }); const more = h('p', { style: 'margin-top:18px;text-align:center' });
  main.append(fixed ? null : chips, list, more);
  const drawChips = () => chips.replaceChildren(h('button', { class: 'chip' + (!cat ? ' on' : ''), onclick: () => { cat = ''; reload(); } }, 'Todas'), ...boot.categories.map((c) => h('button', { class: 'chip' + (cat === c.id ? ' on' : ''), onclick: () => { cat = c.id; reload(); } }, `${c.emoji} ${c.name}`)));
  async function load() {
    const d = await api(`/posts?cat=${encodeURIComponent(cat)}&page=${page}`);
    if (page === 1 && !d.posts.length) list.replaceChildren(h('div', { style: 'grid-column:1/-1' }, emptyBox('Nada por aqui ainda', cat ? 'Ainda não há publicações nesta categoria.' : 'Ainda não há publicações.')));
    else list.append(...d.posts.map((p) => postCard(p)));
    more.replaceChildren(page * d.per < d.total ? h('button', { class: 'btn ghost', onclick: async () => { page++; await load(); } }, 'Carregar mais') : '');
  }
  async function reload() { page = 1; list.replaceChildren(); drawChips(); try { await load(); } catch (e) { list.replaceChildren(h('p', { class: 'err' }, e.message)); } }
  await reload();
}

async function viewPost(main, slug) {
  const { post } = await api('/posts/' + slug);
  setTitle(post.title);
  const url = location.origin + '/news/p/' + post.slug;
  const emojiBar = h('div', { class: 'react', role: 'group', 'aria-label': 'Reações' });
  let mine = post.myReaction, counts = post.reactions;
  const drawReact = () => emojiBar.replaceChildren(...boot.emojis.map((e) => h('button', { class: mine === e ? 'on' : null, 'aria-pressed': mine === e ? 'true' : 'false', 'aria-label': 'Reagir com ' + e, onclick: async () => {
    try { const r = await api(`/posts/${post.id}/react`, { method: 'POST', body: { emoji: mine === e ? null : e } }); mine = r.myReaction; counts = r.reactions; drawReact(); } catch (er) { toast(er.message); }
  } }, e, counts[e] ? h('small', {}, counts[e]) : null)));
  drawReact();
  const share = h('div', { class: 'inline' },
    h('button', { class: 'btn ghost sm', onclick: async () => { if (navigator.share) { try { await navigator.share({ title: post.title, url }); } catch { /* cancelado */ } } else { try { await navigator.clipboard.writeText(url); toast('Link copiado!'); } catch { prompt('Copie o link:', url); } } } }, '🔗 Compartilhar'),
    h('a', { class: 'btn ghost sm', href: 'https://wa.me/?text=' + encodeURIComponent(post.title + ' ' + url), target: '_blank', rel: 'noopener noreferrer' }, 'WhatsApp'),
    h('a', { class: 'btn ghost sm', href: 'https://twitter.com/intent/tweet?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(post.title), target: '_blank', rel: 'noopener noreferrer' }, 'X'));
  main.append(h('article', { class: 'article' },
    h('p', { style: 'margin:6px 0 14px' }, h('a', { href: '/news/noticias', 'data-link': '1' }, '← Todas as notícias')),
    h('div', { class: 'inline' }, h('span', { class: 'badge' }, `${post.categoryEmoji} ${post.categoryName}`), post.featured ? h('span', { class: 'badge star' }, '⭐ Destaque') : null),
    h('h1', { class: 'title', style: 'margin-top:10px' }, post.title), post.subtitle ? h('p', { class: 'sub', style: 'font-size:18px;color:var(--p3)' }, post.subtitle) : null,
    h('div', { class: 'meta' }, h('span', {}, '🛡️ ' + post.author), h('span', {}, `${fmtD(post.publishedAt)} às ${fmtT(post.publishedAt)}`), h('span', {}, '👁 ' + post.views + ' visualizações')),
    post.cover ? h('div', { class: 'cover' }, h('img', { src: post.cover, alt: '' })) : null,
    md(post.content), emojiBar, share, await commentsSection(post)));
}

async function commentsSection(post) {
  const box = h('section', { class: 'sec' }, h('h2', {}, 'Comentários'));
  const listEl = h('div'); const form = h('div', { class: 'card pad' });
  box.append(form, listEl);
  let all = [];
  function compose(parentId, onDone, initial, edit) {
    const ta = h('textarea', { maxlength: '1500', placeholder: parentId ? 'Escreva sua resposta…' : 'Escreva um comentário…', value: initial || '' });
    const err = h('div', { class: 'err' });
    const btn = h('button', { class: 'btn sm', onclick: async () => {
      btn.disabled = true; err.textContent = '';
      try {
        if (edit) await api('/comments/' + edit, { method: 'PATCH', body: { text: ta.value } });
        else await api(`/posts/${post.id}/comments`, { method: 'POST', body: { text: ta.value, parentId } });
        ta.value = ''; await onDone();
      } catch (e) { err.textContent = e.message; } btn.disabled = false;
    } }, edit ? 'Salvar' : parentId ? 'Responder' : 'Comentar');
    return h('div', {}, ta, err, h('div', { class: 'inline', style: 'margin-top:8px' }, btn));
  }
  function node(c, kids) {
    const el = h('div', { class: 'cm' + (c.deleted ? ' removed' : '') });
    if (c.deleted) el.append(h('div', { class: 'txt' }, '[comentário removido]'));
    else {
      const txt = h('div', { class: 'txt' }, c.text);
      const acts = h('div', { class: 'acts' }); const slot = h('div');
      acts.append(h('button', { class: 'link', onclick: () => { slot.replaceChildren(compose(c.id, load)); slot.querySelector('textarea').focus(); } }, '↳ Responder'));
      if (c.mine) {
        acts.append(h('button', { class: 'link', onclick: () => slot.replaceChildren(compose(null, load, c.text, c.id)) }, 'Editar'),
          h('button', { class: 'link bad', onclick: async () => { if (!confirm('Excluir seu comentário?')) return; try { await api('/comments/' + c.id, { method: 'DELETE' }); await load(); } catch (e) { toast(e.message); } } }, 'Excluir'));
      } else acts.append(h('button', { class: 'link', onclick: () => report('comment', c.id) }, 'Denunciar'));
      el.append(h('div', { class: 'who' }, c.name, c.isAdmin ? h('span', { class: 'adm-badge' }, 'TENCHIKHO') : null, h('span', { class: 'muted', style: 'font-weight:400;font-size:12px' }, fmtDT(c.createdAt) + (c.editedAt ? ' · editado' : ''))), txt, acts, slot);
    }
    if (kids.length) el.append(h('div', { class: 'kids' }, kids));
    return el;
  }
  function draw() {
    const by = new Map(); all.forEach((c) => { const k = c.parentId || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(c); });
    const build = (pid) => (by.get(pid) || []).map((c) => node(c, build(c.id)));
    const roots = build('');
    listEl.replaceChildren(...(roots.length ? roots : [h('div', { class: 'empty' }, h('b', {}, 'Seja o primeiro a comentar'), 'Dê sua opinião sobre esta publicação.')]));
  }
  async function load() { all = (await api(`/posts/${post.id}/comments`)).comments; draw(); }
  form.append(nameBar(), compose(null, load));
  try { await load(); } catch (e) { listEl.append(h('p', { class: 'err' }, e.message)); }
  return box;
}
async function report(kind, targetId) {
  const reason = prompt('Por que você está denunciando? (opcional)'); if (reason === null) return;
  try { await api('/report', { method: 'POST', body: { kind, targetId, reason } }); toast('Denúncia enviada. Obrigado!'); } catch (e) { toast(e.message); }
}

async function viewEvents(main) {
  setTitle('Eventos');
  const d = await api('/events'); const skew = d.now - Date.now();
  main.append(h('p', { class: 'eyebrow', style: 'margin-top:8px' }, 'Agenda'), h('h1', { class: 'title' }, 'Eventos do Tenchikho'));
  const evs = d.events; const now = Date.now() + skew;
  const order = { agora: 0, em_breve: 1, encerrado: 2 };
  const sorted = evs.slice().sort((a, b) => { const sa = evStatus(a, now), sb = evStatus(b, now); return order[sa] - order[sb] || (sa === 'encerrado' ? b.startsAt - a.startsAt : a.startsAt - b.startsAt); });
  const cards = sorted.map((e) => {
    const cd = h('div', { class: 'count', 'data-s': e.startsAt, 'data-e': e.endsAt || e.startsAt + 7200000 });
    const st = h('span');
    return h('article', { class: 'card ev', id: 'ev-' + e.id },
      e.image ? h('div', { class: 'cover' }, h('img', { src: e.image, alt: '', loading: 'lazy' })) : null,
      h('div', { class: 'pad' }, st, h('h3', { style: 'margin:8px 0 4px;font-size:22px' }, e.title),
        h('div', { class: 'meta' }, h('span', {}, '📅 ' + fmtDT(e.startsAt, e.tz) + ` (${tzName(e.tz)})`), h('span', {}, '🕒 No seu horário: ' + fmtDT(e.startsAt))),
        e.description ? h('p', { class: 'muted', style: 'white-space:pre-wrap;overflow-wrap:anywhere' }, e.description) : null, cd,
        e.link ? h('a', { class: 'btn sm', href: e.link, target: '_blank', rel: 'noopener noreferrer nofollow' }, 'Participar do evento') : null));
  });
  const calBox = h('div', { class: 'card pad' });
  let cur = new Date(); cur = new Date(cur.getFullYear(), cur.getMonth(), 1);
  const drawCal = () => {
    const y = cur.getFullYear(), m = cur.getMonth(); const first = new Date(y, m, 1).getDay(); const days = new Date(y, m + 1, 0).getDate(); const today = new Date();
    const byDay = {}; evs.forEach((e) => { const dt = new Date(e.startsAt); if (dt.getFullYear() === y && dt.getMonth() === m) (byDay[dt.getDate()] = byDay[dt.getDate()] || []).push(e); });
    const rows = []; let cells = []; for (let i = 0; i < first; i++) cells.push(h('td', { class: 'dim' }));
    for (let day = 1; day <= days; day++) {
      const evd = byDay[day]; const isToday = today.getFullYear() === y && today.getMonth() === m && today.getDate() === day;
      cells.push(h('td', { class: (evd ? 'has ' : '') + (isToday ? 'today' : ''), title: evd ? evd.map((e) => e.title).join(', ') : null, onclick: evd ? () => document.getElementById('ev-' + evd[0].id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }) : null }, day));
      if (cells.length === 7) { rows.push(h('tr', {}, cells)); cells = []; }
    }
    if (cells.length) { while (cells.length < 7) cells.push(h('td', { class: 'dim' })); rows.push(h('tr', {}, cells)); }
    calBox.replaceChildren(h('div', { class: 'inline', style: 'justify-content:space-between;margin-bottom:8px' }, h('button', { class: 'btn ghost sm', 'aria-label': 'Mês anterior', onclick: () => { cur = new Date(y, m - 1, 1); drawCal(); } }, '‹'), h('b', {}, cur.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })), h('button', { class: 'btn ghost sm', 'aria-label': 'Próximo mês', onclick: () => { cur = new Date(y, m + 1, 1); drawCal(); } }, '›')),
      h('table', { class: 'cal' }, h('thead', {}, h('tr', {}, ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((x) => h('th', {}, x)))), h('tbody', {}, rows)));
  };
  drawCal();
  main.append(h('div', { class: 'two', style: 'margin-top:20px' }, h('div', {}, evs.length ? h('div', { class: 'grid' }, cards) : emptyBox('Nenhum evento marcado', 'Quando o TENCHIKHO marcar um evento, ele aparece aqui com contagem regressiva.')), h('div', {}, h('h2', { style: 'font-size:18px;margin-bottom:10px' }, 'Calendário'), calBox)));
  const upd = () => {
    const t = Date.now() + skew;
    document.querySelectorAll('.count').forEach((el) => {
      const s = +el.dataset.s, e = +el.dataset.e; const st = t < s ? 'em_breve' : t < e ? 'agora' : 'encerrado';
      const badge = el.parentElement.firstChild; badge.className = STATUS[st][1]; badge.textContent = STATUS[st][0];
      if (st === 'em_breve') { let r = Math.floor((s - t) / 1000); const dd = Math.floor(r / 86400); r %= 86400; const hh = Math.floor(r / 3600); r %= 3600; const mm = Math.floor(r / 60); const ss = r % 60;
        el.replaceChildren(...[[dd, 'dias'], [hh, 'horas'], [mm, 'min'], [ss, 'seg']].map(([v, l]) => h('div', {}, h('b', {}, String(v).padStart(2, '0')), h('small', {}, l)))); }
      else el.replaceChildren();
    });
  };
  upd(); timers.push(setInterval(upd, 1000));
}

async function viewChat(main) {
  setTitle('Chat');
  main.append(h('p', { class: 'eyebrow', style: 'margin-top:8px' }, 'Conversa geral'), h('h1', { class: 'title' }, 'Chat do Tenchikho News'), h('p', { class: 'muted' }, 'Espaço público entre visitantes. Seja gentil: mensagens inadequadas podem ser denunciadas e removidas.'), nameBar());
  const msgs = h('div', { class: 'msgs', 'aria-live': 'polite' }); const err = h('div', { class: 'err' });
  const input = h('input', { type: 'text', maxlength: '400', placeholder: 'Escreva uma mensagem…', 'aria-label': 'Mensagem' });
  const send = h('button', { class: 'btn', onclick: submit }, 'Enviar');
  let last = 0; const seen = new Set();
  const add = (list) => {
    const near = msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 80;
    list.forEach((m) => { if (seen.has(m.id)) return; seen.add(m.id); last = Math.max(last, m.id);
      msgs.append(h('div', { class: 'msg' + (m.mine ? ' mine' : '') }, h('div', { class: 'h' }, m.name, m.isAdmin ? h('span', { class: 'adm-badge' }, 'TENCHIKHO') : null, h('time', {}, fmtT(m.createdAt)), m.mine ? null : h('button', { class: 'link', style: 'font-size:11px', onclick: () => report('chat', m.id) }, 'denunciar')), h('div', {}, m.text))); });
    if (near || list.some((m) => m.mine)) msgs.scrollTop = msgs.scrollHeight;
  };
  async function poll() { if (document.hidden) return; try { const d = await api('/chat?after=' + last); add(d.messages); } catch { /* tenta de novo */ } }
  async function submit() {
    const text = input.value.trim(); if (!text) return; send.disabled = true; err.textContent = '';
    try { const r = await api('/chat', { method: 'POST', body: { text } }); input.value = ''; add([r.message]); } catch (e) { err.textContent = e.message; }
    send.disabled = false; input.focus();
  }
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  main.append(h('div', { class: 'card chat' }, msgs, h('div', { class: 'compose' }, input, send)), err);
  try { const d = await api('/chat'); if (!d.messages.length) msgs.append(h('div', { class: 'empty' }, h('b', {}, 'O chat está silencioso'), 'Mande a primeira mensagem!')); add(d.messages); msgs.scrollTop = msgs.scrollHeight; } catch (e) { err.textContent = e.message; }
  timers.push(setInterval(poll, 3000));
}

function viewAbout(main) {
  setTitle('Sobre');
  main.append(h('div', { class: 'article' }, h('p', { class: 'eyebrow', style: 'margin-top:8px' }, 'Sobre'), h('h1', { class: 'title' }, 'TENCHIKHO NEWS'),
    md('O **Tenchikho News** é a central oficial de informações do bot TENCHIKHO: notícias, atualizações, eventos e anúncios em um só lugar.\n\n## Como funciona\n- As publicações oficiais são feitas somente pelo **TENCHIKHO**.\n- **Visitantes** podem ler, reagir, comentar, responder comentários e conversar no chat público.\n- Comentários ficam ligados a uma publicação; o chat é a conversa geral do portal.\n\n## Boas práticas\n- Respeite os outros visitantes.\n- Não faça spam nem envie links suspeitos.\n- Use o botão **Denunciar** quando algo estiver fora das regras.\n\n## Identificação\nSe você entrar com o Discord, usamos o seu nome de lá. Sem login, você participa com um nome de visitante, que pode ser alterado.'),
    h('p', {}, h('a', { class: 'btn', href: '/news', 'data-link': '1' }, 'Voltar ao feed'))));
}

// ───── Painel administrativo ─────
function pickUpload() {
  return new Promise((resolve, reject) => {
    const inp = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' });
    inp.onchange = () => { const f = inp.files[0]; if (!f) return reject(new Error('Nenhum arquivo.')); if (f.size > 4 * 1024 * 1024) return reject(new Error('A imagem passa de 4 MB.'));
      const r = new FileReader(); r.onload = async () => { try { resolve((await api('/admin/upload', { method: 'POST', body: { data: r.result } })).url); } catch (e) { reject(e); } }; r.onerror = () => reject(new Error('Falha ao ler o arquivo.')); r.readAsDataURL(f); };
    inp.click();
  });
}
const tzSelect = (v) => h('select', { value: v || TZS[0][0] }, TZS.map(([id, n]) => h('option', { value: id, selected: id === (v || TZS[0][0]) }, `${n} (${id})`)));
const fld = (label, el) => h('div', {}, h('label', { class: 'f' }, label), el);

async function viewAdmin(main) {
  setTitle('Painel'); main.append(h('p', { class: 'eyebrow', style: 'margin-top:8px' }, 'Área restrita'), h('h1', { class: 'title' }, 'Painel do TENCHIKHO'));
  let dash;
  try { dash = await api('/admin/dashboard'); }
  catch (e) {
    if (e.status === 401) {
      main.append(h('div', { class: 'card pad', style: 'margin-top:18px;max-width:520px' }, h('p', {}, 'Entre com a conta do Discord autorizada para administrar o portal.'),
        boot.adminConfigured ? h('a', { class: 'btn', href: '/auth/discord?next=/news/admin' }, 'Entrar com o Discord') : h('p', { class: 'err' }, 'O painel ainda não foi configurado no servidor.')));
      return;
    }
    const id = boot.me.discordId;
    main.append(h('div', { class: 'card pad', style: 'margin-top:18px;max-width:520px' }, h('p', { class: 'err' }, e.message), h('p', { class: 'muted' }, 'Você está conectado como ', h('b', {}, boot.me.name), ', mas essa conta não tem acesso.'),
      id ? h('div', {}, h('p', { class: 'muted', style: 'font-size:14px' }, boot.adminConfigured ? 'Se esta é a conta do TENCHIKHO, adicione o ID abaixo em NEWS_ADMIN_IDS (separe vários por vírgula) e reinicie o servidor:' : 'O servidor ainda não tem a variável NEWS_ADMIN_IDS. Crie ela com o ID abaixo e reinicie o servidor:'),
        h('div', { class: 'inline' }, h('code', { style: 'background:#150b26;padding:6px 10px;border-radius:8px;user-select:all' }, id), h('button', { class: 'btn ghost sm', onclick: async () => { try { await navigator.clipboard.writeText(id); toast('ID copiado!'); } catch { prompt('Copie o ID:', id); } } }, 'Copiar ID'))) : null,
      h('p', {}, h('button', { class: 'btn ghost sm', onclick: logout }, 'Sair'))));
    return;
  }
  const body = h('div'); const tabs = h('div', { class: 'tabs' });
  const T = [['dash', 'Painel'], ['posts', 'Publicações'], ['events', 'Eventos'], ['comments', 'Comentários'], ['chat', 'Chat'], ['reports', 'Denúncias'], ['config', 'Configurações']];
  let tab = 'dash';
  const drawTabs = () => tabs.replaceChildren(...T.map(([k, l]) => h('button', { class: 'chip' + (tab === k ? ' on' : ''), onclick: () => { tab = k; drawTabs(); show(); } }, l + (k === 'reports' && dash.stats.openReports ? ` (${dash.stats.openReports})` : ''))), h('span', { class: 'grow' }), h('button', { class: 'chip', onclick: logout }, 'Sair'));
  async function show() {
    body.replaceChildren(h('p', { class: 'muted' }, 'Carregando…'));
    try { const el = await ({ dash: tDash, posts: tPosts, events: tEvents, comments: tComments, chat: tChat, reports: tReports, config: tConfig }[tab])(); body.replaceChildren(el); }
    catch (e) { body.replaceChildren(h('p', { class: 'err' }, e.message)); }
  }
  const refreshDash = async () => { dash = await api('/admin/dashboard'); drawTabs(); };

  async function tDash() {
    dash = await api('/admin/dashboard'); const s = dash.stats; drawTabs();
    const st = [['Publicações', s.posts], ['Rascunhos', s.drafts], ['Agendadas', s.scheduled], ['Visualizações', s.views], ['Comentários', s.comments], ['Reações', s.reactions], ['Visitantes', s.visitors], ['Eventos', s.events], ['Denúncias abertas', s.openReports]];
    return h('div', {}, h('div', { class: 'stat' }, st.map(([l, v]) => h('div', {}, h('b', {}, v), h('small', {}, l)))),
      h('div', { class: 'two', style: 'margin-top:20px' },
        h('section', {}, h('h2', { style: 'font-size:18px;margin-bottom:10px' }, 'Últimas interações'), h('div', { class: 'card' }, dash.recentInteractions.length ? dash.recentInteractions.map((x) => h('div', { class: 'mini' }, h('div', {}, h('div', { class: 't' }, `${x.who} · ${x.kind}`), h('small', {}, x.text)))) : h('div', { class: 'empty' }, 'Nenhuma interação ainda.'))),
        h('section', {}, h('h2', { style: 'font-size:18px;margin-bottom:10px' }, 'Publicações recentes'), h('div', { class: 'card' }, dash.recentPosts.length ? dash.recentPosts.map((x) => h('div', { class: 'mini' }, h('div', {}, h('div', { class: 't' }, x.title), h('small', {}, x.status)))) : h('div', { class: 'empty' }, 'Nenhuma publicação ainda.')))));
  }
  async function tPosts() {
    const d = await api('/admin/posts');
    const ST = { draft: 'Rascunho', published: 'Publicada', scheduled: 'Agendada' };
    return h('div', {}, h('p', {}, h('button', { class: 'btn', onclick: () => { body.replaceChildren(postForm()); } }, '+ Nova publicação')),
      d.posts.length ? h('div', { class: 'tbl' }, d.posts.map((p) => h('div', { class: 'tr' }, h('div', { class: 't' }, h('b', {}, p.title), h('br'), h('small', { class: 'muted' }, `${ST[p.status]} · ${p.categoryName} · 👁 ${p.views} · 💬 ${p.comments}${p.featured ? ' · ⭐' : ''}${p.status === 'scheduled' ? ' · ' + fmtDT(p.publishAt) : ''}`)),
        h('div', { class: 'inline' },
          p.status === 'published' ? h('a', { class: 'btn ghost sm', href: '/news/p/' + p.slug, 'data-link': '1' }, 'Ver') : null,
          h('button', { class: 'btn ghost sm', onclick: async () => { try { await api(`/admin/posts/${p.id}/feature`, { method: 'POST' }); show(); } catch (e) { toast(e.message); } } }, p.featured ? 'Tirar destaque' : '⭐ Destacar'),
          h('button', { class: 'btn ghost sm', onclick: async () => { try { const r = await api('/admin/posts/' + p.id); body.replaceChildren(postForm(r.post)); } catch (e) { toast(e.message); } } }, 'Editar'),
          h('button', { class: 'btn bad sm', onclick: async () => { if (!confirm('Excluir esta publicação e seus comentários?')) return; try { await api('/admin/posts/' + p.id, { method: 'DELETE' }); toast('Publicação excluída'); await refreshDash(); show(); } catch (e) { toast(e.message); } } }, 'Excluir'))))) : emptyBox('Nenhuma publicação', 'Crie a primeira com o botão acima.'));
  }
  function postForm(p) {
    p = p || { title: '', subtitle: '', category: boot.categories[0].id, cover: '', content: '', status: 'published', publishLocal: '', tz: TZS[0][0], featured: false, notifyDiscord: true };
    const title = h('input', { type: 'text', maxlength: '140', value: p.title }); const sub = h('input', { type: 'text', maxlength: '220', value: p.subtitle });
    const cat = h('select', {}, boot.categories.map((c) => h('option', { value: c.id, selected: c.id === p.category }, `${c.emoji} ${c.name}`)));
    const cover = h('input', { type: 'url', placeholder: 'https://… ou envie uma imagem', value: p.cover || '' });
    const content = h('textarea', { style: 'min-height:260px', maxlength: '60000', value: p.content });
    const status = h('select', {}, [['published', 'Publicar agora'], ['draft', 'Salvar como rascunho'], ['scheduled', 'Agendar publicação']].map(([v, l]) => h('option', { value: v, selected: v === (p.status === 'published' && p.id ? 'published' : p.status) }, l)));
    const when = h('input', { type: 'datetime-local', value: p.publishLocal || '' }); const tz = tzSelect(p.tz);
    const sched = h('div', { class: 'row2' }, fld('Data e hora', when), fld('Fuso horário', tz));
    const feat = h('input', { type: 'checkbox', checked: p.featured }); const dc = h('input', { type: 'checkbox', checked: p.notifyDiscord !== false });
    const err = h('div', { class: 'err' }); const preview = h('div', { class: 'card pad', style: 'display:none;margin-top:10px' });
    const upd = () => { sched.style.display = status.value === 'scheduled' ? '' : 'none'; }; status.onchange = upd; upd();
    const ins = (t) => { const s = content.selectionStart; content.setRangeText(t, s, content.selectionEnd, 'end'); content.focus(); };
    const tool = (l, fn) => h('button', { class: 'btn ghost sm', type: 'button', onclick: fn }, l);
    const save = h('button', { class: 'btn', onclick: async () => {
      save.disabled = true; err.textContent = '';
      const payload = { title: title.value, subtitle: sub.value, category: cat.value, cover: cover.value.trim(), content: content.value, status: status.value, publishLocal: when.value, tz: tz.value, featured: feat.checked, notifyDiscord: dc.checked };
      try { await api(p.id ? '/admin/posts/' + p.id : '/admin/posts', { method: p.id ? 'PUT' : 'POST', body: payload }); toast('Publicação salva'); await refreshDash(); tab = 'posts'; drawTabs(); show(); }
      catch (e) { err.textContent = e.message; } save.disabled = false;
    } }, p.id ? 'Salvar alterações' : 'Salvar');
    return h('div', { class: 'card pad' }, h('h2', { style: 'font-size:20px' }, p.id ? 'Editar publicação' : 'Nova publicação'),
      fld('Título', title), fld('Subtítulo', sub), h('div', { class: 'row2' }, fld('Categoria', cat), fld('Situação', status)), sched,
      fld('Imagem de capa', h('div', { class: 'inline' }, h('div', { style: 'flex:1;min-width:200px' }, cover), tool('Enviar imagem', async () => { try { cover.value = await pickUpload(); toast('Imagem enviada'); } catch (e) { err.textContent = e.message; } }))),
      h('label', { class: 'f' }, 'Conteúdo'), h('div', { class: 'inline', style: 'margin-bottom:8px' },
        tool('Título', () => ins('\n# Título\n')), tool('Subtítulo', () => ins('\n## Subtítulo\n')), tool('Negrito', () => ins('**texto**')), tool('Lista', () => ins('\n- item 1\n- item 2\n')), tool('Link', () => ins('[texto](https://)')),
        tool('Imagem', async () => { try { ins(`\n![descrição](${await pickUpload()})\n`); } catch (e) { err.textContent = e.message; } }), tool('Vídeo', () => ins('\n@[video](https://www.youtube.com/watch?v=)\n')),
        tool('Pré-visualizar', () => { preview.style.display = preview.style.display === 'none' ? '' : 'none'; preview.replaceChildren(md(content.value)); })),
      content, preview, h('p', { class: 'muted', style: 'font-size:13px' }, 'Formatação: # título, ## subtítulo, **negrito**, *itálico*, - listas, > citação, [texto](link), ![alt](imagem), @[video](link do YouTube ou .mp4).'),
      h('label', { class: 'check' }, feat, 'Publicação em destaque'), h('label', { class: 'check' }, dc, 'Avisar no Discord ao publicar'),
      err, h('div', { class: 'inline', style: 'margin-top:12px' }, save, h('button', { class: 'btn ghost', onclick: show }, 'Cancelar')));
  }
  async function tEvents() {
    const d = await api('/admin/events'); const now = Date.now();
    return h('div', {}, h('p', {}, h('button', { class: 'btn', onclick: () => body.replaceChildren(eventForm()) }, '+ Novo evento')),
      d.events.length ? h('div', { class: 'tbl' }, d.events.map((e) => h('div', { class: 'tr' }, h('div', { class: 't' }, h('b', {}, e.title), h('br'), h('small', { class: 'muted' }, `${STATUS[evStatus(e, now)][0]} · ${fmtDT(e.startsAt, e.tz)} (${tzName(e.tz)})`)),
        h('div', { class: 'inline' }, h('button', { class: 'btn ghost sm', onclick: () => body.replaceChildren(eventForm(e)) }, 'Editar'),
          h('button', { class: 'btn bad sm', onclick: async () => { if (!confirm('Excluir este evento?')) return; try { await api('/admin/events/' + e.id, { method: 'DELETE' }); await refreshDash(); show(); } catch (er) { toast(er.message); } } }, 'Excluir'))))) : emptyBox('Nenhum evento', 'Crie o primeiro evento no botão acima.'));
  }
  function eventForm(e) {
    e = e || { title: '', description: '', image: '', link: '', startLocal: '', endLocal: '', tz: TZS[0][0] };
    const title = h('input', { type: 'text', maxlength: '120', value: e.title }); const desc = h('textarea', { maxlength: '2000', value: e.description });
    const img = h('input', { type: 'url', placeholder: 'https://… ou envie uma imagem', value: e.image || '' }); const link = h('input', { type: 'url', placeholder: 'https://…', value: e.link || '' });
    const s = h('input', { type: 'datetime-local', value: e.startLocal || '' }); const en = h('input', { type: 'datetime-local', value: e.endLocal || '' }); const tz = tzSelect(e.tz);
    const dc = h('input', { type: 'checkbox', checked: true }); const err = h('div', { class: 'err' });
    const save = h('button', { class: 'btn', onclick: async () => {
      save.disabled = true; err.textContent = '';
      try { await api(e.id ? '/admin/events/' + e.id : '/admin/events', { method: e.id ? 'PUT' : 'POST', body: { title: title.value, description: desc.value, image: img.value.trim(), link: link.value.trim(), startLocal: s.value, endLocal: en.value, tz: tz.value, notifyDiscord: dc.checked } }); toast('Evento salvo'); await refreshDash(); show(); }
      catch (er) { err.textContent = er.message; } save.disabled = false;
    } }, e.id ? 'Salvar alterações' : 'Criar evento');
    return h('div', { class: 'card pad' }, h('h2', { style: 'font-size:20px' }, e.id ? 'Editar evento' : 'Novo evento'), fld('Nome', title), fld('Descrição', desc),
      h('div', { class: 'row2' }, fld('Início', s), fld('Término (opcional)', en)), fld('Fuso horário do evento', tz),
      fld('Imagem', h('div', { class: 'inline' }, h('div', { style: 'flex:1;min-width:200px' }, img), h('button', { class: 'btn ghost sm', onclick: async () => { try { img.value = await pickUpload(); toast('Imagem enviada'); } catch (er) { err.textContent = er.message; } } }, 'Enviar imagem'))),
      fld('Link de participação', link), e.id ? null : h('label', { class: 'check' }, dc, 'Avisar no Discord'), err,
      h('div', { class: 'inline', style: 'margin-top:12px' }, save, h('button', { class: 'btn ghost', onclick: show }, 'Cancelar')));
  }
  async function tComments() {
    const d = await api('/admin/comments');
    return d.comments.length ? h('div', { class: 'tbl' }, d.comments.map((c) => h('div', { class: 'tr' }, h('div', { class: 't' }, h('b', {}, c.name), c.reply ? ' (resposta)' : '', c.reports ? h('span', { class: 'badge', style: 'margin-left:8px;color:var(--bad)' }, `🚩 ${c.reports}`) : null, h('br'), c.text, h('br'), h('small', { class: 'muted' }, `${c.post} · ${fmtDT(c.createdAt)}`)),
      h('div', { class: 'inline' }, c.slug ? h('a', { class: 'btn ghost sm', href: '/news/p/' + c.slug, 'data-link': '1' }, 'Abrir') : null,
        h('button', { class: 'btn bad sm', onclick: async () => { if (!confirm('Excluir este comentário?')) return; try { await api('/admin/comments/' + c.id, { method: 'DELETE' }); show(); } catch (e) { toast(e.message); } } }, 'Excluir'))))) : emptyBox('Sem comentários', 'Ainda ninguém comentou.');
  }
  async function tChat() {
    const d = await api('/admin/chat'); const post = async (path, b) => { try { await api(path, { method: 'POST', body: b }); show(); } catch (e) { toast(e.message); } };
    return d.messages.length ? h('div', { class: 'tbl' }, d.messages.map((m) => h('div', { class: 'tr' }, h('div', { class: 't' }, h('b', {}, m.name), m.muted ? ' 🔇' : '', m.banned ? ' ⛔' : '', m.reports ? h('span', { class: 'badge', style: 'margin-left:8px;color:var(--bad)' }, `🚩 ${m.reports}`) : null, h('br'), m.text, h('br'), h('small', { class: 'muted' }, fmtDT(m.createdAt))),
      h('div', { class: 'inline' }, h('button', { class: 'btn bad sm', onclick: async () => { try { await api('/admin/chat/' + m.id, { method: 'DELETE' }); show(); } catch (e) { toast(e.message); } } }, 'Excluir'),
        h('button', { class: 'btn ghost sm', onclick: () => post('/admin/visitors/mute', { vid: m.vid, minutes: m.muted ? 0 : 60 }) }, m.muted ? 'Reativar' : 'Silenciar 1h'),
        h('button', { class: 'btn ghost sm', onclick: () => post('/admin/visitors/ban', { vid: m.vid, ban: !m.banned }) }, m.banned ? 'Desbanir' : 'Banir'))))) : emptyBox('Chat vazio', 'Ainda não há mensagens.');
  }
  async function tReports() {
    const d = await api('/admin/reports');
    return d.reports.length ? h('div', { class: 'tbl' }, d.reports.map((r) => h('div', { class: 'tr' }, h('div', { class: 't' }, h('b', {}, r.kind === 'chat' ? 'Chat' : 'Comentário'), ` de ${r.snapshot.name} · denunciado por ${r.reporter}`, h('br'), `“${r.snapshot.text || '(removido)'}”`, r.reason ? h('div', { class: 'muted' }, 'Motivo: ' + r.reason) : null, h('small', { class: 'muted' }, `${fmtDT(r.createdAt)} · ${r.status === 'open' ? 'em aberto' : 'resolvida'}`)),
      r.status === 'open' ? h('div', { class: 'inline' }, h('button', { class: 'btn bad sm', onclick: async () => { try { await api(`/admin/${r.kind === 'chat' ? 'chat' : 'comments'}/${r.targetId}`, { method: 'DELETE' }); await refreshDash(); show(); } catch (e) { toast(e.message); } } }, 'Excluir conteúdo'),
        h('button', { class: 'btn ghost sm', onclick: async () => { try { await api(`/admin/reports/${r.id}/resolve`, { method: 'POST' }); await refreshDash(); show(); } catch (e) { toast(e.message); } } }, 'Marcar como resolvida')) : null))) : emptyBox('Nenhuma denúncia', 'Tudo tranquilo por aqui.');
  }
  async function tConfig() {
    const s = dash.settings; const name = h('input', { type: 'text', maxlength: '30', placeholder: 'Nome da categoria' }); const emo = h('input', { type: 'text', maxlength: '4', placeholder: '📰', style: 'max-width:80px' });
    const dc = h('input', { type: 'checkbox', checked: s.discordNotify, disabled: !s.discordReady, onchange: async () => { try { await api('/admin/settings', { method: 'POST', body: { discordNotify: dc.checked } }); toast('Configuração salva'); } catch (e) { toast(e.message); } } });
    return h('div', { class: 'grid' }, h('div', { class: 'card pad' }, h('h2', { style: 'font-size:18px' }, 'Avisos no Discord'), h('label', { class: 'check' }, dc, 'Avisar no Discord quando publicar notícias e eventos'),
      h('p', { class: s.discordReady ? 'muted' : 'err', style: 'font-size:14px' }, s.discordReady ? 'Integração pronta (bot e canal configurados no servidor).' : 'Para ativar, configure DISCORD_BOT_TOKEN e NEWS_DISCORD_CHANNEL_ID nas variáveis do servidor.')),
      h('div', { class: 'card pad' }, h('h2', { style: 'font-size:18px' }, 'Categorias'), h('div', { class: 'chips' }, boot.categories.map((c) => h('span', { class: 'chip' }, `${c.emoji} ${c.name}`))),
        h('div', { class: 'inline', style: 'margin-top:14px' }, emo, h('div', { style: 'flex:1;min-width:160px' }, name), h('button', { class: 'btn sm', onclick: async () => { try { const r = await api('/admin/categories', { method: 'POST', body: { name: name.value, emoji: emo.value } }); boot.categories = r.categories; toast('Categoria criada'); show(); } catch (e) { toast(e.message); } } }, 'Criar categoria'))));
  }
  drawTabs(); main.append(tabs, body); show();
}
async function logout() { try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch { /* ignora */ } location.href = '/news'; }

// ───── Render principal ─────
async function render() {
  timers.forEach(clearInterval); timers = []; panelOpen = false; document.querySelector('.panel')?.remove();
  const path = location.pathname.replace(/\/+$/, '') || '/news';
  const main = layout(NAV.some(([h2]) => h2 === path) ? path : path === '/news/admin' ? null : '/news');
  const post = /^\/news\/p\/([a-z0-9-]+)$/.exec(path);
  try {
    if (path === '/news') await viewHome(main);
    else if (path === '/news/noticias') await viewList(main, { title: 'Notícias' });
    else if (path === '/news/atualizacoes') await viewList(main, { title: 'Atualizações', fixed: 'atualizacoes' });
    else if (path === '/news/anuncios') await viewList(main, { title: 'Anúncios', fixed: 'anuncios' });
    else if (path === '/news/eventos') await viewEvents(main);
    else if (path === '/news/chat') await viewChat(main);
    else if (path === '/news/sobre') viewAbout(main);
    else if (path === '/news/admin') await viewAdmin(main);
    else if (post) await viewPost(main, post[1]);
    else main.append(emptyBox('Página não encontrada', h('a', { href: '/news', 'data-link': '1' }, 'Voltar ao início')));
  } catch (e) {
    main.append(h('div', { class: 'card empty' }, h('b', {}, e.status === 404 ? 'Não encontrado' : 'Não foi possível carregar'), e.message, h('p', {}, h('button', { class: 'btn ghost sm', onclick: render }, 'Tentar de novo'))));
  }
}
(async () => {
  try { boot = await api('/bootstrap'); }
  catch (e) { $app.replaceChildren(h('p', { class: 'boot' }, 'Não foi possível abrir o Tenchikho News agora. ', h('a', { href: '/news' }, 'Tentar de novo'))); return; }
  render();
})();
})();

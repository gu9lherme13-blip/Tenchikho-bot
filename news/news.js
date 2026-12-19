'use strict';
/*
 * TENCHIKHO NEWS — backend do portal (módulo do servidor principal)
 * - Sem dependências externas. Dados persistidos em DATA_DIR/news.json (gravação atômica).
 * - Permissões: TENCHIKHO (admin = IDs do Discord em NEWS_ADMIN_IDS, via login Discord já existente) e VISITANTES.
 * - Visitantes: identificados por cookie assinado (ou pela conta Discord, se estiver logada).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EMOJIS = ['❤️', '👍', '🔥', '😍', '🎉', '😢'];
const DEFAULT_CATEGORIES = [
  ['novidades', 'Novidades', '✨'], ['atualizacoes', 'Atualizações', '🛠️'], ['eventos', 'Eventos', '📅'],
  ['anuncios', 'Anúncios', '📢'], ['recompensas', 'Recompensas', '🎁'], ['manutencoes', 'Manutenções', '🔧'], ['destaques', 'Destaques', '⭐']
];
const DEFAULT_TZ = 'America/Sao_Paulo';
const MAX_UPLOAD = 4 * 1024 * 1024;
const BAD_CONTENT = /<\s*\/?\s*(script|iframe|object|embed|style)\b|javascript\s*:|data\s*:\s*text\/html|\bon[a-z]{3,20}\s*=/i;
const SAFE_URL = /^(https:\/\/[^\s"'<>]{3,500}|\/news\/uploads\/[a-f0-9]{24}\.(png|jpg|gif|webp))$/i;

function createNews(deps) {
  const { parseCookies, addCookie, sendJson, DATA_DIR, SESSION_SECRET, BOT_TOKEN, SITE_URL, ADMIN_IDS, DISCORD_API, CHANNEL_ID } = deps;
  const FILE = path.join(DATA_DIR, 'news.json');
  const UPLOADS = path.join(DATA_DIR, 'news-uploads');
  const PUB = path.join(__dirname, 'public');

  // ───────────── Armazenamento ─────────────
  let db;
  function emptyDb() {
    return {
      meta: { secret: crypto.randomBytes(32).toString('hex'), seq: 0 },
      categories: DEFAULT_CATEGORIES.map(([id, name, emoji]) => ({ id, name, emoji })),
      posts: [], events: [], comments: [], chat: [], reports: [], notifications: [], visitors: {}, mutes: {}, bans: {},
      settings: { discordNotify: true }
    };
  }
  function load() {
    try { db = Object.assign(emptyDb(), JSON.parse(fs.readFileSync(FILE, 'utf8'))); }
    catch { db = emptyDb(); }
    db.meta = Object.assign({ secret: crypto.randomBytes(32).toString('hex'), seq: 0 }, db.meta);
  }
  let saveTimer = null;
  function flush() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = `${FILE}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, FILE);
    } catch (e) { console.error('[news] falha ao gravar dados:', e.message); }
  }
  function save(now) { if (now) return flush(); if (!saveTimer) saveTimer = setTimeout(flush, 400); }
  load();

  const secret = SESSION_SECRET || db.meta.secret;
  const sign = (v) => crypto.createHmac('sha256', secret).update('tk_vid|' + v).digest('base64url').slice(0, 22);
  const rid = () => crypto.randomBytes(9).toString('hex');
  const nextSeq = () => ++db.meta.seq;

  // ───────────── Utilidades ─────────────
  const clean = (s, max) => String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\r\n?/g, '\n').trim().slice(0, max);
  const oneLine = (s, max) => clean(s, max).replace(/\s*\n+\s*/g, ' ');
  const slugify = (t) => oneLine(t, 80).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'post';
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plain = (md, n) => String(md || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/@\[video\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*\s]+/gm, '').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
  const linkCount = (s) => (String(s).match(/https?:\/\/|www\./gi) || []).length;
  const validUrl = (u) => (u == null || u === '' ? '' : (SAFE_URL.test(String(u).trim()) ? String(u).trim() : null));
  const validTz = (tz) => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };

  function tzOffsetMs(date, tz) {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const q = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
    return Date.UTC(+q.year, +q.month - 1, +q.day, +q.hour, +q.minute, +q.second) - date.getTime();
  }
  function zonedToUtc(local, tz) { // "YYYY-MM-DDTHH:mm" no fuso tz → ms UTC
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(local || ''));
    if (!m) return null;
    const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    let res = guess - tzOffsetMs(new Date(guess), tz);
    res = guess - tzOffsetMs(new Date(res), tz);
    return Number.isFinite(res) ? res : null;
  }

  // ───────────── Limites de frequência (anti-spam) ─────────────
  const buckets = new Map();
  function limited(key, max, windowMs) {
    const now = Date.now();
    const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) { buckets.set(key, arr); return true; }
    arr.push(now); buckets.set(key, arr);
    if (buckets.size > 20000) buckets.delete(buckets.keys().next().value);
    return false;
  }
  const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  // ───────────── Identidade ─────────────
  function identify(ctx) {
    const { req, res, session } = ctx;
    let vid = null;
    if (session && session.u && session.u.id) vid = 'd' + session.u.id;
    else {
      const raw = parseCookies(req).tk_vid || '';
      const i = raw.lastIndexOf('.');
      if (i > 0 && /^[a-f0-9]{24}$/.test(raw.slice(0, i)) && sign(raw.slice(0, i)) === raw.slice(i + 1)) vid = raw.slice(0, i);
      else {
        vid = crypto.randomBytes(12).toString('hex');
        addCookie(res, 'tk_vid', `${vid}.${sign(vid)}`, { maxAgeMs: 2 * 365 * 24 * 3600 * 1000 });
      }
    }
    const isAdmin = !!(session && session.u && ADMIN_IDS.has(String(session.u.id)));
    let v = db.visitors[vid];
    if (!v) {
      v = db.visitors[vid] = { name: '', createdAt: Date.now(), lastRead: Date.now(), prefs: { posts: true, events: true, replies: true } };
      if (Object.keys(db.visitors).length > 100000) delete db.visitors[Object.keys(db.visitors)[0]];
      save();
    }
    let name;
    if (isAdmin) name = 'TENCHIKHO';
    else if (session && session.u) name = String(session.u.global_name || session.u.username || 'Visitante').slice(0, 32);
    else name = v.name || 'Visitante ' + vid.slice(0, 4).toUpperCase();
    return { vid, v, name, isAdmin, discord: !!(session && session.u), ip: ipOf(req) };
  }

  // ───────────── Notificações ─────────────
  function notify(n) {
    db.notifications.push({ id: rid(), createdAt: Date.now(), ...n });
    if (db.notifications.length > 600) db.notifications.splice(0, db.notifications.length - 600);
  }

  // ───────────── Discord ─────────────
  async function announce(kind, item) {
    if (!BOT_TOKEN || !CHANNEL_ID || !db.settings.discordNotify) return;
    try {
      const url = kind === 'event' ? `${SITE_URL}/news/eventos` : `${SITE_URL}/news/p/${item.slug}`;
      const embed = {
        title: String(item.title).slice(0, 250), url, color: 0xA855F7,
        description: plain(kind === 'event' ? item.description : (item.subtitle || item.content), 300),
        footer: { text: kind === 'event' ? 'TENCHIKHO NEWS • Novo evento' : 'TENCHIKHO NEWS' }, timestamp: new Date().toISOString()
      };
      const img = kind === 'event' ? item.image : item.cover;
      if (img) embed.image = { url: img.startsWith('/') ? SITE_URL + img : img };
      const r = await fetch(`${DISCORD_API}/channels/${CHANNEL_ID}/messages`, {
        method: 'POST', headers: { Authorization: `Bot ${BOT_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'TenchikhoNews (site, 1.0)' },
        body: JSON.stringify({ embeds: [embed], allowed_mentions: { parse: [] } })
      });
      if (!r.ok) console.error('[news] aviso no Discord falhou:', r.status);
    } catch (e) { console.error('[news] aviso no Discord falhou:', e.message); }
  }

  // ───────────── Regras de publicações/eventos ─────────────
  const catOf = (id) => db.categories.find((c) => c.id === id);
  function postState(p, now = Date.now()) {
    if (p.status === 'scheduled' && p.publishAt <= now) return 'published';
    return p.status;
  }
  const isLive = (p) => postState(p) === 'published';
  function eventState(e, now = Date.now()) {
    const end = e.endsAt || e.startsAt + 2 * 3600 * 1000;
    if (now < e.startsAt) return 'em_breve';
    if (now < end) return 'agora';
    return 'encerrado';
  }
  function countReactions(map) {
    const out = {};
    for (const r of Object.values(map || {})) out[r.e] = (out[r.e] || 0) + 1;
    return out;
  }
  const commentCount = (pid) => db.comments.filter((c) => c.postId === pid && !c.deleted).length;
  function summary(p) {
    const c = catOf(p.category);
    return {
      id: p.id, slug: p.slug, title: p.title, subtitle: p.subtitle, category: p.category, categoryName: c ? c.name : '', categoryEmoji: c ? c.emoji : '',
      cover: p.cover, excerpt: plain(p.content, 220), publishedAt: p.publishedAt, featured: !!p.featured, views: p.views || 0,
      reactions: countReactions(p.reactions), comments: commentCount(p.id), author: 'TENCHIKHO'
    };
  }
  function eventOut(e) {
    return { id: e.id, title: e.title, description: e.description, image: e.image, link: e.link, startsAt: e.startsAt, endsAt: e.endsAt, tz: e.tz, startLocal: e.startLocal, endLocal: e.endLocal, status: eventState(e) };
  }
  const livePosts = () => db.posts.filter(isLive).sort((a, b) => b.publishedAt - a.publishedAt);

  function tick() { // agendamentos viram publicações
    const now = Date.now();
    for (const p of db.posts) {
      if (p.status === 'scheduled' && p.publishAt <= now) {
        p.status = 'published'; p.publishedAt = p.publishAt; afterPublish(p);
      }
    }
  }
  function afterPublish(p) {
    notify({ kind: 'posts', to: 'all', title: 'Nova publicação', text: p.title, url: `/news/p/${p.slug}` });
    if (p.notifyDiscord && !p.discordSent) { p.discordSent = true; announce('post', p); }
    save();
  }

  // ───────────── HTTP helpers ─────────────
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('Corpo da requisição grande demais.'), { status: 413 })); req.destroy(); return; } chunks.push(c); });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { const j = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(j && typeof j === 'object' ? j : {}); }
        catch { reject(Object.assign(new Error('JSON inválido.'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }
  const fail = (res, status, error, extra) => sendJson(res, status, { error, ...extra });
  const MIME = { '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
  function sendFile(req, res, file, cache) {
    let data;
    try { data = fs.readFileSync(file); } catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado.'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  // ───────────── Página (shell com metadados para SEO/Open Graph) ─────────────
  function shell(ctx, url) {
    const { req, res } = ctx;
    const p = url.pathname.replace(/\/+$/, '') || '/news';
    const NAV = { '/news': 1, '/news/noticias': 1, '/news/atualizacoes': 1, '/news/anuncios': 1, '/news/eventos': 1, '/news/chat': 1, '/news/sobre': 1, '/news/admin': 1 };
    let status = 200;
    let title = 'TENCHIKHO NEWS — as novidades do universo TENCHIKHO';
    let desc = 'Notícias, atualizações, eventos e anúncios do bot TENCHIKHO. Participe das conversas e fique por dentro de tudo.';
    let image = `${SITE_URL}/og-image.png`; let type = 'website'; let robots = 'index,follow';
    let canonical = SITE_URL + p;
    const sub = { '/news/noticias': 'Notícias', '/news/atualizacoes': 'Atualizações', '/news/anuncios': 'Anúncios', '/news/eventos': 'Eventos', '/news/chat': 'Chat', '/news/sobre': 'Sobre' }[p];
    if (sub) title = `${sub} — TENCHIKHO NEWS`;
    const m = /^\/news\/p\/([a-z0-9-]{1,120})$/.exec(p);
    if (m) {
      const post = db.posts.find((x) => x.slug === m[1] && isLive(x));
      if (post) {
        title = `${post.title} — TENCHIKHO NEWS`; desc = plain(post.subtitle || post.content, 200) || desc; type = 'article';
        if (post.cover) image = post.cover.startsWith('/') ? SITE_URL + post.cover : post.cover;
      } else { status = 404; robots = 'noindex'; title = 'Publicação não encontrada — TENCHIKHO NEWS'; }
    } else if (!NAV[p]) { status = 404; robots = 'noindex'; title = 'Página não encontrada — TENCHIKHO NEWS'; }
    if (p === '/news/admin') robots = 'noindex,nofollow';
    const meta = [
      `<title>${esc(title)}</title>`, `<meta name="description" content="${esc(desc)}">`, `<meta name="robots" content="${robots}">`,
      `<link rel="canonical" href="${esc(canonical)}">`,
      `<meta property="og:site_name" content="TENCHIKHO NEWS">`, `<meta property="og:type" content="${type}">`, `<meta property="og:title" content="${esc(title)}">`,
      `<meta property="og:description" content="${esc(desc)}">`, `<meta property="og:url" content="${esc(canonical)}">`, `<meta property="og:image" content="${esc(image)}">`,
      `<meta name="twitter:card" content="summary_large_image">`, `<meta name="twitter:title" content="${esc(title)}">`, `<meta name="twitter:description" content="${esc(desc)}">`, `<meta name="twitter:image" content="${esc(image)}">`
    ].join('\n');
    let html;
    try { html = fs.readFileSync(path.join(PUB, 'shell.html'), 'utf8').replace('<!--META-->', meta); }
    catch { res.writeHead(500); return res.end('Tenchikho News indisponível.'); }
    const data = Buffer.from(html);
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; media-src 'self' https:; style-src 'self' 'unsafe-inline' https://www.gstatic.com https://translate.googleapis.com; script-src 'self' https://translate.google.com https://translate.googleapis.com https://www.gstatic.com; connect-src 'self' https://translate.googleapis.com; frame-src https://www.youtube-nocookie.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  }
  function sitemap(res) {
    const urls = ['/news', '/news/noticias', '/news/atualizacoes', '/news/anuncios', '/news/eventos', '/news/chat', '/news/sobre']
      .concat(livePosts().map((p) => `/news/p/${p.slug}`));
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(SITE_URL + u)}</loc></url>`).join('\n')}\n</urlset>`;
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600' });
    res.end(xml);
  }

  // ───────────── Comentários ─────────────
  function depthOf(c) { let d = 0; let cur = c; while (cur && cur.parentId && d < 10) { cur = db.comments.find((x) => x.id === cur.parentId); d++; } return d; }
  function commentsFor(pid, me) {
    const list = db.comments.filter((c) => c.postId === pid).sort((a, b) => a.createdAt - b.createdAt);
    const hasChild = new Set(list.filter((c) => !c.deleted).map((c) => c.parentId).filter(Boolean));
    const keep = new Set();
    // comentário removido só aparece se ainda tiver respostas visíveis (direta ou indiretamente)
    const byId = new Map(list.map((c) => [c.id, c]));
    for (const c of list) if (!c.deleted) { let cur = c; while (cur && !keep.has(cur.id)) { keep.add(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : null; } }
    return list.filter((c) => keep.has(c.id)).map((c) => ({
      id: c.id, parentId: c.parentId || null, name: c.deleted ? '' : c.name, isAdmin: !c.deleted && c.isAdmin, text: c.deleted ? '' : c.text,
      deleted: !!c.deleted, createdAt: c.createdAt, editedAt: c.editedAt || null, mine: c.vid === me.vid
    }));
  }
  function checkText(ctx, me, text, { max, kind }) {
    if (!text) return 'Escreva alguma coisa antes de enviar.';
    if (text.length > max) return `Mensagem muito longa (máximo ${max} caracteres).`;
    if (BAD_CONTENT.test(text)) return 'Conteúdo não permitido.';
    if (linkCount(text) > 2) return 'Muitos links na mesma mensagem (máximo 2).';
    if (/(.)\1{14,}/.test(text)) return 'Mensagem parece spam.';
    if (db.bans[me.vid]) return 'Você foi bloqueado de interagir no Tenchikho News.';
    if (!me.isAdmin && db.mutes[me.vid] && db.mutes[me.vid] > Date.now()) return 'Você está silenciado temporariamente.';
    return null;
  }

  // ───────────── API pública ─────────────
  async function api(ctx, url) {
    const { req, res } = ctx;
    const m = req.method;
    const p = url.pathname.slice('/news/api'.length) || '/';
    const mutating = m !== 'GET' && m !== 'HEAD';
    if (mutating) {
      const origin = req.headers.origin;
      let okOrigin = true;
      if (origin) { try { okOrigin = new URL(origin).host === req.headers.host; } catch { okOrigin = false; } }
      if (!okOrigin || req.headers['x-tk-news'] !== '1') return fail(res, 403, 'Requisição não permitida.');
    }
    const me = identify(ctx);
    if (db.bans[me.vid] && mutating && !p.startsWith('/admin')) return fail(res, 403, 'Você foi bloqueado de interagir no Tenchikho News.');
    if (limited('api:' + me.ip, mutating ? 120 : 600, 60000)) return fail(res, 429, 'Muitas requisições. Aguarde um instante.');
    let body = {};
    if (mutating) { try { body = await readBody(req, p === '/admin/upload' ? MAX_UPLOAD * 1.5 : 96 * 1024); } catch (e) { return fail(res, e.status || 400, e.message); } }
    tick();

    if (p.startsWith('/admin')) return admin(ctx, me, p.slice(6) || '/', m, body, url);

    let g;
    // — sessão/visitante —
    if (p === '/bootstrap' && m === 'GET') {
      const unread = notificationsFor(me).filter((n) => n.createdAt > me.v.lastRead).length;
      return sendJson(res, 200, {
        me: { name: me.name, isAdmin: me.isAdmin, discord: me.discord, discordId: me.discord ? me.vid.slice(1) : null, muted: !!(db.mutes[me.vid] && db.mutes[me.vid] > Date.now()), banned: !!db.bans[me.vid], prefs: me.v.prefs, canRename: !me.discord },
        categories: db.categories, emojis: EMOJIS, unread, adminConfigured: ADMIN_IDS.size > 0
      });
    }
    if (p === '/me' && m === 'POST') {
      if (me.discord) return fail(res, 400, 'Seu nome vem da sua conta Discord.');
      const name = oneLine(body.name, 20).replace(/[<>]/g, '');
      if (name.length < 2) return fail(res, 400, 'Escolha um nome com pelo menos 2 caracteres.');
      if (/tenchikho/i.test(name)) return fail(res, 400, 'Esse nome é reservado.');
      if (BAD_CONTENT.test(name)) return fail(res, 400, 'Nome não permitido.');
      me.v.name = name; save();
      return sendJson(res, 200, { ok: true, name });
    }
    if (p === '/prefs' && m === 'POST') {
      for (const k of ['posts', 'events', 'replies']) if (typeof body[k] === 'boolean') me.v.prefs[k] = body[k];
      save(); return sendJson(res, 200, { ok: true, prefs: me.v.prefs });
    }
    if (p === '/notifications' && m === 'GET') {
      const list = notificationsFor(me).sort((a, b) => b.createdAt - a.createdAt).slice(0, 40);
      return sendJson(res, 200, { notifications: list, lastRead: me.v.lastRead });
    }
    if (p === '/notifications/read' && m === 'POST') { me.v.lastRead = Date.now(); save(); return sendJson(res, 200, { ok: true }); }

    // — feed —
    if (p === '/feed' && m === 'GET') {
      const all = livePosts();
      const now = Date.now();
      const upcoming = db.events.filter((e) => eventState(e, now) !== 'encerrado').sort((a, b) => a.startsAt - b.startsAt).slice(0, 4).map(eventOut);
      return sendJson(res, 200, {
        featured: all.filter((x) => x.featured).slice(0, 3).map(summary),
        recent: all.slice(0, 12).map(summary),
        updates: all.filter((x) => x.category === 'atualizacoes').slice(0, 4).map(summary),
        important: all.filter((x) => ['anuncios', 'manutencoes'].includes(x.category)).slice(0, 4).map(summary),
        upcoming
      });
    }
    if (p === '/posts' && m === 'GET') {
      const cat = String(url.searchParams.get('cat') || '');
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
      const per = 10;
      let all = livePosts();
      if (cat) all = all.filter((x) => x.category === cat);
      return sendJson(res, 200, { posts: all.slice((page - 1) * per, page * per).map(summary), total: all.length, page, per });
    }
    if ((g = /^\/posts\/([a-z0-9-]+)$/.exec(p)) && m === 'GET') {
      const post = db.posts.find((x) => x.slug === g[1] && isLive(x));
      if (!post) return fail(res, 404, 'Publicação não encontrada.');
      post.viewers = post.viewers || {};
      if (!post.viewers[me.vid]) { post.viewers[me.vid] = 1; post.views = (post.views || 0) + 1; if (Object.keys(post.viewers).length > 50000) delete post.viewers[Object.keys(post.viewers)[0]]; save(); }
      const mine = post.reactions && post.reactions[me.vid];
      return sendJson(res, 200, { post: { ...summary(post), content: post.content, myReaction: mine ? mine.e : null } });
    }
    if ((g = /^\/posts\/([a-f0-9]+)\/react$/.exec(p)) && m === 'POST') {
      const post = db.posts.find((x) => x.id === g[1] && isLive(x));
      if (!post) return fail(res, 404, 'Publicação não encontrada.');
      if (limited('react:' + me.vid, 30, 60000)) return fail(res, 429, 'Calma! Você está reagindo rápido demais.');
      post.reactions = post.reactions || {};
      const e = body.emoji;
      if (e === null || e === '') delete post.reactions[me.vid];
      else {
        if (!EMOJIS.includes(e)) return fail(res, 400, 'Reação inválida.');
        const isNew = !post.reactions[me.vid];
        post.reactions[me.vid] = { e, t: Date.now() };
        if (isNew) notify({ kind: 'reaction', to: 'admin', title: 'Nova reação', text: `${e} em “${post.title}”`, url: `/news/p/${post.slug}` });
      }
      save();
      const mine = post.reactions[me.vid];
      return sendJson(res, 200, { reactions: countReactions(post.reactions), myReaction: mine ? mine.e : null });
    }

    // — comentários —
    if ((g = /^\/posts\/([a-f0-9]+)\/comments$/.exec(p))) {
      const post = db.posts.find((x) => x.id === g[1] && isLive(x));
      if (!post) return fail(res, 404, 'Publicação não encontrada.');
      if (m === 'GET') return sendJson(res, 200, { comments: commentsFor(post.id, me) });
      if (m === 'POST') {
        const text = clean(body.text, 1500);
        const err = checkText(ctx, me, text, { max: 1500, kind: 'comment' });
        if (err) return fail(res, 400, err);
        if (!me.isAdmin && (limited('cm:' + me.vid, 6, 60000) || limited('cmip:' + me.ip, 20, 60000))) return fail(res, 429, 'Você está comentando rápido demais. Aguarde um pouco.');
        let parent = null;
        if (body.parentId) {
          parent = db.comments.find((x) => x.id === String(body.parentId) && x.postId === post.id && !x.deleted);
          if (!parent) return fail(res, 404, 'O comentário que você quer responder não existe mais.');
          if (depthOf(parent) >= 2) parent = db.comments.find((x) => x.id === parent.parentId) || parent;
        }
        if (db.comments.some((x) => x.vid === me.vid && x.text === text && Date.now() - x.createdAt < 60000)) return fail(res, 400, 'Você já enviou esse mesmo comentário.');
        const c = { id: rid(), postId: post.id, parentId: parent ? parent.id : null, vid: me.vid, name: me.name, isAdmin: me.isAdmin, text, createdAt: Date.now() };
        db.comments.push(c);
        if (parent && parent.vid !== me.vid && db.visitors[parent.vid] && db.visitors[parent.vid].prefs.replies !== false) {
          notify({ kind: 'reply', to: parent.vid, title: 'Responderam seu comentário', text: `${me.name}: ${text.slice(0, 90)}`, url: `/news/p/${post.slug}` });
        }
        if (!me.isAdmin) notify({ kind: 'comment', to: 'admin', title: 'Novo comentário', text: `${me.name} em “${post.title}”`, url: `/news/p/${post.slug}` });
        save();
        return sendJson(res, 201, { comment: { id: c.id, parentId: c.parentId, name: c.name, isAdmin: c.isAdmin, text: c.text, deleted: false, createdAt: c.createdAt, editedAt: null, mine: true } });
      }
    }
    if ((g = /^\/comments\/([a-f0-9]+)$/.exec(p)) && (m === 'PATCH' || m === 'DELETE')) {
      const c = db.comments.find((x) => x.id === g[1] && !x.deleted);
      if (!c || c.vid !== me.vid) return fail(res, 404, 'Comentário não encontrado.');
      if (m === 'DELETE') { c.deleted = true; c.text = ''; save(); return sendJson(res, 200, { ok: true }); }
      const text = clean(body.text, 1500);
      const err = checkText(ctx, me, text, { max: 1500, kind: 'comment' });
      if (err) return fail(res, 400, err);
      c.text = text; c.editedAt = Date.now(); save();
      return sendJson(res, 200, { ok: true, text, editedAt: c.editedAt });
    }

    // — eventos —
    if (p === '/events' && m === 'GET') {
      return sendJson(res, 200, { events: db.events.slice().sort((a, b) => a.startsAt - b.startsAt).map(eventOut), now: Date.now() });
    }

    // — chat público —
    if (p === '/chat' && m === 'GET') {
      const after = Number(url.searchParams.get('after')) || 0;
      let list = db.chat.filter((x) => !x.deleted && x.id > after);
      if (!after) list = list.slice(-80);
      return sendJson(res, 200, { messages: list.slice(-120).map((x) => ({ id: x.id, name: x.name, isAdmin: x.isAdmin, text: x.text, createdAt: x.createdAt, mine: x.vid === me.vid })), now: Date.now() });
    }
    if (p === '/chat' && m === 'POST') {
      const text = oneLine(body.text, 400);
      const err = checkText(ctx, me, text, { max: 400, kind: 'chat' });
      if (err) return fail(res, 400, err);
      if (!me.isAdmin && (limited('chs:' + me.vid, 1, 2000) || limited('ch:' + me.vid, 15, 60000) || limited('chip:' + me.ip, 40, 60000))) return fail(res, 429, 'Você está enviando mensagens rápido demais.');
      if (db.chat.slice(-30).some((x) => x.vid === me.vid && x.text === text && Date.now() - x.createdAt < 30000)) return fail(res, 400, 'Você já enviou essa mensagem.');
      const msg = { id: nextSeq(), vid: me.vid, name: me.name, isAdmin: me.isAdmin, text, createdAt: Date.now() };
      db.chat.push(msg);
      if (db.chat.length > 2500) db.chat.splice(0, db.chat.length - 2000);
      save();
      return sendJson(res, 201, { message: { id: msg.id, name: msg.name, isAdmin: msg.isAdmin, text: msg.text, createdAt: msg.createdAt, mine: true } });
    }

    // — denúncias —
    if (p === '/report' && m === 'POST') {
      if (limited('rp:' + me.vid, 5, 60000)) return fail(res, 429, 'Você já enviou várias denúncias. Aguarde um pouco.');
      const kind = body.kind === 'chat' ? 'chat' : body.kind === 'comment' ? 'comment' : null;
      if (!kind) return fail(res, 400, 'Tipo de denúncia inválido.');
      const target = kind === 'chat' ? db.chat.find((x) => x.id === Number(body.targetId) && !x.deleted) : db.comments.find((x) => x.id === String(body.targetId) && !x.deleted);
      if (!target) return fail(res, 404, 'Conteúdo não encontrado.');
      if (target.vid === me.vid) return fail(res, 400, 'Você não pode denunciar o seu próprio conteúdo.');
      if (db.reports.some((r) => r.vid === me.vid && r.kind === kind && String(r.targetId) === String(target.id))) return fail(res, 400, 'Você já denunciou isso.');
      const post = kind === 'comment' ? db.posts.find((x) => x.id === target.postId) : null;
      db.reports.push({ id: rid(), kind, targetId: target.id, vid: me.vid, reporter: me.name, reason: oneLine(body.reason, 200), snapshot: { name: target.name, text: target.text, authorVid: target.vid, post: post ? post.slug : null }, createdAt: Date.now(), status: 'open' });
      notify({ kind: 'report', to: 'admin', title: 'Nova denúncia', text: `${kind === 'chat' ? 'Chat' : 'Comentário'} de ${target.name}`, url: '/news/admin' });
      save();
      return sendJson(res, 201, { ok: true });
    }
    return fail(res, 404, 'Rota não encontrada.');
  }
  function notificationsFor(me) {
    return db.notifications.filter((n) => {
      if (n.createdAt < me.v.createdAt - 7 * 86400000) return false;
      if (n.to === 'all') return me.v.prefs[n.kind] !== false;
      if (n.to === 'admin') return me.isAdmin;
      return n.to === me.vid;
    });
  }

  // ───────────── API administrativa (sempre validada no servidor) ─────────────
  async function admin(ctx, me, p, m, body, url) {
    const { res } = ctx;
    if (!ctx.session) return fail(res, 401, 'Entre com o Discord para acessar o painel.', { code: 'unauthenticated' });
    if (!me.isAdmin) return fail(res, 403, 'Acesso restrito ao TENCHIKHO.', { code: 'forbidden' });
    let g;

    if (p === '/dashboard' && m === 'GET') {
      const live = db.posts.filter(isLive);
      const reactions = live.reduce((n, x) => n + Object.keys(x.reactions || {}).length, 0);
      const recent = db.comments.filter((c) => !c.deleted).slice(-6).reverse().map((c) => ({ kind: 'comentário', who: c.name, text: c.text.slice(0, 80), at: c.createdAt }))
        .concat(db.chat.filter((c) => !c.deleted).slice(-4).reverse().map((c) => ({ kind: 'chat', who: c.name, text: c.text.slice(0, 80), at: c.createdAt })))
        .sort((a, b) => b.at - a.at).slice(0, 8);
      return sendJson(res, 200, {
        stats: { posts: live.length, drafts: db.posts.filter((x) => x.status === 'draft').length, scheduled: db.posts.filter((x) => x.status === 'scheduled').length, views: live.reduce((n, x) => n + (x.views || 0), 0), comments: db.comments.filter((c) => !c.deleted).length, reactions, visitors: Object.keys(db.visitors).length, events: db.events.length, openReports: db.reports.filter((r) => r.status === 'open').length },
        recentInteractions: recent, recentPosts: db.posts.slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5).map((x) => ({ id: x.id, title: x.title, status: postState(x) })),
        settings: { ...db.settings, discordReady: Boolean(BOT_TOKEN && CHANNEL_ID) }
      });
    }
    if (p === '/settings' && m === 'POST') { if (typeof body.discordNotify === 'boolean') db.settings.discordNotify = body.discordNotify; save(); return sendJson(res, 200, { ok: true, settings: db.settings }); }

    // publicações
    if (p === '/posts' && m === 'GET') {
      return sendJson(res, 200, { posts: db.posts.slice().sort((a, b) => b.updatedAt - a.updatedAt).map((x) => ({ ...summary(x), status: postState(x), publishAt: x.publishAt || null })) });
    }
    if ((g = /^\/posts\/([a-f0-9]+)$/.exec(p)) && m === 'GET') {
      const x = db.posts.find((q) => q.id === g[1]);
      return x ? sendJson(res, 200, { post: { id: x.id, slug: x.slug, title: x.title, subtitle: x.subtitle, category: x.category, cover: x.cover, content: x.content, status: postState(x), publishAt: x.publishAt || null, publishLocal: x.publishLocal || '', tz: x.tz || DEFAULT_TZ, featured: !!x.featured, notifyDiscord: !!x.notifyDiscord } }) : fail(res, 404, 'Publicação não encontrada.');
    }
    if ((p === '/posts' && m === 'POST') || ((g = /^\/posts\/([a-f0-9]+)$/.exec(p)) && m === 'PUT')) {
      const editing = p !== '/posts';
      const cur = editing ? db.posts.find((q) => q.id === g[1]) : null;
      if (editing && !cur) return fail(res, 404, 'Publicação não encontrada.');
      const title = oneLine(body.title, 140);
      if (title.length < 3) return fail(res, 400, 'Escreva um título (mínimo 3 caracteres).');
      const content = clean(body.content, 60000);
      if (content.length < 3) return fail(res, 400, 'Escreva o conteúdo da publicação.');
      if (!catOf(body.category)) return fail(res, 400, 'Escolha uma categoria válida.');
      const cover = validUrl(body.cover); if (cover === null) return fail(res, 400, 'A imagem de capa precisa ser um link https:// ou um upload.');
      const status = ['draft', 'published', 'scheduled'].includes(body.status) ? body.status : 'draft';
      const tz = validTz(body.tz) ? body.tz : DEFAULT_TZ;
      let publishAt = null; const publishLocal = String(body.publishLocal || '');
      if (status === 'scheduled') {
        publishAt = zonedToUtc(publishLocal, tz);
        if (!publishAt) return fail(res, 400, 'Defina a data e a hora do agendamento.');
        if (publishAt <= Date.now()) return fail(res, 400, 'O agendamento precisa ser no futuro.');
      }
      const now = Date.now();
      const post = cur || { id: rid(), createdAt: now, views: 0, viewers: {}, reactions: {} };
      const wasLive = cur && postState(cur) === 'published';
      Object.assign(post, { title, subtitle: oneLine(body.subtitle, 220), category: body.category, cover, content, status, publishAt, publishLocal: status === 'scheduled' ? publishLocal : '', tz, featured: !!body.featured, notifyDiscord: body.notifyDiscord !== false, updatedAt: now });
      if (!cur) {
        let slug = slugify(title); let n = 2; const base = slug;
        while (db.posts.some((q) => q.slug === slug)) slug = `${base}-${n++}`;
        post.slug = slug; db.posts.push(post);
      }
      if (status === 'published' && !wasLive) { post.publishedAt = now; afterPublish(post); }
      else if (status === 'published' && wasLive) { post.publishedAt = cur.publishedAt || now; }
      else if (status !== 'published') post.publishedAt = status === 'scheduled' ? publishAt : null;
      save();
      return sendJson(res, editing ? 200 : 201, { ok: true, id: post.id, slug: post.slug });
    }
    if ((g = /^\/posts\/([a-f0-9]+)$/.exec(p)) && m === 'DELETE') {
      const i = db.posts.findIndex((q) => q.id === g[1]);
      if (i < 0) return fail(res, 404, 'Publicação não encontrada.');
      const id = db.posts[i].id; db.posts.splice(i, 1);
      db.comments = db.comments.filter((c) => c.postId !== id); save();
      return sendJson(res, 200, { ok: true });
    }
    if ((g = /^\/posts\/([a-f0-9]+)\/feature$/.exec(p)) && m === 'POST') {
      const x = db.posts.find((q) => q.id === g[1]); if (!x) return fail(res, 404, 'Publicação não encontrada.');
      x.featured = !x.featured; x.updatedAt = Date.now(); save(); return sendJson(res, 200, { ok: true, featured: x.featured });
    }

    // categorias
    if (p === '/categories' && m === 'POST') {
      const name = oneLine(body.name, 30); if (name.length < 2) return fail(res, 400, 'Nome da categoria muito curto.');
      let id = slugify(name); if (db.categories.some((c) => c.id === id)) return fail(res, 400, 'Essa categoria já existe.');
      db.categories.push({ id, name, emoji: oneLine(body.emoji, 4) || '📰' }); save();
      return sendJson(res, 201, { ok: true, categories: db.categories });
    }
    if ((g = /^\/categories\/([a-z0-9-]+)$/.exec(p)) && m === 'DELETE') {
      if (DEFAULT_CATEGORIES.some(([id]) => id === g[1])) return fail(res, 400, 'As categorias oficiais não podem ser removidas.');
      if (db.posts.some((x) => x.category === g[1])) return fail(res, 400, 'Existem publicações nessa categoria.');
      db.categories = db.categories.filter((c) => c.id !== g[1]); save();
      return sendJson(res, 200, { ok: true, categories: db.categories });
    }

    // eventos
    if (p === '/events' && m === 'GET') return sendJson(res, 200, { events: db.events.slice().sort((a, b) => b.startsAt - a.startsAt).map(eventOut) });
    if ((p === '/events' && m === 'POST') || ((g = /^\/events\/([a-f0-9]+)$/.exec(p)) && m === 'PUT')) {
      const editing = p !== '/events';
      const cur = editing ? db.events.find((q) => q.id === g[1]) : null;
      if (editing && !cur) return fail(res, 404, 'Evento não encontrado.');
      const title = oneLine(body.title, 120); if (title.length < 3) return fail(res, 400, 'Escreva o nome do evento.');
      const tz = validTz(body.tz) ? body.tz : DEFAULT_TZ;
      const startsAt = zonedToUtc(body.startLocal, tz); if (!startsAt) return fail(res, 400, 'Defina a data e o horário do evento.');
      let endsAt = null; if (body.endLocal) { endsAt = zonedToUtc(body.endLocal, tz); if (!endsAt || endsAt <= startsAt) return fail(res, 400, 'O término precisa ser depois do início.'); }
      const image = validUrl(body.image); if (image === null) return fail(res, 400, 'A imagem precisa ser um link https:// ou um upload.');
      const link = validUrl(body.link); if (link === null || (link && link.startsWith('/'))) return fail(res, 400, 'O link de participação precisa começar com https://');
      const ev = cur || { id: rid(), createdAt: Date.now() };
      Object.assign(ev, { title, description: clean(body.description, 2000), image, link, startsAt, endsAt, tz, startLocal: String(body.startLocal), endLocal: endsAt ? String(body.endLocal) : '', updatedAt: Date.now() });
      if (!cur) {
        db.events.push(ev);
        notify({ kind: 'events', to: 'all', title: 'Novo evento', text: ev.title, url: '/news/eventos' });
        if (body.notifyDiscord !== false) announce('event', ev);
      }
      save();
      return sendJson(res, editing ? 200 : 201, { ok: true, id: ev.id });
    }
    if ((g = /^\/events\/([a-f0-9]+)$/.exec(p)) && m === 'DELETE') {
      const i = db.events.findIndex((q) => q.id === g[1]); if (i < 0) return fail(res, 404, 'Evento não encontrado.');
      db.events.splice(i, 1); save(); return sendJson(res, 200, { ok: true });
    }

    // moderação: comentários
    if (p === '/comments' && m === 'GET') {
      const list = db.comments.filter((c) => !c.deleted).slice(-150).reverse().map((c) => {
        const post = db.posts.find((x) => x.id === c.postId);
        return { id: c.id, name: c.name, text: c.text, createdAt: c.createdAt, reply: !!c.parentId, post: post ? post.title : '(removida)', slug: post ? post.slug : null, vid: c.vid, reports: db.reports.filter((r) => r.kind === 'comment' && r.targetId === c.id && r.status === 'open').length };
      });
      return sendJson(res, 200, { comments: list });
    }
    if ((g = /^\/comments\/([a-f0-9]+)$/.exec(p)) && m === 'DELETE') {
      const c = db.comments.find((x) => x.id === g[1]); if (!c) return fail(res, 404, 'Comentário não encontrado.');
      c.deleted = true; c.text = ''; for (const r of db.reports) if (r.kind === 'comment' && r.targetId === c.id) r.status = 'resolved';
      save(); return sendJson(res, 200, { ok: true });
    }
    // moderação: chat
    if (p === '/chat' && m === 'GET') {
      return sendJson(res, 200, { messages: db.chat.filter((x) => !x.deleted).slice(-150).reverse().map((x) => ({ id: x.id, name: x.name, text: x.text, createdAt: x.createdAt, vid: x.vid, muted: !!(db.mutes[x.vid] && db.mutes[x.vid] > Date.now()), banned: !!db.bans[x.vid], reports: db.reports.filter((r) => r.kind === 'chat' && r.targetId === x.id && r.status === 'open').length })) });
    }
    if ((g = /^\/chat\/(\d+)$/.exec(p)) && m === 'DELETE') {
      const x = db.chat.find((q) => q.id === Number(g[1])); if (!x) return fail(res, 404, 'Mensagem não encontrada.');
      x.deleted = true; for (const r of db.reports) if (r.kind === 'chat' && r.targetId === x.id) r.status = 'resolved';
      save(); return sendJson(res, 200, { ok: true });
    }
    if (p === '/visitors/mute' && m === 'POST') {
      const vid = String(body.vid || ''); if (!db.visitors[vid]) return fail(res, 404, 'Visitante não encontrado.');
      if (vid === me.vid) return fail(res, 400, 'Você não pode moderar a si mesmo.');
      const minutes = Math.min(Math.max(Number(body.minutes) || 0, 0), 60 * 24 * 30);
      if (minutes) db.mutes[vid] = Date.now() + minutes * 60000; else delete db.mutes[vid];
      save(); return sendJson(res, 200, { ok: true });
    }
    if (p === '/visitors/ban' && m === 'POST') {
      const vid = String(body.vid || ''); if (!db.visitors[vid]) return fail(res, 404, 'Visitante não encontrado.');
      if (vid === me.vid) return fail(res, 400, 'Você não pode moderar a si mesmo.');
      if (body.ban) db.bans[vid] = true; else delete db.bans[vid];
      save(); return sendJson(res, 200, { ok: true });
    }
    // denúncias
    if (p === '/reports' && m === 'GET') return sendJson(res, 200, { reports: db.reports.slice(-100).reverse() });
    if ((g = /^\/reports\/([a-f0-9]+)\/resolve$/.exec(p)) && m === 'POST') {
      const r = db.reports.find((x) => x.id === g[1]); if (!r) return fail(res, 404, 'Denúncia não encontrada.');
      r.status = 'resolved'; save(); return sendJson(res, 200, { ok: true });
    }
    // notificações do admin
    // upload de imagens (validado por assinatura do arquivo)
    if (p === '/upload' && m === 'POST') {
      const b64 = String(body.data || '').replace(/^data:[^,]*,/, '');
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length) return fail(res, 400, 'Arquivo vazio.');
      if (buf.length > MAX_UPLOAD) return fail(res, 413, 'A imagem passa de 4 MB.');
      let ext = null;
      if (buf.length > 12 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') ext = 'png';
      else if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) ext = 'jpg';
      else if (buf.toString('latin1', 0, 4) === 'GIF8') ext = 'gif';
      else if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') ext = 'webp';
      if (!ext) return fail(res, 400, 'Formato inválido. Use PNG, JPG, GIF ou WEBP.');
      fs.mkdirSync(UPLOADS, { recursive: true });
      const name = crypto.randomBytes(12).toString('hex') + '.' + ext;
      fs.writeFileSync(path.join(UPLOADS, name), buf);
      return sendJson(res, 201, { url: '/news/uploads/' + name });
    }
    return fail(res, 404, 'Rota não encontrada.');
  }

  // ───────────── Entrada principal ─────────────
  async function handle(ctx, url) {
    const { req, res } = ctx;
    const p = url.pathname;
    if (p.startsWith('/news/api/')) return api(ctx, url);
    let g;
    if ((g = /^\/news\/uploads\/([a-f0-9]{24}\.(png|jpg|gif|webp))$/.exec(p)) && (req.method === 'GET' || req.method === 'HEAD')) return sendFile(req, res, path.join(UPLOADS, g[1]), 'public, max-age=604800, immutable');
    if (p === '/news/app.js' || p === '/news/style.css') return sendFile(req, res, path.join(PUB, p.slice(6)), 'no-cache');
    if (p === '/news/sitemap.xml') return sitemap(res);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    tick();
    return shell(ctx, url);
  }
  let timer = null;
  function start() {
    if (timer) return;
    timer = setInterval(() => { try { tick(); } catch (e) { console.error('[news] tick:', e.message); } }, 30000);
    timer.unref();
    const bye = () => { flush(); process.exit(0); };
    process.once('SIGTERM', bye); process.once('SIGINT', bye);
  }
  function summaryForPanel() {
    const live = livePosts(); const now = Date.now();
    return { posts: live.length, events: db.events.length, upcoming: db.events.filter((e) => eventState(e, now) !== 'encerrado').length, views: live.reduce((n, x) => n + (x.views || 0), 0), comments: db.comments.filter((c) => !c.deleted).length,
      latest: live.slice(0, 5).map((p) => ({ title: p.title, slug: p.slug, publishedAt: p.publishedAt })) };
  }
  return { handle, start, flush, summary: summaryForPanel, _db: () => db, _tick: tick };
}
module.exports = { createNews };

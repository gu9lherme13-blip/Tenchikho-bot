'use strict';
/*
 * TENCHIKHO — servidor do site/painel
 *
 * - Sem dependências externas (somente módulos nativos do Node 20+).
 * - OAuth2 do Discord (code flow) feito inteiramente no backend.
 * - Sessão em cookie HttpOnly criptografado (AES-256-GCM) com SESSION_SECRET.
 * - Client Secret, Bot Token e tokens do usuário nunca chegam ao navegador.
 */

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ───────────────────────── .env opcional (desenvolvimento local) ─────────────────────────
(function loadDotEnv() {
  try {
    const text = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
      if (!m || line.trim().startsWith('#')) continue;
      let v = m[2];
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (process.env[m[1]] === undefined) process.env[m[1]] = v;
    }
  } catch { /* sem .env: usa apenas as variáveis do ambiente */ }
})();

// ───────────────────────── Configuração ─────────────────────────
const env = (name) => String(process.env[name] || '').trim();
const PORT = Number(env('PORT')) || 3000;
const IS_PROD = env('NODE_ENV') === 'production';
const CLIENT_ID = env('DISCORD_CLIENT_ID') || env('BOT_CLIENT_ID') || env('DISCORD_APPLICATION_ID');
const CLIENT_SECRET = env('DISCORD_CLIENT_SECRET');
const BOT_TOKEN = env('DISCORD_BOT_TOKEN');
const REDIRECT_URI = env('DISCORD_REDIRECT_URI');
const SESSION_SECRET = env('SESSION_SECRET');
const INVITE_PERMISSIONS = /^\d+$/.test(env('BOT_INVITE_PERMISSIONS')) ? env('BOT_INVITE_PERMISSIONS') : '1100349566038';
const DATA_DIR = env('DATA_DIR') || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'records.json');

// Endereços do Discord (podem ser trocados apenas nos testes automatizados).
const API_BASE = env('DISCORD_API_BASE') || 'https://discord.com/api/v10';
const AUTHORIZE_URL = env('DISCORD_AUTHORIZE_URL') || 'https://discord.com/oauth2/authorize';
const CDN_BASE = env('DISCORD_CDN_BASE') || 'https://cdn.discordapp.com';

const SESSION_COOKIE = 'tk_session';
const OAUTH_COOKIE = 'tk_oauth';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const OAUTH_TTL_MS = 10 * 60 * 1000;
const OAUTH_SCOPES = 'identify guilds';
const BOT_SCOPES = 'bot applications.commands';
const MAX_BODY_BYTES = 2 * 1024 * 1024;

// Links de pagamento (ex.: planos de assinatura do Mercado Pago). Vêm das variáveis PAY_LINK_<PLANO>_<MONTHLY|YEARLY>.
function readPayLinks() {
  const out = {};
  for (const plan of ['premium', 'ultimate', 'infinity']) {
    for (const period of ['monthly', 'yearly']) {
      const v = env(`PAY_LINK_${plan.toUpperCase()}_${period.toUpperCase()}`);
      if (v.length <= 2000 && /^https:\/\/[^\s"'<>]+$/i.test(v)) out[`${plan}_${period}`] = v; // só https
    }
  }
  return out;
}
const PAY_LINKS = readPayLinks();
const MAX_RECORDS_PER_OWNER = 2000;

function missingForLogin() {
  const missing = [];
  if (!CLIENT_ID) missing.push('DISCORD_CLIENT_ID');
  if (!CLIENT_SECRET) missing.push('DISCORD_CLIENT_SECRET');
  if (!REDIRECT_URI) missing.push('DISCORD_REDIRECT_URI');
  if (!SESSION_SECRET) missing.push('SESSION_SECRET');
  return missing;
}
const loginReady = () => missingForLogin().length === 0;

// ───────────────────────── Criptografia de cookies ─────────────────────────
const keyCache = new Map();
function keyFor(label) {
  if (!keyCache.has(label)) {
    keyCache.set(label, crypto.createHash('sha256').update(`tenchikho|${label}|${SESSION_SECRET}`).digest());
  }
  return keyCache.get(label);
}
function seal(obj, label) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(label), iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString('base64url');
}
function unseal(text, label) {
  try {
    if (!SESSION_SECRET || !text) return null;
    const buf = Buffer.from(text, 'base64url');
    if (buf.length < 29) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor(label), buf.subarray(0, 12));
    decipher.setAuthTag(buf.subarray(12, 28));
    const out = Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]);
    return JSON.parse(out.toString('utf8'));
  } catch { return null; }
}
function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ───────────────────────── Cookies e respostas ─────────────────────────
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
function addCookie(res, name, value, { maxAgeMs, clear } = {}) {
  let c = `${name}=${clear ? '' : value}; Path=/; HttpOnly; SameSite=Lax`;
  if (IS_PROD) c += '; Secure';
  c += clear ? '; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT' : `; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : [c]);
}
function sendJson(res, status, body) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
  res.end(data);
}
function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}
function sendHtml(res, status, html) {
  const data = Buffer.from(html);
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store' });
  res.end(data);
}
function readJsonBody(req, max = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) { reject(Object.assign(new Error('Corpo da requisição grande demais.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('JSON inválido.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

// ───────────────────────── Sessão ─────────────────────────
function loadSession(req) {
  const raw = parseCookies(req)[SESSION_COOKIE];
  const s = raw ? unseal(raw, 'session') : null;
  if (!s || !s.u || !s.u.id || !s.exp || s.exp < Date.now()) return null;
  return s;
}
function persistSession(ctx) {
  if (!ctx.session) return;
  ctx.session.exp = Date.now() + SESSION_TTL_MS;
  addCookie(ctx.res, SESSION_COOKIE, seal(ctx.session, 'session'), { maxAgeMs: SESSION_TTL_MS });
  ctx.dirty = false;
}
function destroySession(ctx) {
  addCookie(ctx.res, SESSION_COOKIE, '', { clear: true });
  if (ctx.session) { guildCache.delete(ctx.session.u.id); }
  ctx.session = null;
}

// ───────────────────────── Cliente da API do Discord ─────────────────────────
async function discord(pathname, { method = 'GET', headers = {}, body, token, bot } = {}) {
  const h = { Accept: 'application/json', 'User-Agent': 'TenchikhoDashboard (site, 2.0)', ...headers };
  if (bot) h.Authorization = `Bot ${BOT_TOKEN}`;
  else if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(API_BASE + pathname, { method, headers: h, body, signal: AbortSignal.timeout(10000) });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* resposta não JSON */ }
  if (!res.ok) {
    const err = new Error((data && data.message) || `Discord respondeu ${res.status}`);
    err.status = res.status; err.discordCode = data && data.code; err.retryAfter = data && data.retry_after;
    throw err;
  }
  return data;
}
const form = (obj) => new URLSearchParams(obj).toString();
const FORM_HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded' };

async function refreshUserToken(ctx) {
  const s = ctx.session;
  if (!s || !s.rt) throw Object.assign(new Error('Sem refresh token.'), { status: 401 });
  const t = await discord('/oauth2/token', {
    method: 'POST', headers: FORM_HEADERS,
    body: form({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'refresh_token', refresh_token: s.rt })
  });
  s.at = t.access_token;
  s.rt = t.refresh_token || s.rt;
  s.ea = Date.now() + (Number(t.expires_in) || 604800) * 1000;
  ctx.dirty = true;
}
async function userToken(ctx) {
  if (!ctx.session.ea || ctx.session.ea - Date.now() < 60 * 1000) await refreshUserToken(ctx);
  return ctx.session.at;
}

// Cache curto para não estourar o limite de requisições do Discord.
const guildCache = new Map(); // userId -> { t, list }
const detailCache = new Map(); // guildId -> { t, data }
let botGuildsCache = { t: 0, set: null, error: null };
const trim = (map, max) => { while (map.size > max) map.delete(map.keys().next().value); };

async function pagedGuilds(fetchPage) {
  const all = []; let after = null;
  for (let i = 0; i < 5; i++) {
    const page = await fetchPage(after);
    if (!Array.isArray(page)) break;
    all.push(...page);
    if (page.length < 200) break;
    after = page[page.length - 1].id;
  }
  return all;
}
async function getUserGuilds(ctx, { force = false } = {}) {
  const uid = ctx.session.u.id;
  const cached = guildCache.get(uid);
  if (!force && cached && Date.now() - cached.t < 45 * 1000) return cached.list;
  const load = async () => {
    const token = await userToken(ctx);
    return pagedGuilds((after) => discord(`/users/@me/guilds?with_counts=true&limit=200${after ? `&after=${after}` : ''}`, { token }));
  };
  let list;
  try { list = await load(); }
  catch (e) {
    if (e.status === 401) { await refreshUserToken(ctx); list = await load(); } else throw e;
  }
  guildCache.set(uid, { t: Date.now(), list }); trim(guildCache, 500);
  return list;
}
async function getBotGuildIds() {
  if (!BOT_TOKEN) return { set: null, error: 'no_token' };
  if (Date.now() - botGuildsCache.t < 60 * 1000) return botGuildsCache;
  try {
    const list = await pagedGuilds((after) => discord(`/users/@me/guilds?limit=200${after ? `&after=${after}` : ''}`, { bot: true }));
    botGuildsCache = { t: Date.now(), set: new Set(list.map((g) => g.id)), error: null };
  } catch (e) {
    botGuildsCache = { t: Date.now(), set: null, error: e.status === 401 ? 'invalid_token' : 'unavailable' };
  }
  return botGuildsCache;
}

// Foto e nome do bot, direto do perfil dele no Discord (cache de 10 min).
let botProfileCache = { t: 0, data: null };
async function getBotProfile() {
  if (!BOT_TOKEN) return null;
  const ttl = botProfileCache.data ? 10 * 60 * 1000 : 60 * 1000; // se falhou, tenta de novo em 1 min
  if (Date.now() - botProfileCache.t < ttl) return botProfileCache.data;
  let data = null;
  try {
    const b = await discord('/users/@me', { bot: true });
    data = { name: b.global_name || b.username || 'Tenchikho', avatarUrl: b.avatar ? `${CDN_BASE}/avatars/${b.id}/${b.avatar}.${String(b.avatar).startsWith('a_') ? 'gif' : 'png'}?size=512` : null };
  } catch (e) { console.error('[bot] perfil indisponível:', e.message); }
  botProfileCache = { t: Date.now(), data };
  return data;
}

// ───────────────────────── Formatação dos dados ─────────────────────────
const PERM_ADMIN = 0x8n;
const PERM_MANAGE_GUILD = 0x20n;
function shapeGuild(g, botSet) {
  let perms = 0n;
  try { perms = BigInt(g.permissions || '0'); } catch { /* mantém 0 */ }
  const isAdmin = Boolean(g.owner) || (perms & PERM_ADMIN) === PERM_ADMIN;
  const canManage = isAdmin || (perms & PERM_MANAGE_GUILD) === PERM_MANAGE_GUILD;
  return {
    id: String(g.id),
    name: String(g.name || ''),
    iconUrl: g.icon ? `${CDN_BASE}/icons/${g.id}/${g.icon}.${String(g.icon).startsWith('a_') ? 'gif' : 'png'}?size=128` : null,
    owner: Boolean(g.owner),
    isAdmin,
    canManage,
    memberCount: Number.isFinite(g.approximate_member_count) ? g.approximate_member_count : null,
    onlineCount: Number.isFinite(g.approximate_presence_count) ? g.approximate_presence_count : null,
    botPresent: botSet ? botSet.has(String(g.id)) : null
  };
}
function shapeUser(u) {
  const hasDisc = u.discriminator && u.discriminator !== '0';
  let avatarUrl;
  if (u.avatar) avatarUrl = `${CDN_BASE}/avatars/${u.id}/${u.avatar}.${String(u.avatar).startsWith('a_') ? 'gif' : 'png'}?size=128`;
  else {
    let idx = 0;
    try { idx = hasDisc ? Number(u.discriminator) % 5 : Number((BigInt(u.id) >> 22n) % 6n); } catch { /* padrão 0 */ }
    avatarUrl = `${CDN_BASE}/embed/avatars/${idx}.png`;
  }
  return {
    id: String(u.id),
    username: String(u.username || ''),
    displayName: String(u.global_name || u.username || 'Usuário'),
    handle: hasDisc ? `${u.username}#${u.discriminator}` : `@${u.username}`,
    avatarUrl
  };
}
async function listGuilds(ctx) {
  const [raw, bot] = await Promise.all([getUserGuilds(ctx), getBotGuildIds()]);
  const list = raw.map((g) => shapeGuild(g, bot.set));
  list.sort((a, b) => Number(b.canManage) - Number(a.canManage) || a.name.localeCompare(b.name, 'pt-BR'));
  return { list, botTokenState: bot.set ? 'ok' : bot.error };
}
function discordErrorMessage(e) {
  if (e.status === 429) return 'O Discord limitou as requisições. Aguarde alguns segundos e tente de novo.';
  if (e.status === 401) return 'Sua autorização do Discord expirou. Conecte novamente.';
  return 'Não foi possível consultar o Discord agora. Tente novamente em instantes.';
}

async function guildDetail(ctx, guildId) {
  const { list } = await listGuilds(ctx);
  const g = list.find((x) => x.id === guildId);
  if (!g) return { status: 404, error: 'Servidor não encontrado na sua conta.' };
  if (!g.canManage) return { status: 403, error: 'Você não tem permissão para administrar este servidor.' };

  const out = { ...g, channelCount: null, roleCount: null, ownerId: null, ownerName: null, description: null, botJoinedAt: null, unavailable: [] };
  if (!BOT_TOKEN) { out.unavailable.push('bot_token'); return { guild: out }; }
  if (g.botPresent === false) { out.unavailable.push('bot_not_in_guild'); return { guild: out }; }

  const cached = detailCache.get(guildId);
  if (cached && Date.now() - cached.t < 60 * 1000) return { guild: { ...out, ...cached.data } };

  const [info, channels, member] = await Promise.allSettled([
    discord(`/guilds/${guildId}?with_counts=true`, { bot: true }),
    discord(`/guilds/${guildId}/channels`, { bot: true }),
    discord(`/guilds/${guildId}/members/${CLIENT_ID}`, { bot: true })
  ]);
  const extra = {};
  if (info.status === 'fulfilled' && info.value) {
    const v = info.value;
    extra.roleCount = Array.isArray(v.roles) ? v.roles.length : null;
    extra.description = v.description || null;
    extra.ownerId = v.owner_id || null;
    if (Number.isFinite(v.approximate_member_count)) extra.memberCount = v.approximate_member_count;
    if (Number.isFinite(v.approximate_presence_count)) extra.onlineCount = v.approximate_presence_count;
  } else out.unavailable.push('guild_info');
  if (channels.status === 'fulfilled' && Array.isArray(channels.value)) {
    extra.channelCount = channels.value.filter((c) => c.type !== 4).length; // não conta categorias
  } else out.unavailable.push('channels');
  if (member.status === 'fulfilled' && member.value && member.value.joined_at) extra.botJoinedAt = member.value.joined_at;
  else out.unavailable.push('bot_joined_at');
  if (extra.ownerId) {
    if (extra.ownerId === ctx.session.u.id) extra.ownerName = ctx.session.u.global_name || ctx.session.u.username;
    else {
      try {
        const o = await discord(`/users/${extra.ownerId}`, { bot: true });
        extra.ownerName = o.global_name || o.username || null;
      } catch { out.unavailable.push('owner'); }
    }
  }
  detailCache.set(guildId, { t: Date.now(), data: { ...extra, unavailable: out.unavailable } }); trim(detailCache, 300);
  return { guild: { ...out, ...extra } };
}

// Confere login, permissão de administrar o servidor e se o bot está lá (para as rotas que falam com o bot).
async function guildaGerenciavel(ctx, guildId) {
  if (!ctx.session) return { status: 401, error: 'Conecte sua conta Discord.' };
  let list;
  try { ({ list } = await listGuilds(ctx)); } catch (e) { return { status: e.status === 401 ? 401 : 502, error: discordErrorMessage(e) }; }
  const g = list.find((x) => x.id === guildId);
  if (!g) return { status: 404, error: 'Servidor não encontrado na sua conta.' };
  if (!g.canManage) return { status: 403, error: 'Você não tem permissão para administrar este servidor.' };
  if (!bot || !bot.ponteSite) return { status: 503, error: 'O bot não foi carregado neste servidor.' };
  if (!bot.ponteSite.pronto()) return { status: 503, error: 'O bot ainda está conectando ao Discord. Tente de novo em instantes.' };
  if (g.botPresent === false) return { status: 409, error: 'O bot ainda não está neste servidor. Convide o bot primeiro.' };
  return { g };
}

// ───────────────────────── Persistência (por servidor / por usuário) ─────────────────────────
// Escopo de cada coleção: 'guild' = separado por servidor Discord; 'user' = por conta; 'global' = público.
const COLLECTION_SCOPE = {
  'painel-config': 'guild',
  'comandos-config': 'guild',
  'musica-config': 'guild',
  'niveis-xp-config': 'guild',
  'diversao-memes-config': 'guild',
  'tickets-configurados': 'guild',
  'loja-por-servidor': 'guild',
  'plano-servidores': 'user',
  'perfil-personalizacao': 'user',
  'servidor-selecionado': 'user',
  'depoimentos': 'global'
};
let dbCache = null;
function readDb() {
  if (dbCache) return dbCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    dbCache = { records: Array.isArray(parsed.records) ? parsed.records : [] };
  } catch { dbCache = { records: [] }; }
  return dbCache;
}
function writeDb() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(dbCache, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

async function handleActions(ctx, body) {
  const { action, args = {} } = body || {};
  if (!['records.list', 'records.create', 'records.replace', 'records.delete'].includes(action)) return [400, { error: 'Ação não suportada.' }];
  const collection = String(args.collection || '');
  const scope = COLLECTION_SCOPE[collection];
  if (!scope) return [400, { error: 'Coleção desconhecida.' }];

  // Leitura sem login (ou sem servidor escolhido) devolve lista vazia: não vaza nada e evita ruído no navegador.
  const emptyList = [200, { data: { records: [] }, meta: { authenticated: Boolean(ctx.session) } }];
  let ownerKey; let author = null;
  if (scope !== 'global' || action !== 'records.list') {
    if (!ctx.session) return action === 'records.list' ? emptyList : [401, { error: 'Conecte sua conta Discord para continuar.', code: 'unauthenticated' }];
    author = ctx.session.u.id;
  }
  if (scope === 'guild') {
    const guildId = ctx.session.g;
    if (!guildId) return action === 'records.list' ? emptyList : [400, { error: 'Selecione um servidor antes de configurar.', code: 'no_guild_selected' }];
    // Reconfere no Discord (com cache curto) se a conta ainda administra o servidor.
    let allowed;
    try { const { list } = await listGuilds(ctx); allowed = list.find((g) => g.id === guildId && g.canManage); }
    catch (e) { return [502, { error: discordErrorMessage(e) }]; }
    if (!allowed) return [403, { error: 'Você não tem mais permissão para administrar este servidor.', code: 'forbidden' }];
    ownerKey = `guild:${guildId}`;
  } else if (scope === 'user') ownerKey = `user:${author}`;
  else ownerKey = 'global';

  const db = readDb();
  const mine = (r) => r.collection === collection && r.owner === ownerKey;

  if (action === 'records.list') {
    const limit = Math.min(Math.max(Number(args.limit) || 100, 1), 500);
    // Mais recentes primeiro nos depoimentos; ordem de criação nas demais coleções.
    const records = db.records.filter(mine).map(publicRecord);
    return [200, { data: { records: (scope === 'global' ? records.reverse() : records).slice(0, limit) } }];
  }
  if (action === 'records.create') {
    if (!args.value || typeof args.value !== 'object' || Array.isArray(args.value)) return [400, { error: 'Dados obrigatórios.' }];
    const key = args.idempotency_key ? String(args.idempotency_key).slice(0, 200) : null;
    if (key) { const old = db.records.find((r) => mine(r) && r.idempotency_key === key); if (old) return [200, { data: publicRecord(old) }]; }
    if (db.records.filter((r) => r.owner === ownerKey).length >= MAX_RECORDS_PER_OWNER) return [409, { error: 'Limite de registros atingido.' }];
    const now = new Date().toISOString();
    const rec = { id: crypto.randomUUID(), collection, owner: ownerKey, author, value: args.value, idempotency_key: key, created_at: now };
    db.records.push(rec); writeDb();
    return [200, { data: publicRecord(rec) }];
  }
  const rec = db.records.find((r) => mine(r) && r.id === String(args.id || ''));
  if (!rec) return [404, { error: 'Registro não encontrado.' }];
  if (scope === 'global' && rec.author !== author) return [403, { error: 'Apenas o autor pode alterar este registro.' }];
  if (action === 'records.replace') {
    if (!args.value || typeof args.value !== 'object' || Array.isArray(args.value)) return [400, { error: 'Dados obrigatórios.' }];
    rec.value = args.value; rec.updated_at = new Date().toISOString(); writeDb();
    return [200, { data: publicRecord(rec) }];
  }
  db.records.splice(db.records.indexOf(rec), 1); writeDb();
  return [200, { data: { deleted: true } }];
}
function publicRecord(r) {
  return { id: r.id, collection: r.collection, value: r.value, idempotency_key: r.idempotency_key, created_at: r.created_at, updated_at: r.updated_at };
}

// ───────────────────────── Arquivos estáticos (somente a pasta /public) ─────────────────────────
let indexCache = null;
function indexPage() {
  if (!indexCache) {
    const raw = fs.readFileSync(path.join(__dirname, 'index.html'));
    indexCache = { raw, gzip: zlib.gzipSync(raw, { level: 6 }) };
  }
  return indexCache;
}
function serveIndex(req, res) {
  const page = indexPage();
  const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
  const body = gz ? page.gzip : page.raw;
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' };
  if (gz) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}
// ───────────────────────── Convite do bot (independente do login) ─────────────────────────
function handleInvite(url, res) {
  if (!CLIENT_ID) {
    return sendHtml(res, 503, `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Convite TENCHIKHO</title><body style="margin:0;background:#050008;color:#f3e8ff;font:16px system-ui;display:grid;min-height:100vh;place-items:center;padding:24px;box-sizing:border-box"><main style="max-width:520px;border:1px solid #9333ea;border-radius:22px;padding:26px;background:#10071d;box-shadow:0 0 40px #7e22ce44"><h1 style="color:#c084fc">Convite do TENCHIKHO</h1><p>O convite ainda não está configurado: falta a variável <b>DISCORD_CLIENT_ID</b> (Application ID do bot) no servidor.</p><p>Adicione-a nas variáveis de ambiente da hospedagem e publique novamente.</p><a href="/" style="color:#d8b4fe">Voltar ao site</a></main></body></html>`);
  }
  const params = new URLSearchParams({ client_id: CLIENT_ID, scope: BOT_SCOPES, permissions: INVITE_PERMISSIONS });
  const guildId = String(url.searchParams.get('guild_id') || '');
  if (/^\d{15,25}$/.test(guildId)) { params.set('guild_id', guildId); params.set('disable_guild_select', 'true'); }
  redirect(res, `${AUTHORIZE_URL}?${params.toString()}`);
}

// ───────────────────────── Login OAuth2 ─────────────────────────
function startLogin(res, next) {
  if (!loginReady()) return redirect(res, '/?discord_error=not_configured');
  const state = crypto.randomBytes(24).toString('base64url');
  addCookie(res, OAUTH_COOKIE, seal({ s: state, n: (next === '/news/admin' || next === '/nvb-recrutamento') ? next : undefined, exp: Date.now() + OAUTH_TTL_MS }, 'oauth'), { maxAgeMs: OAUTH_TTL_MS });
  const params = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, response_type: 'code', scope: OAUTH_SCOPES, state, prompt: 'none' });
  redirect(res, `${AUTHORIZE_URL}?${params.toString()}`);
}
async function finishLogin(ctx, url) {
  const { res, req } = ctx;
  const pending = unseal(parseCookies(req)[OAUTH_COOKIE], 'oauth');
  addCookie(res, OAUTH_COOKIE, '', { clear: true }); // o state só vale uma vez
  const fail = (code) => redirect(res, `/?discord_error=${code}`);

  if (!loginReady()) return fail('not_configured');
  if (url.searchParams.get('error')) return fail('authorization_denied');
  const code = url.searchParams.get('code'); const state = url.searchParams.get('state');
  if (!code || !state || !pending || !pending.exp || pending.exp < Date.now() || !safeEqual(state, pending.s)) return fail('invalid_state');

  let token;
  try {
    token = await discord('/oauth2/token', { method: 'POST', headers: FORM_HEADERS, body: form({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI }) });
  } catch (e) { console.error('[oauth] troca do código falhou:', e.message); return fail('token_exchange_failed'); }
  const granted = String(token.scope || '').split(/[ ,]+/);
  if (!granted.includes('identify') || !granted.includes('guilds')) return fail('missing_scope');

  let profile;
  try { profile = await discord('/users/@me', { token: token.access_token }); }
  catch (e) { console.error('[oauth] perfil falhou:', e.message); return fail('profile_failed'); }

  ctx.session = {
    u: { id: String(profile.id), username: profile.username, global_name: profile.global_name || null, avatar: profile.avatar || null, discriminator: profile.discriminator || '0' },
    at: token.access_token, rt: token.refresh_token, ea: Date.now() + (Number(token.expires_in) || 604800) * 1000, g: null
  };
  persistSession(ctx);
  redirect(res, (pending.n === '/news/admin' || pending.n === '/nvb-recrutamento') ? pending.n : '/?login=ok');
}

// ───────────────────────── Pix (copia e cola + QR Code) ─────────────────────────
// Configuração (variáveis do servidor): PIX_KEY, PIX_NAME, PIX_CITY (opcional), PIX_SUPPORT_URL (opcional, https).
const PIX_KEY = env('PIX_KEY');
const PIX_NAME = env('PIX_NAME');
const PIX_CITY = env('PIX_CITY') || 'BRASIL';
const PIX_SUPPORT_URL = /^https:\/\/[^\s"'<>]{1,500}$/i.test(env('PIX_SUPPORT_URL')) ? env('PIX_SUPPORT_URL') : '';
const PIX_ENABLED = /^[A-Za-z0-9@.+_-]{1,77}$/.test(PIX_KEY) && asciiUpper(PIX_NAME, 25).length > 0;
// Valores oficiais dos planos (o cliente não consegue alterar o valor).
const PLAN_PRICES = {
  premium: { monthly: '7.90', yearly: '75.84' },
  ultimate: { monthly: '14.90', yearly: '143.04' },
  infinity: { monthly: '24.90', yearly: '239.04' }
};
function asciiUpper(text, max) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, max).trim();
}
function crc16(str) { // CRC-16/CCITT-FALSE, exigido pelo BR Code do Pix
  let crc = 0xFFFF;
  for (const b of Buffer.from(str, 'utf8')) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
const tlv = (id, value) => id + String(value.length).padStart(2, '0') + value;
function buildPix({ key, name, city, amount, txid = '***' }) {
  let p = tlv('00', '01') + tlv('01', '11')
    + tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', key))
    + tlv('52', '0000') + tlv('53', '986') + tlv('54', amount) + tlv('58', 'BR')
    + tlv('59', name) + tlv('60', city) + tlv('62', tlv('05', txid)) + '6304';
  return p + crc16(p);
}

// QR Code (modo byte, correção M, versões 1 a 10 — suficiente para o Pix copia e cola).
const QR_M = { 1: [16, 10, 1, 16, 0, 0], 2: [28, 16, 1, 28, 0, 0], 3: [44, 26, 1, 44, 0, 0], 4: [64, 18, 2, 32, 0, 0], 5: [86, 24, 2, 43, 0, 0], 6: [108, 16, 4, 27, 0, 0], 7: [124, 18, 4, 31, 0, 0], 8: [154, 22, 2, 38, 2, 39], 9: [182, 22, 3, 36, 2, 37], 10: [216, 26, 4, 43, 1, 44] };
const QR_ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
const GF_EXP = new Array(512); const GF_LOG = new Array(256);
(function initGf() { let x = 1; for (let i = 0; i < 255; i++) { GF_EXP[i] = x; GF_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; } for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]; })();
const gfMul = (a, b) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);
function rsGenerator(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) { next[j] ^= poly[j]; next[j + 1] ^= gfMul(poly[j], GF_EXP[i]); }
    poly = next;
  }
  return poly;
}
function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen); const res = new Array(ecLen).fill(0);
  for (const b of data) { const f = b ^ res.shift(); res.push(0); for (let i = 0; i < ecLen; i++) res[i] ^= gfMul(gen[i + 1], f); }
  return res;
}
function qrPenalty(m, size) {
  let p = 0; let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (m[y][x]) dark++;
  for (let pass = 0; pass < 2; pass++) {
    const at = (a, b) => (pass === 0 ? m[a][b] : m[b][a]);
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b < size; b++) { if (at(a, b) === at(a, b - 1)) run++; else { if (run >= 5) p += run - 2; run = 1; } }
      if (run >= 5) p += run - 2;
      for (let b = 0; b + 10 < size; b++) {
        const s = []; for (let k = 0; k < 11; k++) s.push(at(a, b + k) ? 1 : 0);
        const j = s.join('');
        if (j === '10111010000' || j === '00001011101') p += 40;
      }
    }
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) if (m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
  p += Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size)) * 10;
  return p;
}
function qrEncode(text, forceMask) {
  const bytes = [...Buffer.from(String(text), 'utf8')];
  let ver = 0;
  for (let v = 1; v <= 10; v++) { if (4 + (v <= 9 ? 8 : 16) + 8 * bytes.length <= QR_M[v][0] * 8) { ver = v; break; } }
  if (!ver) return null;
  const [dataCw, ecLen, g1n, g1d, g2n, g2d] = QR_M[ver];
  const bits = []; const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(0b0100, 4); put(bytes.length, ver <= 9 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  const cap = dataCw * 8; put(0, Math.min(4, cap - bits.length)); while (bits.length % 8) bits.push(0);
  for (let pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
  const cw = []; for (let i = 0; i < bits.length; i += 8) { let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j]; cw.push(b); }
  const blocks = []; let pos = 0;
  for (let i = 0; i < g1n + g2n; i++) { const len = i < g1n ? g1d : g2d; blocks.push(cw.slice(pos, pos + len)); pos += len; }
  const ecs = blocks.map((b) => rsRemainder(b, ecLen));
  const all = [];
  for (let i = 0; i < Math.max(g1d, g2d); i++) for (const b of blocks) if (i < b.length) all.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of ecs) all.push(e[i]);

  const size = ver * 4 + 17;
  const grid = () => Array.from({ length: size }, () => new Array(size).fill(false));
  const mod = grid(); const fn = grid();
  const setF = (x, y, dark) => { mod[y][x] = dark; fn[y][x] = true; };
  for (let i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx; const y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy)); setF(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const ap = QR_ALIGN[ver];
  for (let i = 0; i < ap.length; i++) for (let j = 0; j < ap.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setF(ap[i] + dx, ap[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const drawFormat = (mask) => {
    const data = mask; let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((data << 10) | rem) ^ 0x5412; const bit = (i) => ((f >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) setF(8, i, bit(i));
    setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setF(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setF(8, size - 15 + i, bit(i));
    setF(8, size - 8, true);
  };
  drawFormat(0);
  if (ver >= 7) {
    let rem = ver; for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const v = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) { const b = ((v >>> i) & 1) !== 0; const a = size - 11 + (i % 3); const c = Math.floor(i / 3); setF(a, c, b); setF(c, a, b); }
  }
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j; const upward = ((right + 1) & 2) === 0; const y = upward ? size - 1 - vert : vert;
      if (!fn[y][x] && k < all.length * 8) { mod[y][x] = ((all[k >>> 3] >>> (7 - (k & 7))) & 1) !== 0; k++; }
    }
  }
  const masks = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => ((((x + y) % 2) + ((x * y) % 3)) % 2) === 0];
  const applyMask = (m) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && masks[m](x, y)) mod[y][x] = !mod[y][x]; };
  let best = 0; let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    applyMask(m); drawFormat(m);
    const score = qrPenalty(mod, size);
    if (score < bestScore) { bestScore = score; best = m; }
    applyMask(m); // desfaz
  }
  if (forceMask !== undefined) best = forceMask;
  applyMask(best); drawFormat(best);
  return { size, modules: mod, version: ver, mask: best };
}
function qrSvg(text) {
  const q = qrEncode(text); if (!q) return null;
  const n = q.size; const quiet = 4; const dim = n + quiet * 2; let d = '';
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) { if (q.modules[y][x]) { let x2 = x; while (x2 < n && q.modules[y][x2]) x2++; d += `M${x + quiet} ${y + quiet}h${x2 - x}v1h-${x2 - x}z`; x = x2; } else x++; }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
function pixFor(plan, period) {
  const amount = PLAN_PRICES[plan] && PLAN_PRICES[plan][period];
  if (!amount || !PIX_ENABLED) return null;
  const copiaCola = buildPix({ key: PIX_KEY, name: asciiUpper(PIX_NAME, 25), city: asciiUpper(PIX_CITY, 15) || 'BRASIL', amount });
  return {
    plan, period, amount, amountLabel: `R$ ${amount.replace('.', ',')}`,
    key: PIX_KEY, name: PIX_NAME, copiaCola, qrSvg: qrSvg(copiaCola), supportUrl: PIX_SUPPORT_URL || null
  };
}

// ───────────────────────── Roteamento ─────────────────────────
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

// ───────────────────────── Tenchikho News (portal em /news) ─────────────────────────
const { createNews } = require('./news/news.js');
const SITE_URL = (env('SITE_URL') || (() => { try { return new URL(REDIRECT_URI).origin; } catch { return 'https://tenchikho.site'; } })()).replace(/\/+$/, '');
const NEWS_ADMIN_IDS = new Set(env('NEWS_ADMIN_IDS').split(/[\s,;]+/).filter((x) => /^\d{15,25}$/.test(x)));
const news = createNews({
  parseCookies, addCookie, sendJson, DATA_DIR, SESSION_SECRET, BOT_TOKEN, SITE_URL,
  ADMIN_IDS: NEWS_ADMIN_IDS, DISCORD_API: API_BASE, CHANNEL_ID: /^\d{15,25}$/.test(env('NEWS_DISCORD_CHANNEL_ID')) ? env('NEWS_DISCORD_CHANNEL_ID') : ''
});

// ───────────────────────── Status real do bot (página Status) ─────────────────────────
const { createStatus } = require('./status.js');
const BOT_API_KEY = env('BOT_API_KEY');
const botStatus = createStatus({ BOT_API_KEY, BOT_TOKEN, getBotGuildIds, getBotProfile, sendJson });

// ───────────────────────── Bot do Discord (roda neste mesmo serviço; painel antigo em /bot/) ─────────────────────────
// Se o bot falhar ao carregar, o site continua no ar. BOT_DESLIGADO=1 desliga o bot aqui (use se ele rodar em outro lugar).
let bot = null; let botErro = null;
if (env('BOT_DESLIGADO') !== '1') {
  try {
    process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || BOT_TOKEN;
    process.env.CLIENT_ID = process.env.CLIENT_ID || CLIENT_ID;
    process.env.DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || CLIENT_SECRET;
    process.env.PUBLIC_URL = env('BOT_PUBLIC_URL') || `${SITE_URL}/bot`;
    process.env.DATA_DIR = process.env.DATA_DIR || DATA_DIR;
    bot = require('./bot.js');
  } catch (e) { botErro = e.message; console.error('[bot] não carregou:', e.message); }
} else { botErro = 'desligado (BOT_DESLIGADO=1)'; }
const botInfo = () => (bot ? { carregado: true, online: bot.client.isReady(), erro: bot.estadoBot.erro, tentativas: bot.estadoBot.tentativas } : { carregado: false, motivo: botErro });

async function route(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;
  const ctx = { req, res, session: loadSession(req), dirty: false };

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Se o token foi renovado durante a requisição, grava a sessão nova antes de enviar a resposta.
  const origWriteHead = res.writeHead.bind(res);
  res.writeHead = (...args) => { if (ctx.dirty && ctx.session) persistSession(ctx); return origWriteHead(...args); };

  // ── Tenchikho News ──
  if (p === '/news' || p.startsWith('/news/')) return news.handle(ctx, url);

  // ── Painel antigo do bot: removido. Só o diagnóstico continua. ──
  if (p === '/bot' || p.startsWith('/bot/')) {
    if (p === '/bot/health' && bot) { req.url = req.url.slice(4); return bot.app(req, res); }
    return redirect(res, '/');
  }

  // ── Status do bot (sinal de vida) ──
  if (p.startsWith('/api/bot/v1/')) return botStatus.handleBot(ctx, url);
  if (p === '/api/status' && req.method === 'GET') return sendJson(res, 200, await botStatus.publicStatus());

  // ── API ──
  if (p === '/health') {
    const missing = missingForLogin();
    return sendJson(res, 200, {
      ok: true, service: 'TENCHIKHO', oauthConfigured: missing.length === 0, missing,
      botInviteConfigured: Boolean(CLIENT_ID), botTokenConfigured: Boolean(BOT_TOKEN),
      newsAdminsConfigured: NEWS_ADMIN_IDS.size > 0, botApiKeyConfigured: BOT_API_KEY.length >= 24, botNoSite: botInfo(), newsDiscordChannelConfigured: Boolean(env('NEWS_DISCORD_CHANNEL_ID'))
    });
  }
  if (p === '/api/pix' && req.method === 'GET') {
    const pix = pixFor(String(url.searchParams.get('plan') || ''), String(url.searchParams.get('period') || ''));
    if (!PIX_ENABLED) return sendJson(res, 404, { error: 'O pagamento por Pix ainda não foi configurado.' });
    if (!pix) return sendJson(res, 400, { error: 'Plano ou período inválido.' });
    return sendJson(res, 200, { pix });
  }
  if (p === '/invite' && req.method === 'GET') return handleInvite(url, res);
  if (p === '/auth/discord' && req.method === 'GET') return startLogin(res, url.searchParams.get('next'));
  if (p === '/auth/discord/callback' && req.method === 'GET') return finishLogin(ctx, url);

  if (p === '/api/me' && req.method === 'GET') {
    const base = { oauthConfigured: loginReady(), missing: missingForLogin(), botConfigured: Boolean(BOT_TOKEN), botInviteConfigured: Boolean(CLIENT_ID), bot: await getBotProfile(), payLinks: PAY_LINKS, pixEnabled: PIX_ENABLED };
    if (!ctx.session) return sendJson(res, 200, { ...base, authenticated: false, error: parseCookies(req)[SESSION_COOKIE] ? 'session_expired' : null });
    const out = { ...base, authenticated: true, user: shapeUser(ctx.session.u), selectedGuildId: ctx.session.g || null, guilds: [], guildsError: null, botTokenState: null };
    try {
      const { list, botTokenState } = await listGuilds(ctx);
      out.guilds = list; out.botTokenState = botTokenState;
      if (out.selectedGuildId && !list.some((g) => g.id === out.selectedGuildId && g.canManage)) {
        ctx.session.g = null; ctx.dirty = true; out.selectedGuildId = null;
      }
    } catch (e) {
      if (e.status === 401) { destroySession(ctx); return sendJson(res, 200, { ...base, authenticated: false, error: 'session_expired' }); }
      console.error('[api/me] servidores:', e.message);
      out.guildsError = discordErrorMessage(e);
    }
    return sendJson(res, 200, out);
  }

  const detailMatch = p.match(/^\/api\/guilds\/(\d{15,25})$/);
  if (detailMatch && req.method === 'GET') {
    if (!ctx.session) return sendJson(res, 401, { error: 'Conecte sua conta Discord.', code: 'unauthenticated' });
    try {
      const r = await guildDetail(ctx, detailMatch[1]);
      return r.error ? sendJson(res, r.status, { error: r.error }) : sendJson(res, 200, { guild: r.guild });
    } catch (e) {
      console.error('[api/guilds] erro:', e.message);
      return sendJson(res, e.status === 401 ? 401 : 502, { error: discordErrorMessage(e) });
    }
  }

  if (p === '/api/guilds/select' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Origem não permitida.' });
    if (!ctx.session) return sendJson(res, 401, { error: 'Conecte sua conta Discord.', code: 'unauthenticated' });
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const wanted = body && body.guildId;
    if (wanted === null) { ctx.session.g = null; persistSession(ctx); return sendJson(res, 200, { ok: true, selectedGuildId: null }); }
    if (typeof wanted !== 'string' || !/^\d{15,25}$/.test(wanted)) return sendJson(res, 400, { error: 'Servidor inválido.' });
    try {
      const { list } = await listGuilds(ctx);
      const g = list.find((x) => x.id === wanted);
      if (!g) { return sendJson(res, 404, { error: 'Servidor não encontrado na sua conta.' }); }
      if (!g.canManage) { return sendJson(res, 403, { error: 'Você não tem permissão para administrar este servidor.' }); }
      ctx.session.g = wanted; persistSession(ctx);
      return sendJson(res, 200, { ok: true, selectedGuildId: wanted, guild: g });
    } catch (e) {
      console.error('[api/guilds/select] erro:', e.message);
      return sendJson(res, e.status === 401 ? 401 : 502, { error: discordErrorMessage(e) });
    }
  }

  // ── Tickets (página /tickets) ──
  const tk = p.match(/^\/api\/guilds\/(\d{15,25})\/tickets(?:\/([\w-]+))?$/);
  if (tk) {
    const valido = tk[2] ? req.method === 'DELETE' : (req.method === 'GET' || req.method === 'POST');
    if (!valido) return sendJson(res, 405, { error: 'Método não permitido.' });
    if (req.method !== 'GET' && !sameOrigin(req)) return sendJson(res, 403, { error: 'Origem não permitida.' });
    const ok = await guildaGerenciavel(ctx, tk[1]);
    if (ok.error) return sendJson(res, ok.status, { error: ok.error });
    let body = {};
    if (req.method === 'POST') {
      try { body = await readJsonBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    }
    const r = await bot.ponteSite.tickets(tk[1], req.method, tk[2], body && body.campos);
    return sendJson(res, r.status, r.corpo);
  }

  // ── Canais/cargos reais e cartão de boas-vindas (falam com o bot) ──
  const botRota = p.match(/^\/api\/guilds\/(\d{15,25})\/(recursos|cartao|cartao\/preview|cartao\/teste)$/);
  if (botRota) {
    const guildId = botRota[1]; const que = botRota[2];
    const metodoOk = (que === 'recursos' && req.method === 'GET') || (que === 'cartao' && (req.method === 'GET' || req.method === 'PUT')) || ((que === 'cartao/preview' || que === 'cartao/teste') && req.method === 'POST');
    if (!metodoOk) return sendJson(res, 405, { error: 'Método não permitido.' });
    if (req.method !== 'GET' && !sameOrigin(req)) return sendJson(res, 403, { error: 'Origem não permitida.' });
    const ok = await guildaGerenciavel(ctx, guildId);
    if (ok.error) return sendJson(res, ok.status, { error: ok.error });
    const ponte = bot.ponteSite;
    const tipo = new URL(req.url, 'http://x').searchParams.get('tipo') || 'entrada';
    if (que === 'recursos') {
      const r = ponte.recursos(guildId);
      return r ? sendJson(res, 200, r) : sendJson(res, 409, { error: 'O bot ainda não está neste servidor.' });
    }
    if (req.method === 'GET') return sendJson(res, 200, ponte.cartao(guildId, tipo));
    let body;
    try { body = await readJsonBody(req, 4 * 1024 * 1024); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    try {
      if (que === 'cartao') {
        const r = ponte.salvarCartao(guildId, body && body.campos, tipo);
        return r.ok ? sendJson(res, 200, { ok: true, ativa: r.ativa, canalId: r.canalId }) : sendJson(res, 400, { error: r.erro });
      }
      if (que === 'cartao/teste') {
        const t = await ponte.enviarTeste(guildId, ctx.session.u.id, body && body.campos, tipo);
        return t.ok ? sendJson(res, 200, { ok: true, canal: t.canal }) : sendJson(res, 400, { error: t.erro });
      }
      const r = await ponte.preview(guildId, ctx.session.u.id, body && body.campos, tipo);
      return r.ok ? sendJson(res, 200, { imagem: r.imagem }) : sendJson(res, 400, { error: r.erro });
    } catch (e) {
      console.error('[api/cartao] erro:', e.message);
      return sendJson(res, 500, { error: 'Não consegui processar o cartão: ' + e.message });
    }
  }

  if (p === '/api/logout' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Origem não permitida.' });
    if (ctx.session && CLIENT_ID && CLIENT_SECRET) {
      // Revoga o token no Discord (melhor esforço, não bloqueia a saída).
      discord('/oauth2/token/revoke', { method: 'POST', headers: FORM_HEADERS, body: form({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, token: ctx.session.at }) }).catch(() => {});
    }
    destroySession(ctx);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/actions' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Origem não permitida.' });
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const [status, payload] = await handleActions(ctx, body);
    // O que se salva em Funções chega no bot de verdade (canais, cargos, mensagens...).
    if (status === 200 && bot && bot.ponteSite && ctx.session && ctx.session.g && body
      && (body.action === 'records.create' || body.action === 'records.replace')
      && body.args && body.args.collection === 'comandos-config') {
      try { bot.ponteSite.aplicarConfigSite(ctx.session.g, body.args.value); }
      catch (e) { console.error('[ponte] não apliquei no bot:', e.message); }
    }
    return sendJson(res, status, payload);
  }

  // ── NVB — Gerenciamento de recrutamento (página e API; usa o mesmo banco do bot) ──
  if (p === '/nvb-recrutamento' || p.startsWith('/api/nvb-recrutamento/')) {
    const nvb = bot && bot.nvbRecrutamento;
    if (!nvb) return sendJson(res, 503, { error: 'O bot não está carregado neste serviço.' });
    if (await nvb.handleSite(ctx, url, { sendJson, sameOrigin })) return;
  }

  if (p === '/tickets' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    return res.end(fs.readFileSync(path.join(__dirname, 'tickets.html')));
  }

  if (p === '/cartao' && req.method === 'GET') {
    let html;
    try { html = fs.readFileSync(path.join(__dirname, 'cartao.html')); }
    catch { return sendJson(res, 404, { error: 'Página não encontrada.' }); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Cache-Control': 'no-cache' });
    return res.end(html);
  }

  // ── Arquivos e página ──
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Método não permitido.' });
  if (p.startsWith('/api/') || p.startsWith('/auth/')) return sendJson(res, 404, { error: 'Rota não encontrada.' });
  if (p === '/' || p === '/index.html') return serveIndex(req, res);

  // Assets públicos da identidade visual. Antes, o servidor retornava 404
  // para qualquer caminho com extensão, mesmo com os arquivos no projeto.
  const publicAssets = {
    '/favicon.png': ['favicon.png', 'image/png'],
    '/favicon.ico': ['favicon.ico', 'image/x-icon'],
    '/og-image.png': ['og-image.png', 'image/png'],
    '/assets/resources/loja.png': ['assets/resources/loja.png', 'image/png'],
    '/assets/resources/musica.png': ['assets/resources/musica.png', 'image/png'],
    '/assets/resources/niveis-xp.png': ['assets/resources/niveis-xp.png', 'image/png'],
    '/assets/resources/diversao-memes.png': ['assets/resources/diversao-memes.png', 'image/png'],
    '/assets/resources/ia.png': ['assets/resources/ia.png', 'image/png'],
    '/assets/resources/tickets.png': ['assets/resources/tickets.png', 'image/png'],
    '/assets/resources/boas-vindas.png': ['assets/resources/boas-vindas.png', 'image/png'],
    '/assets/resources/moderacao.png': ['assets/resources/moderacao.png', 'image/png'],
    '/assets/resources/news-logo.png': ['assets/resources/news-logo.png', 'image/png'],
    '/assets/resources/recrutamento.png': ['assets/resources/recrutamento.png', 'image/png'],
    '/assets/resources/news-gato.jpg': ['assets/resources/news-gato.jpg', 'image/jpeg'],
    '/tk-lang-v1.js': ['assets/tk-lang-v1.js', 'application/javascript; charset=utf-8']
  };
  if (Object.prototype.hasOwnProperty.call(publicAssets, p)) {
    const [filename, contentType] = publicAssets[p];
    let data;
    try { data = fs.readFileSync(path.join(__dirname, filename)); }
    catch { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado.'); }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': 'public, max-age=86400'
    });
    return res.end(req.method === 'HEAD' ? undefined : data);
  }
  if (path.extname(p)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Não encontrado.'); }
  return serveIndex(req, res); // o site troca de página internamente
}

function createServer() {
  return http.createServer((req, res) => {
    route(req, res).catch((e) => {
      console.error('[erro]', e && e.stack ? e.stack : e);
      if (!res.headersSent) sendJson(res, 500, { error: 'Erro interno do servidor.' });
      else res.end();
    });
  });
}

if (require.main === module) {
  const missing = missingForLogin();
  if (missing.length) console.warn(`[aviso] Login Discord desativado. Falta configurar: ${missing.join(', ')}`);
  if (!BOT_TOKEN) console.warn('[aviso] DISCORD_BOT_TOKEN ausente: não dá para saber em quais servidores o bot está nem listar canais/cargos.');
  news.start();
  setInterval(() => { if (bot && bot.client.isReady()) botStatus.beat({ version: '2.0.0', ping: bot.client.ws.ping, uptimeSeconds: Math.floor(process.uptime()) }); }, 20000).unref();
  createServer().listen(PORT, () => console.log(`TENCHIKHO online na porta ${PORT}`));
}

module.exports = { createServer, news, _internals: { crc16, buildPix, qrEncode, qrSvg, asciiUpper } };

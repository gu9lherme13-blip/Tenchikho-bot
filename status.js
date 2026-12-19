'use strict';
/*
 * Status real do bot (página "Status & Novidades" do site).
 * O bot envia um "sinal de vida" (POST /api/bot/v1/heartbeat) e o site mostra só isso:
 * online/offline, ping, tempo ativo, versão. Os servidores vêm do próprio Discord.
 * Sem sinal do bot, o site mostra "Aguardando o primeiro sinal" / "Indisponível" — nunca números inventados.
 */
const crypto = require('crypto');

function createStatus({ BOT_API_KEY, BOT_TOKEN, getBotGuildIds, getBotProfile, sendJson }) {
  const st = { lastSeen: 0, version: '', ping: null, uptimeSeconds: null };
  const online = () => st.lastSeen && Date.now() - st.lastSeen < 150000;
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.floor(Number(v)) : null);

  async function publicStatus() {
    const bot = await getBotGuildIds().catch(() => ({ set: null }));
    const profile = await getBotProfile().catch(() => null);
    const on = online();
    return {
      online: on ? true : (st.lastSeen ? false : null), heartbeatAt: st.lastSeen || null, pingMs: on ? st.ping : null, uptimeSeconds: on ? st.uptimeSeconds : null,
      version: st.version || null, guildCount: bot.set ? bot.set.size : null, tokenConfigured: Boolean(BOT_TOKEN), botName: (profile && profile.name) || null
    };
  }
  function authOk(req) {
    const h = String(req.headers.authorization || ''); const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    const a = crypto.createHash('sha256').update(tok).digest(); const b = crypto.createHash('sha256').update(BOT_API_KEY).digest();
    return crypto.timingSafeEqual(a, b);
  }
  async function handleBot(ctx, url) {
    const { req, res } = ctx;
    if (!BOT_API_KEY || BOT_API_KEY.length < 24) return sendJson(res, 503, { error: 'BOT_API_KEY não configurada no servidor.' });
    if (!authOk(req)) return sendJson(res, 401, { error: 'Chave inválida.' });
    if (url.pathname !== '/api/bot/v1/heartbeat' || req.method !== 'POST') return sendJson(res, 404, { error: 'Rota não encontrada.' });
    const body = await new Promise((resolve) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > 4096) { req.destroy(); return; } chunks.push(c); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve(null); } });
      req.on('error', () => resolve(null));
    });
    if (!body || typeof body !== 'object') return sendJson(res, 400, { error: 'JSON inválido.' });
    st.lastSeen = Date.now(); st.version = String(body.version || '').replace(/[^\w.\-+]/g, '').slice(0, 40); st.ping = num(body.ping); st.uptimeSeconds = num(body.uptimeSeconds);
    return sendJson(res, 200, { ok: true, serverTime: Date.now() });
  }
  function beat(d) { st.lastSeen = Date.now(); st.version = String(d.version || st.version || ''); st.ping = num(d.ping); st.uptimeSeconds = num(d.uptimeSeconds); }
  return { publicStatus, handleBot, beat };
}
module.exports = { createStatus };

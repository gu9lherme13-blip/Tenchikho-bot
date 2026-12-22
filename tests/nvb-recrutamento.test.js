'use strict';
// Teste do recrutamento NVB com um Discord simulado: node tests/nvb-recrutamento.test.js
const Module = require('module'); const fs = require('fs'); const os = require('os'); const path = require('path'); const { Readable } = require('stream'); const assert = require('assert');

// ── discord.js falso (construtores "encadeáveis" que só gravam as chamadas) ──
function Chain() {
  const t = { calls: [] };
  const p = new Proxy(t, { get(o, k) { if (k === 'then') return undefined; if (k === 'toJSON') return () => o.calls; if (typeof k === 'symbol' || k in o) return o[k]; return (...a) => { o.calls.push([k, a]); return p; }; } });
  return p;
}
const fakeDiscord = {
  ActionRowBuilder: Chain, ButtonBuilder: Chain, EmbedBuilder: Chain, ModalBuilder: Chain, TextInputBuilder: Chain,
  ButtonStyle: { Primary: 1, Secondary: 2, Success: 3, Danger: 4 }, TextInputStyle: { Short: 1, Paragraph: 2 },
  ChannelType: { GuildText: 0, GuildVoice: 2, GuildCategory: 4 },
  PermissionFlagsBits: { Administrator: 8n, ViewChannel: 1n, SendMessages: 2n, ReadMessageHistory: 4n, AttachFiles: 8n << 4n, EmbedLinks: 1n << 7n, ManageMessages: 1n << 8n, ManageChannels: 1n << 9n },
};
const origLoad = Module._load;
Module._load = function (req, ...r) { return req === 'discord.js' ? fakeDiscord : origLoad.call(this, req, ...r); };
const nvb = require('../nvbrecrutamento.js');

// ── mundo falso ──
const ID = n => String(100000000000000000n + BigInt(n));
const P = ID(1), C = ID(2), R_REC = ID(11), R_ADMP = ID(12), R_APR = ID(13);
const U = { cand: ID(21), rec: ID(22), apr: ID(23), intruso: ID(24), rec2: ID(25), cand2: ID(26) };
let nid = 1000;
const txt = o => JSON.stringify(o, (k, v) => typeof v === 'bigint' ? String(v) : v);
function mkGuild(id, nome) {
  const g = { id, name: nome, channels: { cache: new Map() }, roles: { cache: new Map(), everyone: { id } }, members: { cache: new Map() } };
  g.roles.cache.set(id, { id, managed: false, name: '@everyone' });
  g.channels.fetch = async i => g.channels.cache.get(i) || null;
  g.members.fetch = async i => g.members.cache.get(i) || null;
  g.channels.create = async o => addCanal(g, 'c' + (++nid), o.name, o.type, o);
  return g;
}
function addCanal(g, idc, name, type = 0, opts = {}) {
  const id = idc.startsWith('c') ? ID(Number(idc.slice(1))) : idc;
  const ch = { id, name, type, guild: g, opts, msgs: new Map(), sent: [], deleted: false,
    isTextBased: () => type === 0, isThread: () => false,
    async send(p) { const m = { id: ID(++nid), p, async edit(n) { this.p = n; return this; } }; ch.msgs.set(m.id, m); ch.sent.push(m); return m; },
    messages: { fetch: async i => ch.msgs.get(i) || null },
    async delete() { ch.deleted = true; g.channels.cache.delete(id); } };
  g.channels.cache.set(id, ch); return ch;
}
function addMembro(g, id, nome, roles = [], admin = false) {
  const m = { id, displayName: nome, user: { username: nome.toLowerCase() }, guild: g, roles: { cache: new Map(roles.map(r => [r, 1])) }, permissions: { has: () => admin } };
  m.roles.cache.has = k => roles.includes(k); g.members.cache.set(id, m); return m;
}
const gP = mkGuild(P, 'NVB Principal'), gC = mkGuild(C, 'NVB Central');
[R_REC, R_ADMP].forEach(r => gP.roles.cache.set(r, { id: r, name: 'r' + r })); gC.roles.cache.set(R_APR, { id: R_APR, name: 'apr' });
const chRegistros = addCanal(gP, ID(31), 'registros'), chFichas = addCanal(gC, ID(32), 'fichas'), chPainel = addCanal(gP, ID(33), 'inscricao');
addMembro(gP, U.cand, 'Cand'); addMembro(gP, U.cand2, 'Cand2'); addMembro(gP, U.rec, 'Recrutadora', [R_REC]); addMembro(gP, U.rec2, 'Recrutador2', [R_REC]);
addMembro(gP, U.intruso, 'Intruso'); addMembro(gC, U.intruso, 'Intruso'); addMembro(gC, U.apr, 'AdminAprovador', [R_APR]); addMembro(gP, U.apr, 'AdminAprovador');
const client = { guilds: { cache: new Map([[P, gP], [C, gC]]) }, user: { id: ID(99) }, once() {}, isReady: () => true };
client.guilds.cache.values = Map.prototype.values.bind(client.guilds.cache);

// ── interações falsas ──
function inter(tipo, customId, userId, guild, canal, campos = {}) {
  const out = []; const g = guild; const mem = g.members.cache.get(userId);
  const i = { customId, user: { id: userId, username: (mem?.displayName || 'x').toLowerCase() }, member: mem, guild: g, channelId: canal?.id, deferred: false, replied: false, out,
    isButton: () => tipo === 'b', isModalSubmit: () => tipo === 'm', isChatInputCommand: () => false,
    fields: { getTextInputValue: k => { if (!(k in campos)) throw new Error('campo ausente ' + k); return campos[k]; } },
    async reply(p) { i.replied = true; out.push(['reply', p]); }, async deferReply() { i.deferred = true; out.push(['defer']); },
    async editReply(p) { out.push(['edit', p]); }, async followUp(p) { out.push(['follow', p]); }, async deferUpdate() { i.deferred = true; out.push(['deferUpdate']); },
    async showModal(m) { out.push(['modal', m]); } };
  i.texto = () => out.map(o => (o[1] && o[1].content) || '').join(' | ');
  i.mostrouModal = () => out.some(o => o[0] === 'modal');
  return i;
}
const clicar = async (cid, u, g, canal) => { const i = inter('b', cid, u, g, canal); await nvb.tratar(i); return i; };
const enviarModal = async (cid, u, g, canal, campos) => { const i = inter('m', cid, u, g, canal, campos); await nvb.tratar(i); return i; };

// ── site falso ──
async function site(metodo, url, userId, corpo) {
  const u = new URL(url, 'http://x'); let status = null, body = null, raw = null, head = null;
  const req = corpo ? Object.assign(Readable.from([Buffer.from(JSON.stringify(corpo))]), { method: metodo, headers: {} }) : { method: metodo, headers: {}, on() {} };
  const res = { writeHead(s, h) { status = s; head = h; }, end(b) { raw = String(b); } };
  const ctx = { req, res, session: userId ? { u: { id: userId, username: 'x', global_name: 'Fulano' } } : null };
  const h = { sendJson: (r, s, b) => { status = s; body = b; }, sameOrigin: () => true };
  const tratou = await nvb.handleSite(ctx, u, h);
  return { tratou, status, body, raw, head };
}

const FICHA = { nome: 'Maria Souza', idade: '17', roblox: 'Maria_123', disponibilidade: 'Noites e fins de semana', experiencia: 'Nenhuma' };
let ok = 0; const t = (nome, cond) => { assert.ok(cond, 'FALHOU: ' + nome); ok++; console.log('  ✔', nome); };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nvb-')); nvb.init(client, { DATA_DIR: dir });
  const db = () => nvb._teste.db;
  nvb._teste.mutar(d => Object.assign(d.config, { principalGuildId: P, centralGuildId: C, canalFichasId: chFichas.id, canalRegistrosId: chRegistros.id, cargosRecrutadores: [R_REC], cargosAdminPrincipal: [R_ADMP], cargosAprovadores: [R_APR] }));
  console.log('Fluxo da inscrição');
  let i = await clicar('nvbrec:iniciar', U.cand, gP, chPainel);
  t('botão abre o formulário', i.mostrouModal());
  i = await enviarModal('nvbrec:m1', U.cand, gP, chPainel, { ...FICHA, roblox: 'nick inválido!' });
  t('Roblox inválido é recusado', /Roblox inválido/.test(i.texto()) && Object.keys(db().inscricoes).length === 0);
  i = await enviarModal('nvbrec:m1', U.cand, gP, chPainel, FICHA);
  t('parte 1 cria a inscrição NVB-0001 (rascunho)', db().inscricoes['NVB-0001']?.status === 'preenchendo');
  await enviarModal('nvbrec:m1', U.cand, gP, chPainel, { ...FICHA, nome: 'Maria S. Souza' });
  t('reenviar a parte 1 NÃO duplica', Object.keys(db().inscricoes).length === 1 && db().inscricoes['NVB-0001'].candidato.nome === 'Maria S. Souza');
  i = await clicar('nvbrec:cont:NVB-0001', U.intruso, gP, chPainel);
  t('outra pessoa não continua a inscrição alheia', !i.mostrouModal());
  i = await clicar('nvbrec:cont:NVB-0001', U.cand, gP, chPainel);
  t('candidato continua (parte 2)', i.mostrouModal());
  i = await enviarModal('nvbrec:m2:NVB-0001', U.cand, gP, chPainel, { motivo: 'curto' });
  t('motivo muito curto é recusado', /mínimo 10/.test(i.texto()));
  i = await enviarModal('nvbrec:m2:NVB-0001', U.cand, gP, chPainel, { motivo: 'Quero fazer parte da família NVB e jogar em equipe.' });
  let app = db().inscricoes['NVB-0001'];
  t('canal privado criado e inscrição em atendimento', app.status === 'em_atendimento' && app.canalId && gP.channels.cache.has(app.canalId));
  const canal = gP.channels.cache.get(app.canalId);
  const ow = canal.opts.permissionOverwrites;
  t('canal: @everyone sem acesso; candidato, recrutadores e bot com acesso', ow.some(o => o.id === P && o.deny.length) && ow.some(o => o.id === U.cand) && ow.some(o => o.id === R_REC) && ow.some(o => o.id === R_ADMP) && ow.some(o => o.id === client.user.id));
  t('painel de controle publicado no canal', canal.sent.some(m => txt(m.p).includes('ASSUMIR') && txt(m.p).includes('ENVIAR FICHA')));
  i = await clicar('nvbrec:iniciar', U.cand, gP, chPainel);
  t('quem já tem atendimento não abre outra inscrição', !i.mostrouModal() && /atendimento aberto/.test(i.texto()));

  console.log('Atendimento e permissões');
  i = await clicar('nvbrec:assumir:NVB-0001', U.intruso, gP, canal); t('não-recrutador NÃO assume', /Somente recrutadores/.test(i.texto()) && !db().inscricoes['NVB-0001'].recrutador);
  i = await clicar('nvbrec:assumir:NVB-0001', U.cand, gP, canal); t('candidato NÃO assume a própria ficha', !db().inscricoes['NVB-0001'].recrutador);
  i = await clicar('nvbrec:assumir:NVB-0001', U.rec, gP, canal); t('recrutador autorizado assume (nome e ID gravados)', db().inscricoes['NVB-0001'].recrutador.id === U.rec && db().inscricoes['NVB-0001'].recrutador.nome === 'Recrutadora');
  i = await clicar('nvbrec:assumir:NVB-0001', U.rec2, gP, canal); t('segundo recrutador não rouba o atendimento', /Já foi assumido/.test(i.texto()) && db().inscricoes['NVB-0001'].recrutador.id === U.rec);
  i = await clicar('nvbrec:desassumir:NVB-0001', U.rec2, gP, canal); t('outro recrutador não desassume', db().inscricoes['NVB-0001'].recrutador?.id === U.rec);
  i = await clicar('nvbrec:reescrever:NVB-0001', U.rec2, gP, canal); t('recrutador não responsável não reescreve', !i.mostrouModal());
  i = await clicar('nvbrec:reescrever:NVB-0001', U.rec, gP, canal); t('responsável reescreve', i.mostrouModal());
  await enviarModal('nvbrec:mre:NVB-0001', U.rec, gP, canal, { ...FICHA, nome: 'Maria Souza', idade: '18' });
  const hist = db().inscricoes['NVB-0001'].historico.map(h => h.acao + ' ' + h.detalhe).join('\n');
  t('REESCREVER grava quem mudou o quê (antes → depois)', /modificou a ficha Idade: "17" → "18"/.test(hist) && /Nome: "Maria S. Souza" → "Maria Souza"/.test(hist));
  await enviarModal('nvbrec:mobs:NVB-0001', U.cand, gP, canal, { motivo: 'Tentando alterar sem ser recrutador', observacoes: 'x' });
  t('candidato não altera a ficha via modal forjado', db().inscricoes['NVB-0001'].observacoes === '');
  await enviarModal('nvbrec:mobs:NVB-0001', U.rec, gP, canal, { motivo: 'Quero fazer parte da família NVB e jogar em equipe.', observacoes: 'Educada, boa comunicação.' });
  t('observações do recrutador salvas', db().inscricoes['NVB-0001'].observacoes === 'Educada, boa comunicação.');
  await clicar('nvbrec:desassumir:NVB-0001', U.rec, gP, canal); t('desassumir libera o atendimento', db().inscricoes['NVB-0001'].recrutador === null);
  i = await clicar('nvbrec:enviar:NVB-0001', U.rec, gP, canal); t('não envia ficha sem recrutador responsável', /não é recrutador|Somente o recrutador|Assuma/.test(i.texto()) && db().inscricoes['NVB-0001'].status === 'em_atendimento');
  await clicar('nvbrec:assumir:NVB-0001', U.rec, gP, canal);
  i = await clicar('nvbrec:enviar:NVB-0001', U.rec2, gP, canal); t('só o responsável envia a ficha', db().inscricoes['NVB-0001'].status === 'em_atendimento');
  i = await clicar('nvbrec:enviar:NVB-0001', U.rec, gP, canal);
  app = db().inscricoes['NVB-0001'];
  t('ENVIAR FICHA → pendente + mensagem na central', app.status === 'pendente' && app.centralMsgId && chFichas.sent.length === 1);
  const cm = txt(chFichas.sent[0].p); t('ficha na central tem dados, recrutador, histórico e botões', cm.includes('Maria Souza') && cm.includes(U.rec) && cm.includes('Histórico') && cm.includes('APROVAR') && cm.includes('RECUSAR') && cm.includes('CONSULTAR'));
  i = await clicar('nvbrec:enviar:NVB-0001', U.rec, gP, canal); t('duplo envio é bloqueado', chFichas.sent.length === 1);
  i = await clicar('nvbrec:reescrever:NVB-0001', U.rec, gP, canal); t('após enviar, a ficha fica travada para edição', !i.mostrouModal());
  await enviarModal('nvbrec:mre:NVB-0001', U.rec, gP, canal, { ...FICHA, nome: 'Hack' }); t('modal forjado após envio não altera', db().inscricoes['NVB-0001'].candidato.nome === 'Maria Souza');

  console.log('Central administrativa');
  i = await clicar('nvbrec:aprovar:NVB-0001', U.intruso, gC, chFichas); t('sem cargo administrativo NÃO aprova', /cargos administrativos/.test(i.texto()) && db().inscricoes['NVB-0001'].status === 'pendente');
  i = await clicar('nvbrec:aprovar:NVB-0001', U.rec, gP, chFichas); t('botão da central fora do servidor da central é recusado', db().inscricoes['NVB-0001'].status === 'pendente');
  i = await clicar('nvbrec:consultar:NVB-0001', U.apr, gC, chFichas); t('CONSULTAR FICHA mostra ficha + histórico', i.out.some(o => o[0] === 'reply' && txt(o[1]).includes('Histórico completo')));
  i = await clicar('nvbrec:aprovar:NVB-0001', U.apr, gC, chFichas);
  app = db().inscricoes['NVB-0001'];
  t('aprovação grava ID e nome do administrador', app.status === 'aprovada' && app.admin.id === U.apr && app.admin.nome === 'AdminAprovador' && app.decididaEm);
  const reg = txt(chRegistros.sent[0]?.p || {});
  t('registro oficial publicado no principal (recrutador, admin, roblox, idade)', chRegistros.sent.length === 1 && app.registroPublicado && reg.includes(U.rec) && reg.includes(U.apr) && reg.includes('Maria_123') && reg.includes('18'));
  t('botões da central desativados após decidir', txt(chFichas.sent[0].p).includes('"setDisabled",[true]'));
  i = await clicar('nvbrec:aprovar:NVB-0001', U.apr, gC, chFichas); t('decisão duplicada é bloqueada', chRegistros.sent.length === 1 && /já está/.test(i.texto()));
  i = await clicar('nvbrec:recusar:NVB-0001', U.apr, gC, chFichas); t('não dá para recusar o que já foi aprovado', !i.mostrouModal());
  i = await clicar('nvbrec:iniciar', U.cand, gP, chPainel); t('aprovado não se inscreve de novo', !i.mostrouModal() && /já foi aprovado/.test(i.texto()));

  console.log('Recusa');
  await enviarModal('nvbrec:m1', U.cand2, gP, chPainel, { ...FICHA, nome: 'João Lima', roblox: 'Joao_9' });
  await enviarModal('nvbrec:m2:NVB-0002', U.cand2, gP, chPainel, { motivo: 'Gosto muito de vampiros e de jogar em equipe.' });
  const canal2 = gP.channels.cache.get(db().inscricoes['NVB-0002'].canalId);
  await clicar('nvbrec:assumir:NVB-0002', U.rec2, gP, canal2); await clicar('nvbrec:enviar:NVB-0002', U.rec2, gP, canal2);
  i = await clicar('nvbrec:recusar:NVB-0002', U.apr, gC, chFichas); t('RECUSAR abre pedido de motivo', i.mostrouModal());
  await enviarModal('nvbrec:mrec:NVB-0002', U.intruso, gC, chFichas, { motivo: 'x' }); t('intruso não recusa via modal forjado', db().inscricoes['NVB-0002'].status === 'pendente');
  await enviarModal('nvbrec:mrec:NVB-0002', U.apr, gC, chFichas, { motivo: 'Perfil incompatível' });
  app = db().inscricoes['NVB-0002']; t('recusa registrada com admin e motivo', app.status === 'recusada' && app.admin.id === U.apr && app.motivoRecusa === 'Perfil incompatível');
  t('recusa NÃO aparece como entrada oficial no principal', chRegistros.sent.length === 1);

  console.log('Exclusão e correção');
  await enviarModal('nvbrec:m1', U.intruso, gP, chPainel, { ...FICHA, nome: 'Teste Exc', roblox: 'Exc_1' });
  await enviarModal('nvbrec:m2:NVB-0003', U.intruso, gP, chPainel, { motivo: 'Motivo longo o bastante para valer.' });
  const canal3 = gP.channels.cache.get(db().inscricoes['NVB-0003'].canalId);
  i = await clicar('nvbrec:excluir:NVB-0003', U.intruso, gP, canal3); t('candidato não exclui', !/Confirmar/.test(txt(i.out)));
  await clicar('nvbrec:assumir:NVB-0003', U.rec, gP, canal3);
  await clicar('nvbrec:enviar:NVB-0003', U.rec, gP, canal3);
  await clicar('nvbrec:correcao:NVB-0003', U.apr, gC, chFichas); t('admin devolve para correção (procedimento autorizado)', db().inscricoes['NVB-0003'].status === 'em_atendimento');
  i = await clicar('nvbrec:excluir:NVB-0003', U.rec, gP, canal3); t('responsável pede exclusão (confirmação)', /Confirmar/.test(txt(i.out)) || i.out.some(o => o[0] === 'reply'));
  await clicar('nvbrec:excluirok:NVB-0003', U.rec, gP, canal3);
  t('EXCLUIR encerra o atendimento e remove o canal', db().inscricoes['NVB-0003'].status === 'excluida' && canal3.deleted);

  console.log('Site (API)');
  let r = await site('GET', '/api/nvb-recrutamento/inscricoes', null); t('sem login → 401', r.status === 401);
  r = await site('GET', '/api/nvb-recrutamento/inscricoes', U.intruso); t('usuário sem permissão → 403', r.status === 403);
  r = await site('GET', '/api/nvb-recrutamento/inscricoes', U.apr);
  t('indicadores reais: total 3, aprovados 1, recusados 1, pendentes 0', r.status === 200 && r.body.stats.total === 3 && r.body.stats.aprovados === 1 && r.body.stats.recusados === 1 && r.body.stats.pendentes === 0);
  r = await site('GET', '/api/nvb-recrutamento/inscricoes?status=aprovada', U.rec); t('recrutador filtra por status', r.body.total === 1 && r.body.itens[0].id === 'NVB-0001');
  r = await site('GET', '/api/nvb-recrutamento/inscricoes?busca=joao', U.apr); t('busca por nome/roblox/usuário', r.body.total === 1 && r.body.itens[0].id === 'NVB-0002');
  r = await site('GET', '/api/nvb-recrutamento/inscricoes?busca=' + U.cand, U.apr); t('busca por ID do Discord', r.body.total === 1);
  r = await site('GET', `/api/nvb-recrutamento/inscricoes?recrutador=${U.rec2}`, U.apr); t('filtro por recrutador', r.body.itens.every(x => x.recrutador.id === U.rec2) && r.body.total >= 1);
  r = await site('GET', `/api/nvb-recrutamento/inscricoes?admin=${U.apr}`, U.apr); t('filtro por administrador', r.body.total === 2);
  const hoje = new Date().toISOString().slice(0, 10);
  r = await site('GET', `/api/nvb-recrutamento/inscricoes?de=${hoje}&ate=${hoje}`, U.apr); t('filtro por período', r.body.total === 3);
  r = await site('GET', '/api/nvb-recrutamento/inscricoes?de=2000-01-01&ate=2000-01-02', U.apr); t('período sem resultados', r.body.total === 0);
  r = await site('GET', '/api/nvb-recrutamento/inscricoes/NVB-0001', U.apr); t('ficha completa + histórico de quem modificou', r.body.historico.some(h => /Idade/.test(h.detalhe) && h.porId === U.rec) && r.body.candidato.motivo);
  r = await site('GET', '/api/nvb-recrutamento/exportar?formato=csv', U.apr); t('exporta CSV com as 12 colunas', r.raw.includes('ID da inscrição') && r.raw.includes('Observações') && r.raw.includes('NVB-0001') && /text\/csv/.test(r.head['Content-Type']));
  nvb._teste.mutar(d => { d.inscricoes['NVB-0002'].observacoes = '=HYPERLINK("x")'; });
  r = await site('GET', '/api/nvb-recrutamento/exportar?formato=csv', U.apr); t('CSV protegido contra injeção de fórmula', r.raw.includes(`"'=HYPERLINK`));
  r = await site('PUT', '/api/nvb-recrutamento/config', U.rec, {}); t('recrutador comum não altera a configuração', r.status === 403);
  r = await site('PUT', '/api/nvb-recrutamento/config', U.apr, { principalGuildId: P, centralGuildId: P }); t('configuração inválida é recusada', r.status === 400);
  r = await site('PUT', '/api/nvb-recrutamento/config', U.apr, { principalGuildId: P, centralGuildId: C, canalFichasId: chFichas.id, canalRegistrosId: chRegistros.id, cargosRecrutadores: [R_REC], cargosAdminPrincipal: [R_ADMP], cargosAprovadores: [R_APR] }); t('admin salva configuração válida', r.status === 200 && r.body.faltando.length === 0);
  r = await site('POST', '/api/nvb-recrutamento/painel', U.apr, { canalId: chPainel.id }); t('admin publica o painel de inscrição', r.status === 200 && chPainel.sent.some(m => txt(m.p).includes('Fazer inscrição')));
  r = await site('GET', '/nvb-recrutamento', U.apr); t('página do gerenciamento é servida', r.tratou && r.status === 200);

  console.log('Persistência e recuperação');
  const antes = JSON.stringify(db().inscricoes);
  nvb.init(client, { DATA_DIR: dir });
  t('reiniciar o bot mantém todas as inscrições', JSON.stringify(db().inscricoes) === antes);
  fs.writeFileSync(path.join(dir, 'nvb-recrutamento.json'), '{corrompido');
  nvb.init(client, { DATA_DIR: dir });
  t('arquivo corrompido: recupera da cópia de segurança', Object.keys(db().inscricoes).length === 3);
  nvb._teste.mutar(d => { d.inscricoes['NVB-0001'].registroPublicado = false; });
  const n = chRegistros.sent.length; await nvb._teste.reconciliar();
  t('registro oficial que falhou é republicado após reinício', chRegistros.sent.length === n + 1 && db().inscricoes['NVB-0001'].registroPublicado);
  console.log(`\n${ok} verificações passaram ✔`);
  process.exit(0);
})().catch(e => { console.error('\n✖', e.message); console.error(e.stack.split('\n').slice(0, 4).join('\n')); process.exit(1); });

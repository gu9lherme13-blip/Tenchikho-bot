'use strict';
/**
 * NVB — Sistema de recrutamento (bot + site).
 *  - Banco permanente em JSON (DATA_DIR/nvb-recrutamento.json), gravação atômica + cópia .bak.
 *  - O bot e o site usam EXATAMENTE os mesmos registros (este módulo é carregado uma única vez).
 *  - Botões usam customId fixo "nvbrec:acao:ID": continuam funcionando depois que o bot reinicia.
 */
const fs = require('fs');
const path = require('path');
const {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  ModalBuilder, PermissionFlagsBits, TextInputBuilder, TextInputStyle,
} = require('discord.js');

const P = 'nvbrec';
const EFEMERA = 64;
const ID_RE = /^\d{15,25}$/;
const ATIVOS = ['preenchendo', 'em_atendimento', 'pendente'];
const ROTULO = {
  preenchendo: 'Preenchendo', em_atendimento: 'Em atendimento', pendente: 'Aguardando autorização',
  aprovada: 'Aprovada', recusada: 'Recusada', excluida: 'Excluída',
};
const COR = { roxo: 0x7c3aed, verde: 0x22c55e, vermelho: 0xef4444, amarelo: 0xf59e0b, cinza: 0x64748b };

let client = null;
let DB_FILE = '';
let db = null;
let timer = null;
const criando = new Set(); // trava contra duplo clique na criação do canal

class Recusa extends Error {} // recusa "normal" (mensagem para o usuário, desfaz a alteração)
const log = (...a) => console.log('[nvb-recrutamento]', ...a);

// ───────────────────────── Banco de dados ─────────────────────────
function bancoVazio() {
  return {
    versao: 1, seq: 0,
    config: {
      principalGuildId: '', centralGuildId: '', categoriaAtendimentoId: '',
      cargosRecrutadores: [], cargosAdminPrincipal: [],
      canalFichasId: '', cargosAprovadores: [], canalRegistrosId: '', prefixoApelido: '『MEMBRO』NVB_',
      painel: { canalId: '', msgId: '' },
    },
    inscricoes: {}, auditoria: [],
  };
}
function lerArquivo(f) { return JSON.parse(fs.readFileSync(f, 'utf8')); }
function carregar() {
  if (!fs.existsSync(DB_FILE) && !fs.existsSync(DB_FILE + '.bak')) return bancoVazio();
  let dados;
  try { dados = lerArquivo(DB_FILE); } catch (e1) {
    log('arquivo principal ilegível, tentando a cópia de segurança:', e1.message);
    try { dados = lerArquivo(DB_FILE + '.bak'); } catch (e2) {
      // Nunca começa do zero por cima de dados existentes: melhor falhar do que perder inscrições.
      throw new Error('Banco do recrutamento corrompido e sem cópia válida: ' + e2.message);
    }
  }
  const base = bancoVazio();
  return { ...base, ...dados, config: { ...base.config, ...(dados.config || {}), painel: { ...base.config.painel, ...((dados.config || {}).painel || {}) } }, inscricoes: dados.inscricoes || {}, auditoria: dados.auditoria || [] };
}
function salvar() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db));
  // Só vira cópia de segurança se o arquivo atual estiver íntegro (nunca copia um arquivo corrompido por cima da cópia boa).
  if (fs.existsSync(DB_FILE)) { try { JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); fs.copyFileSync(DB_FILE, DB_FILE + '.bak'); } catch { /* sem cópia: segue */ } }
  fs.renameSync(tmp, DB_FILE);
}
/** Altera o banco de forma síncrona (sem corrida) e grava. Se der erro, desfaz tudo. */
function mutar(fn) {
  const antes = JSON.stringify(db);
  try { const r = fn(db); salvar(); return r; } catch (e) { db = JSON.parse(antes); throw e; }
}
const cfg = () => db.config;
const obter = id => db.inscricoes[id] || null;
const agora = () => new Date().toISOString();
const cortar = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const ts = iso => (iso ? `<t:${Math.floor(Date.parse(iso) / 1000)}:F>` : '—');
const quem = u => ({ id: u.id, nome: cortar(u.displayName || u.nickname || u.globalName || u.username || u.user?.username || String(u.id), 80) });

function registrar(app, acao, por, detalhe = '') {
  app.historico.push({ em: agora(), acao, porId: por?.id || '', porNome: por?.nome || 'Sistema', detalhe: cortar(detalhe, 500) });
}
function auditar(acao, por, detalhe = '') {
  db.auditoria.push({ em: agora(), acao, porId: por?.id || '', porNome: por?.nome || 'Sistema', detalhe: cortar(detalhe, 500) });
  if (db.auditoria.length > 5000) db.auditoria.splice(0, db.auditoria.length - 5000);
}
function ativaDoUsuario(discordId) {
  return Object.values(db.inscricoes).find(a => a.candidato.discordId === discordId && ATIVOS.includes(a.status)) || null;
}
function aprovadaDoUsuario(discordId) {
  return Object.values(db.inscricoes).find(a => a.candidato.discordId === discordId && a.status === 'aprovada') || null;
}
function configFaltando() {
  const c = cfg(); const f = [];
  if (!c.principalGuildId) f.push('servidor principal');
  if (!c.centralGuildId) f.push('servidor da central');
  if (!c.canalFichasId) f.push('canal de fichas da central');
  if (!c.canalRegistrosId) f.push('canal de registros oficiais');
  if (!c.cargosRecrutadores.length) f.push('cargos de recrutadores');
  if (!c.cargosAprovadores.length) f.push('cargos de aprovadores');
  return f;
}

// ───────────────────────── Permissões ─────────────────────────
async function membroDe(guildId, userId) {
  const g = client?.guilds.cache.get(guildId);
  if (!g || !ID_RE.test(String(userId))) return null;
  return g.members.cache.get(userId) || await g.members.fetch(userId).catch(() => null);
}
const temCargo = (m, ids) => !!m && ids.some(id => m.roles.cache.has(id));
const donosEnv = () => new Set(`${process.env.NVB_ADMIN_IDS || ''} ${process.env.NEWS_ADMIN_IDS || ''}`.split(/[\s,;]+/).filter(x => ID_RE.test(x)));

async function nivel(userId) {
  const c = cfg();
  const mp = c.principalGuildId ? await membroDe(c.principalGuildId, userId) : null;
  const mc = c.centralGuildId ? await membroDe(c.centralGuildId, userId) : null;
  const r = {
    dono: donosEnv().has(userId),
    recrutador: temCargo(mp, c.cargosRecrutadores),
    adminPrincipal: temCargo(mp, c.cargosAdminPrincipal),
    aprovador: temCargo(mc, c.cargosAprovadores),
    administrador: false,
  };
  r.administrador = !!(mp?.permissions.has(PermissionFlagsBits.Administrator) || mc?.permissions.has(PermissionFlagsBits.Administrator));
  // Antes de configurar, quem é Administrador em algum servidor do bot pode abrir a configuração.
  if (!c.principalGuildId && !c.centralGuildId && client) {
    for (const g of client.guilds.cache.values()) {
      const m = g.members.cache.get(userId) || await g.members.fetch(userId).catch(() => null);
      if (m?.permissions.has(PermissionFlagsBits.Administrator)) { r.administrador = true; break; }
    }
  }
  r.admin = r.dono || r.aprovador || r.adminPrincipal || r.administrador;
  r.acesso = r.admin || r.recrutador;
  return r;
}
const ehRecrutador = async id => temCargo(await membroDe(cfg().principalGuildId, id), cfg().cargosRecrutadores);
const ehAdminPrincipal = async id => temCargo(await membroDe(cfg().principalGuildId, id), cfg().cargosAdminPrincipal);
const ehAprovador = async id => temCargo(await membroDe(cfg().centralGuildId, id), cfg().cargosAprovadores);

// ───────────────────────── Visual (embeds e botões) ─────────────────────────
function embedFicha(app, { central = false } = {}) {
  const c = app.candidato;
  const cor = app.status === 'aprovada' ? COR.verde : app.status === 'recusada' ? COR.vermelho : app.status === 'pendente' ? COR.amarelo : app.status === 'excluida' ? COR.cinza : COR.roxo;
  const e = new EmbedBuilder().setColor(cor)
    .setTitle(`🩸 Ficha ${app.id} — ${cortar(c.nome, 60)}`)
    .addFields(
      { name: 'Nome', value: cortar(c.nome, 200) || '—', inline: true },
      { name: 'Idade', value: cortar(c.idade, 10) || '—', inline: true },
      { name: 'Roblox', value: cortar(c.roblox, 40) || '—', inline: true },
      { name: 'Discord', value: `<@${c.discordId}> (${cortar(c.usuario, 40)})\nID: \`${c.discordId}\``, inline: false },
      { name: 'Disponibilidade', value: cortar(c.disponibilidade, 1000) || '—' },
      { name: 'Experiência em outros clãs', value: cortar(c.experiencia, 1000) || '—' },
      { name: 'Motivo para entrar na NVB', value: cortar(c.motivo, 1000) || '—' },
      { name: 'Recrutador responsável', value: app.recrutador ? `<@${app.recrutador.id}> (${cortar(app.recrutador.nome, 40)})` : '— ninguém assumiu —', inline: true },
      { name: 'Status', value: ROTULO[app.status] || app.status, inline: true },
      { name: 'Inscrição', value: ts(app.criadaEm), inline: true },
    );
  if (app.observacoes) e.addFields({ name: 'Observações do recrutador', value: cortar(app.observacoes, 1000) });
  if (app.admin) e.addFields({ name: app.status === 'aprovada' ? 'Aprovada por' : 'Decidida por', value: `<@${app.admin.id}> (${cortar(app.admin.nome, 40)}) em ${ts(app.decididaEm)}` });
  if (app.status === 'recusada' && app.motivoRecusa) e.addFields({ name: 'Motivo da recusa', value: cortar(app.motivoRecusa, 1000) });
  if (central) e.addFields({ name: 'Histórico do atendimento', value: cortar(linhasHistorico(app, 8), 1000) || '—' });
  return e.setFooter({ text: 'TENCHIKHO • NVB Recrutamento' });
}
function linhasHistorico(app, max = 0) {
  const h = max ? app.historico.slice(-max) : app.historico;
  return h.map(x => `• ${ts(x.em)} — **${x.acao}** por ${x.porNome}${x.detalhe ? ` — ${x.detalhe}` : ''}`).join('\n');
}
const btn = (id, label, estilo, off = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(estilo).setDisabled(off);
function botoesPainel(app) {
  const ativo = app.status === 'em_atendimento';
  const idc = a => `${P}:${a}:${app.id}`;
  return [
    new ActionRowBuilder().addComponents(
      btn(idc('assumir'), 'ASSUMIR', ButtonStyle.Success, !ativo || !!app.recrutador),
      btn(idc('desassumir'), 'DESASSUMIR', ButtonStyle.Secondary, !ativo || !app.recrutador),
      btn(idc('reescrever'), 'REESCREVER', ButtonStyle.Primary, !ativo),
      btn(idc('enviar'), 'ENVIAR FICHA', ButtonStyle.Primary, !ativo),
      btn(idc('excluir'), 'EXCLUIR', ButtonStyle.Danger, !ATIVOS.includes(app.status)),
    ),
    new ActionRowBuilder().addComponents(btn(idc('obs'), 'OBSERVAÇÕES / MOTIVO', ButtonStyle.Secondary, !ativo)),
  ];
}
function botoesCentral(app) {
  const pend = app.status === 'pendente';
  const idc = a => `${P}:${a}:${app.id}`;
  return [new ActionRowBuilder().addComponents(
    btn(idc('aprovar'), 'APROVAR INSCRIÇÃO', ButtonStyle.Success, !pend),
    btn(idc('recusar'), 'RECUSAR INSCRIÇÃO', ButtonStyle.Danger, !pend),
    btn(idc('consultar'), 'CONSULTAR FICHA', ButtonStyle.Secondary),
    btn(idc('correcao'), 'DEVOLVER P/ CORREÇÃO', ButtonStyle.Secondary, !pend),
  )];
}
function modalFicha(customId, titulo, v = {}, { auto = false } = {}) {
  const campo = (id, label, estilo, max, valor, req = true, ph) => {
    const t = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(estilo).setMaxLength(max).setRequired(req);
    if (valor) t.setValue(String(valor).slice(0, max));
    if (ph) t.setPlaceholder(ph);
    return new ActionRowBuilder().addComponents(t);
  };
  if (auto) {
    return new ModalBuilder().setCustomId(customId).setTitle(titulo).addComponents(
      campo('idade', 'Idade', TextInputStyle.Short, 3, v.idade),
      campo('roblox', 'Nick do Roblox', TextInputStyle.Short, 20, v.roblox),
      campo('disponibilidade', 'Disponibilidade', TextInputStyle.Paragraph, 300, v.disponibilidade, true, 'Dias e horários em que você costuma jogar'),
      campo('experiencia', 'Experiência em outros clãs', TextInputStyle.Paragraph, 400, v.experiencia, true, 'Se não tiver, escreva "Nenhuma"'),
      campo('motivo', 'Motivo para entrar na NVB', TextInputStyle.Paragraph, 1000, v.motivo, true),
    );
  }
  return new ModalBuilder().setCustomId(customId).setTitle(titulo).addComponents(
    campo('nome', 'Nome', TextInputStyle.Short, 60, v.nome),
    campo('idade', 'Idade', TextInputStyle.Short, 3, v.idade),
    campo('roblox', 'Nick do Roblox', TextInputStyle.Short, 20, v.roblox),
    campo('disponibilidade', 'Disponibilidade', TextInputStyle.Paragraph, 300, v.disponibilidade, true, 'Dias e horários em que você costuma jogar'),
    campo('experiencia', 'Experiência em outros clãs', TextInputStyle.Paragraph, 400, v.experiencia, true, 'Se não tiver, escreva "Nenhuma"'),
  );
}
function modalMotivo(customId, titulo, v = {}, comObs = false) {
  const motivo = new TextInputBuilder().setCustomId('motivo').setLabel('Motivo para entrar na NVB').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(true);
  if (v.motivo) motivo.setValue(String(v.motivo).slice(0, 1000));
  const linhas = [new ActionRowBuilder().addComponents(motivo)];
  if (comObs) {
    const obs = new TextInputBuilder().setCustomId('observacoes').setLabel('Observações do recrutador').setStyle(TextInputStyle.Paragraph).setMaxLength(1000).setRequired(false);
    if (v.observacoes) obs.setValue(String(v.observacoes).slice(0, 1000));
    linhas.push(new ActionRowBuilder().addComponents(obs));
  }
  return new ModalBuilder().setCustomId(customId).setTitle(titulo).addComponents(...linhas);
}

// ───────────────────────── Validação da ficha ─────────────────────────
function lerFicha(get, nomeAuto) {
  const f = {
    nome: nomeAuto != null ? String(nomeAuto).trim().replace(/\s+/g, ' ').slice(0, 60) : get('nome').trim().replace(/\s+/g, ' '), idade: get('idade').trim(), roblox: get('roblox').trim(),
    disponibilidade: get('disponibilidade').trim(), experiencia: get('experiencia').trim(),
  };
  if (f.nome.length < 2) return { erro: 'Informe seu nome.' };
  if (!/^\d{1,2}$/.test(f.idade) || Number(f.idade) < 8 || Number(f.idade) > 99) return { erro: 'Informe uma idade válida (somente números).' };
  if (!/^[A-Za-z0-9_]{3,20}$/.test(f.roblox)) return { erro: 'Nick do Roblox inválido: use 3 a 20 letras, números ou "_".' };
  if (f.disponibilidade.length < 3) return { erro: 'Informe sua disponibilidade.' };
  if (f.experiencia.length < 1) return { erro: 'Informe sua experiência (ou escreva "Nenhuma").' };
  if (nomeAuto != null) {
    f.motivo = get('motivo').trim();
    if (f.motivo.length < 10) return { erro: 'Conte um pouco mais sobre o motivo (mínimo 10 caracteres).' };
  }
  return { ok: f };
}
const CAMPOS_ROTULO = { nome: 'Nome', idade: 'Idade', roblox: 'Nick do Roblox', disponibilidade: 'Disponibilidade', experiencia: 'Experiência', motivo: 'Motivo' };

// ───────────────────────── Respostas / utilidades Discord ─────────────────────────
async function resp(i, content) {
  const corpo = { content: cortar(content, 1900), flags: EFEMERA, components: [], embeds: [], allowedMentions: { parse: [] } };
  try {
    if (i.deferred) return await i.editReply({ content: corpo.content, components: [], embeds: [] });
    if (i.replied) return await i.followUp(corpo);
    return await i.reply(corpo);
  } catch (e) { log('falha ao responder:', e.message); }
}
async function canalDe(guildId, canalId) {
  const g = client?.guilds.cache.get(guildId);
  if (!g || !canalId) return null;
  const c = g.channels.cache.get(canalId) || await g.channels.fetch(canalId).catch(() => null);
  return c && c.isTextBased() ? c : null;
}
async function aviso(app, texto) {
  const ch = await canalDe(cfg().principalGuildId, app.canalId);
  if (ch) await ch.send({ content: texto, allowedMentions: { users: [app.candidato.discordId] } }).catch(e => log('aviso no canal falhou:', e.message));
}
async function atualizarPainel(app) {
  const ch = await canalDe(cfg().principalGuildId, app.canalId);
  if (!ch) return;
  const payload = { embeds: [embedFicha(app)], components: botoesPainel(app) };
  const m = app.painelMsgId ? await ch.messages.fetch(app.painelMsgId).catch(() => null) : null;
  if (m) return m.edit(payload).catch(e => log('editar painel:', e.message));
  const nova = await ch.send(payload);
  mutar(d => { d.inscricoes[app.id].painelMsgId = nova.id; });
}
async function atualizarCentral(app) {
  if (!app.centralMsgId) return;
  const ch = await canalDe(cfg().centralGuildId, app.centralCanalId || cfg().canalFichasId);
  const m = ch ? await ch.messages.fetch(app.centralMsgId).catch(() => null) : null;
  if (m) await m.edit({ embeds: [embedFicha(app, { central: true })], components: botoesCentral(app) }).catch(e => log('editar central:', e.message));
}
async function postarCentral(app) {
  const ch = await canalDe(cfg().centralGuildId, cfg().canalFichasId);
  if (!ch) throw new Error('Canal de fichas da central não encontrado ou sem acesso do bot.');
  const m = await ch.send({ embeds: [embedFicha(app, { central: true })], components: botoesCentral(app) });
  mutar(d => { d.inscricoes[app.id].centralMsgId = m.id; d.inscricoes[app.id].centralCanalId = ch.id; });
}
async function publicarRegistro(app) {
  const c = app.candidato;
  const ch = await canalDe(cfg().principalGuildId, cfg().canalRegistrosId);
  if (!ch) throw new Error('Canal de registros oficiais não encontrado ou sem acesso do bot.');
  const e = new EmbedBuilder().setColor(COR.verde).setTitle('✅ Novo integrante aprovado — NVB')
    .addFields(
      { name: 'Nome', value: cortar(c.nome, 200), inline: true },
      { name: 'Idade', value: cortar(c.idade, 10), inline: true },
      { name: 'Nick do Roblox', value: cortar(c.roblox, 40), inline: true },
      { name: 'Discord', value: `<@${c.discordId}> (${cortar(c.usuario, 40)})\nID: \`${c.discordId}\`` },
      { name: 'Recrutador responsável', value: `<@${app.recrutador.id}> (${cortar(app.recrutador.nome, 40)})`, inline: true },
      { name: 'Administrador que autorizou', value: `<@${app.admin.id}> (${cortar(app.admin.nome, 40)})`, inline: true },
      { name: 'Aprovação', value: ts(app.decididaEm) },
      { name: 'Status', value: 'Aprovado ✅', inline: true },
      { name: 'Inscrição', value: app.id, inline: true },
    ).setFooter({ text: 'TENCHIKHO • Registros oficiais NVB' });
  const m = await ch.send({ embeds: [e], allowedMentions: { parse: [] } });
  mutar(d => { const a = d.inscricoes[app.id]; a.registroPublicado = true; a.registroMsgId = m.id; a.registroCanalId = ch.id; });
}

// ───────────────────────── Apelido NVB_ (ao aprovar) ─────────────────────────
const apelidoNVB = nome => {
  const prefixo = cfg().prefixoApelido || '『MEMBRO』NVB_';
  const limpo = String(nome || '').replace(prefixo, '').replace(/^(『[^』]*』)?\s*nvb_/i, '').trim();
  return [...(prefixo + limpo)].slice(0, 32).join('');
};
async function aplicarApelido(app) {
  const m = await membroDe(cfg().principalGuildId, app.candidato.discordId);
  if (!m) throw new Error('o membro não está mais no servidor principal');
  if (!m.manageable) throw new Error('o bot não pode mudar o apelido deste membro (cargo do bot abaixo do dele, ou ele é o dono do servidor)');
  const apelido = apelidoNVB(app.candidato.nome);
  const anterior = m.nickname || m.user?.globalName || m.user?.username || '';
  await m.setNickname(apelido, `Aprovado no recrutamento ${app.id}`);
  mutar(d => { d.inscricoes[app.id].apelidoAnterior = anterior; });
  mutar(d => { const a = d.inscricoes[app.id]; a.apelido = apelido; a.apelidoAplicado = true; registrar(a, 'apelido aplicado', null, apelido); });
  return apelido;
}
async function tentarApelido(app) {
  try { return await aplicarApelido(app); }
  catch (e) {
    log('apelido NVB falhou para', app.id + ':', e.message);
    mutar(d => { const a = d.inscricoes[app.id]; a.apelidoTentativas = (a.apelidoTentativas || 0) + 1; a.apelidoErro = cortar(e.message, 200); });
    return null;
  }
}

// ───────────────────────── Fluxo: inscrição ─────────────────────────
async function iniciar(i) {
  const falt = configFaltando();
  if (falt.length) return resp(i, '⚠️ O recrutamento ainda não foi configurado pela administração.');
  if (i.guild?.id !== cfg().principalGuildId) return resp(i, 'Este painel só funciona no servidor principal da NVB.');
  if (aprovadaDoUsuario(i.user.id)) return resp(i, '✅ Você já foi aprovado na NVB.');
  const ativa = ativaDoUsuario(i.user.id);
  if (ativa && ativa.status === 'pendente') return resp(i, `Sua ficha **${ativa.id}** já foi enviada e está aguardando autorização da administração.`);
  if (ativa && ativa.status === 'em_atendimento') return resp(i, `Você já tem um atendimento aberto: <#${ativa.canalId}> (**${ativa.id}**).`);
  return i.showModal(modalFicha(`${P}:m1`, 'Inscrição NVB', ativa ? ativa.candidato : {}, { auto: true }));
}
async function enviarM1(i) {
  const nomeDiscord = i.member?.displayName || i.user.globalName || i.user.username; // nome automático (apelido no servidor > nome global > usuário)
  const r = lerFicha(id => i.fields.getTextInputValue(id), nomeDiscord);
  if (r.erro) return resp(i, '❌ ' + r.erro + ' Clique no botão do painel e tente de novo.');
  await i.deferReply({ flags: EFEMERA });
  let app;
  try {
    app = mutar(d => {
      if (aprovadaDoUsuario(i.user.id)) throw new Recusa('Você já foi aprovado na NVB.');
      let a = ativaDoUsuario(i.user.id);
      if (a && a.status !== 'preenchendo') throw new Recusa('Você já tem uma inscrição em andamento.');
      if (!a) {
        d.seq += 1;
        const id = 'NVB-' + String(d.seq).padStart(4, '0');
        a = d.inscricoes[id] = {
          id, status: 'preenchendo', criadaEm: agora(), candidato: { discordId: i.user.id, usuario: cortar(i.user.username, 60), ...r.ok },
          recrutador: null, admin: null, decididaEm: null, observacoes: '', motivoRecusa: '', canalId: '', painelMsgId: '',
          centralMsgId: '', centralCanalId: '', registroPublicado: false, registroMsgId: '', apelidoAplicado: false, apelidoTentativas: 0, versao: 1, historico: [],
        };
        registrar(a, 'iniciou a inscrição', quem(i.user));
      } else { Object.assign(a.candidato, r.ok); }
      return a;
    });
  } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
  return criarAtendimento(i, app.id, r.ok.motivo);
}
async function continuar(i, id) {
  const app = obter(id);
  if (!app || app.candidato.discordId !== i.user.id || app.status !== 'preenchendo') return resp(i, 'Esta inscrição não está mais disponível.');
  return i.showModal(modalMotivo(`${P}:m2:${id}`, 'Inscrição NVB — Parte 2/2', app.candidato));
}
function permissoesCanal(guild, app) {
  const V = PermissionFlagsBits;
  const basico = [V.ViewChannel, V.SendMessages, V.ReadMessageHistory, V.AttachFiles, V.EmbedLinks];
  const o = [{ id: guild.roles.everyone.id, deny: [V.ViewChannel] }, { id: app.candidato.discordId, allow: basico }];
  for (const r of [...cfg().cargosRecrutadores, ...cfg().cargosAdminPrincipal]) if (guild.roles.cache.has(r)) o.push({ id: r, allow: [...basico, V.ManageMessages] });
  o.push({ id: client.user.id, allow: [...basico, V.ManageChannels, V.ManageMessages] });
  return o;
}
async function concluirM2(i, id) {
  const motivo = i.fields.getTextInputValue('motivo').trim();
  if (motivo.length < 10) return resp(i, '❌ Conte um pouco mais sobre o motivo (mínimo 10 caracteres).');
  await i.deferReply({ flags: EFEMERA });
  return criarAtendimento(i, id, motivo);
}
async function criarAtendimento(i, id, motivo) {
  if (criando.has(id)) return resp(i, 'Sua inscrição já está sendo criada, aguarde.');
  criando.add(id);
  try {
    let app;
    try {
      app = mutar(d => {
        const a = d.inscricoes[id];
        if (!a || a.candidato.discordId !== i.user.id) throw new Recusa('Inscrição não encontrada.');
        if (a.status !== 'preenchendo') throw new Recusa('Esta inscrição já foi enviada.');
        a.candidato.motivo = motivo; return a;
      });
    } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
    const guild = i.guild;
    const cat = cfg().categoriaAtendimentoId && guild.channels.cache.get(cfg().categoriaAtendimentoId);
    const nomeCanal = `recrutamento-${app.candidato.roblox.toLowerCase()}-${app.id.slice(4)}`.slice(0, 90);
    let canal;
    try {
      canal = await guild.channels.create({
        name: nomeCanal, type: ChannelType.GuildText, parent: cat && cat.type === ChannelType.GuildCategory ? cat.id : undefined,
        topic: `Atendimento de recrutamento ${app.id} — candidato ${app.candidato.usuario}`,
        permissionOverwrites: permissoesCanal(guild, app), reason: `Recrutamento NVB ${app.id}`,
      });
    } catch (e) {
      log('erro ao criar canal:', e.message);
      return resp(i, '❌ Não consegui criar o seu canal de atendimento (o bot precisa de "Gerenciar canais"). Avise a administração e clique no painel para tentar de novo — seus dados foram guardados.');
    }
    app = mutar(d => {
      const a = d.inscricoes[id]; a.canalId = canal.id; a.status = 'em_atendimento';
      registrar(a, 'inscrição enviada — canal de atendimento criado', quem(i.member || i.user)); return a;
    });
    try {
      const mencoes = cfg().cargosRecrutadores.map(r => `<@&${r}>`).join(' ');
      await canal.send({
        content: `Olá <@${app.candidato.discordId}>! Sua inscrição **${app.id}** foi recebida. ${mencoes}`,
        embeds: [new EmbedBuilder().setColor(COR.roxo).setTitle('📜 Roteiro do atendimento').setDescription(
          'Recrutador: assuma o atendimento, explique como a NVB funciona, apresente as regras, tire as dúvidas do candidato e oriente o processo de entrada. ' +
          'Se algum dado estiver errado, use **REESCREVER**. Quando estiver tudo certo, use **ENVIAR FICHA** para a administração decidir.')],
        allowedMentions: { users: [app.candidato.discordId], roles: cfg().cargosRecrutadores },
      });
      await atualizarPainel(app);
    } catch (e) { log('painel no canal falhou:', e.message); }
    return resp(i, `✅ Pronto! Seu atendimento foi aberto: <#${canal.id}> (inscrição **${app.id}**).`);
  } finally { criando.delete(id); }
}

// ───────────────────────── Fluxo: atendimento ─────────────────────────
async function podeAtender(userId, app) {
  return (app.recrutador && app.recrutador.id === userId && await ehRecrutador(userId)) || await ehAdminPrincipal(userId);
}
function exigir(app, cond, msg) { if (!app || !cond(app)) throw new Recusa(msg); }

async function acaoPainel(i, acao, id) {
  const app = obter(id);
  if (!app) return resp(i, 'Inscrição não encontrada.');
  if (i.guild?.id !== cfg().principalGuildId || i.channelId !== app.canalId) return resp(i, 'Use os botões no canal do atendimento.');
  const uid = i.user.id;
  const eu = quem(i.member || i.user);

  if (acao === 'assumir') {
    if (!await ehRecrutador(uid)) return resp(i, '⛔ Somente recrutadores autorizados podem assumir atendimentos.');
    if (app.candidato.discordId === uid) return resp(i, '⛔ Você não pode assumir a sua própria inscrição.');
    await i.deferReply({ flags: EFEMERA });
    try {
      mutar(d => { const a = d.inscricoes[id]; exigir(a, x => x.status === 'em_atendimento', 'Este atendimento não está aberto.');
        if (a.recrutador) throw new Recusa(`Já foi assumido por ${a.recrutador.nome}.`);
        a.recrutador = eu; a.versao++; registrar(a, 'assumiu o atendimento', eu); });
    } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
    await atualizarPainel(obter(id));
    await aviso(obter(id), `✅ <@${uid}> assumiu este atendimento.`);
    return resp(i, '✅ Você assumiu este atendimento.');
  }
  if (acao === 'desassumir') {
    if (!await podeAtender(uid, app)) return resp(i, '⛔ Só o recrutador responsável (ou a administração) pode desassumir.');
    await i.deferReply({ flags: EFEMERA });
    try {
      mutar(d => { const a = d.inscricoes[id]; exigir(a, x => x.status === 'em_atendimento' && x.recrutador, 'Ninguém está responsável por este atendimento.');
        const antigo = a.recrutador; a.recrutador = null; a.versao++; registrar(a, 'desassumiu o atendimento', eu, `Recrutador anterior: ${antigo.nome} (${antigo.id})`); });
    } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
    await atualizarPainel(obter(id));
    await aviso(obter(id), '🔓 O atendimento foi liberado para outro recrutador.');
    return resp(i, '🔓 Atendimento liberado.');
  }
  if (acao === 'reescrever' || acao === 'obs') {
    if (app.status !== 'em_atendimento') return resp(i, '⚠️ A ficha já foi enviada para autorização e não pode ser alterada. Peça à administração para devolvê-la para correção.');
    if (!await podeAtender(uid, app)) return resp(i, '⛔ Assuma o atendimento antes (ou peça à administração).');
    return i.showModal(acao === 'reescrever'
      ? modalFicha(`${P}:mre:${id}`, 'Reescrever ficha', app.candidato)
      : modalMotivo(`${P}:mobs:${id}`, 'Motivo e observações', { motivo: app.candidato.motivo, observacoes: app.observacoes }, true));
  }
  if (acao === 'enviar') {
    if (!await podeAtender(uid, app)) return resp(i, '⛔ Somente o recrutador responsável pode enviar a ficha.');
    await i.deferReply({ flags: EFEMERA });
    if (configFaltando().length) return resp(i, '⚠️ A central de recrutamento ainda não foi configurada.');
    try {
      mutar(d => { const a = d.inscricoes[id]; exigir(a, x => x.status === 'em_atendimento', 'Esta ficha já foi enviada.');
        if (!a.recrutador) throw new Recusa('Assuma o atendimento antes de enviar a ficha.');
        for (const k of ['nome', 'idade', 'roblox', 'disponibilidade', 'experiencia', 'motivo']) if (!String(a.candidato[k] || '').trim()) throw new Recusa(`Campo "${CAMPOS_ROTULO[k]}" está vazio.`);
        a.status = 'pendente'; a.enviadaEm = agora(); a.versao++; registrar(a, 'enviou a ficha para autorização', eu); });
    } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
    try { await postarCentral(obter(id)); }
    catch (e) {
      log('envio à central falhou:', e.message);
      mutar(d => { const a = d.inscricoes[id]; a.status = 'em_atendimento'; registrar(a, 'envio à central falhou (voltou ao atendimento)', null, e.message); });
      await atualizarPainel(obter(id));
      return resp(i, '❌ Não consegui enviar à central: ' + e.message);
    }
    await atualizarPainel(obter(id));
    await aviso(obter(id), '📨 A ficha foi enviada para a administração. Aguarde a decisão.');
    return resp(i, '✅ Ficha enviada para autorização.');
  }
  if (acao === 'excluir') {
    const adm = await ehAdminPrincipal(uid);
    if (!(adm || (app.status === 'em_atendimento' && await podeAtender(uid, app)))) return resp(i, '⛔ Você não tem permissão para excluir este atendimento.');
    const row = new ActionRowBuilder().addComponents(btn(`${P}:excluirok:${id}`, 'Confirmar exclusão', ButtonStyle.Danger));
    return i.reply({ content: `⚠️ Isso encerra o atendimento **${id}** e apaga este canal. Confirmar?`, components: [row], flags: EFEMERA });
  }
  if (acao === 'excluirok') {
    const adm = await ehAdminPrincipal(uid);
    if (!(adm || (app.status === 'em_atendimento' && await podeAtender(uid, app)))) return resp(i, '⛔ Você não tem permissão para excluir este atendimento.');
    await i.deferUpdate();
    mutar(d => { const a = d.inscricoes[id];
      if (ATIVOS.includes(a.status)) a.status = 'excluida';
      a.versao++; registrar(a, 'excluiu o atendimento', eu, `Status final: ${ROTULO[a.status]}`); });
    const feita = obter(id);
    await atualizarCentral(feita);
    await i.editReply({ content: 'Atendimento encerrado. Apagando o canal…', components: [] }).catch(() => {});
    const ch = await canalDe(cfg().principalGuildId, feita.canalId);
    if (ch) await ch.delete(`Atendimento ${id} excluído por ${eu.nome}`).catch(e => log('apagar canal:', e.message));
    return;
  }
}
async function salvarModalReescrever(i, id) {
  const app = obter(id);
  if (!app) return resp(i, 'Inscrição não encontrada.');
  if (!await podeAtender(i.user.id, app)) return resp(i, '⛔ Sem permissão.');
  const r = lerFicha(x => i.fields.getTextInputValue(x));
  if (r.erro) return resp(i, '❌ ' + r.erro);
  const eu = quem(i.member || i.user);
  try {
    mutar(d => { const a = d.inscricoes[id]; exigir(a, x => x.status === 'em_atendimento', 'A ficha já foi enviada e não pode mais ser alterada.');
      let mudou = 0;
      for (const [k, v] of Object.entries(r.ok)) if (a.candidato[k] !== v) { registrar(a, 'modificou a ficha', eu, `${CAMPOS_ROTULO[k]}: "${cortar(a.candidato[k], 80)}" → "${cortar(v, 80)}"`); a.candidato[k] = v; mudou++; }
      if (mudou) a.versao++; });
  } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
  await atualizarPainel(obter(id));
  return resp(i, '✅ Ficha atualizada.');
}
async function salvarModalObs(i, id) {
  const app = obter(id);
  if (!app) return resp(i, 'Inscrição não encontrada.');
  if (!await podeAtender(i.user.id, app)) return resp(i, '⛔ Sem permissão.');
  const motivo = i.fields.getTextInputValue('motivo').trim();
  const obs = i.fields.getTextInputValue('observacoes').trim();
  if (motivo.length < 10) return resp(i, '❌ O motivo precisa ter ao menos 10 caracteres.');
  const eu = quem(i.member || i.user);
  try {
    mutar(d => { const a = d.inscricoes[id]; exigir(a, x => x.status === 'em_atendimento', 'A ficha já foi enviada e não pode mais ser alterada.');
      if (a.candidato.motivo !== motivo) { registrar(a, 'modificou a ficha', eu, `Motivo: "${cortar(a.candidato.motivo, 80)}" → "${cortar(motivo, 80)}"`); a.candidato.motivo = motivo; }
      if (a.observacoes !== obs) { registrar(a, 'alterou as observações', eu, `"${cortar(a.observacoes, 80)}" → "${cortar(obs, 80)}"`); a.observacoes = obs; }
      a.versao++; });
  } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
  await atualizarPainel(obter(id));
  return resp(i, '✅ Salvo.');
}

// ───────────────────────── Fluxo: central de recrutamento ─────────────────────────
async function acaoCentral(i, acao, id) {
  const app = obter(id);
  if (!app) return resp(i, 'Inscrição não encontrada.');
  if (i.guild?.id !== cfg().centralGuildId) return resp(i, 'Use os botões no servidor da central.');
  if (!await ehAprovador(i.user.id)) return resp(i, '⛔ Somente cargos administrativos autorizados podem usar estes botões.');
  const eu = quem(i.member || i.user);

  if (acao === 'consultar') {
    const e = embedFicha(app, { central: false });
    return i.reply({ embeds: [e, new EmbedBuilder().setColor(COR.roxo).setTitle('Histórico completo').setDescription(cortar(linhasHistorico(app) || '—', 4000))], flags: EFEMERA, allowedMentions: { parse: [] } });
  }
  if (acao === 'recusar') {
    if (app.status !== 'pendente') return resp(i, `⚠️ Esta inscrição já está **${ROTULO[app.status]}**${app.admin ? ` (por ${app.admin.nome})` : ''}.`);
    const t = new TextInputBuilder().setCustomId('motivo').setLabel('Motivo da recusa').setStyle(TextInputStyle.Paragraph).setMaxLength(500).setRequired(true);
    return i.showModal(new ModalBuilder().setCustomId(`${P}:mrec:${id}`).setTitle('Recusar inscrição').addComponents(new ActionRowBuilder().addComponents(t)));
  }
  await i.deferReply({ flags: EFEMERA });
  if (acao === 'aprovar') {
    try {
      mutar(d => { const a = d.inscricoes[id];
        if (a.status !== 'pendente') throw new Recusa(`Esta inscrição já está ${ROTULO[a.status]}${a.admin ? ` (decisão de ${a.admin.nome})` : ''}.`);
        a.status = 'aprovada'; a.admin = eu; a.decididaEm = agora(); a.versao++; registrar(a, 'aprovou a inscrição', eu); });
    } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
    const ok = obter(id);
    await atualizarCentral(ok); await atualizarPainel(ok);
    let extra = '';
    try { await publicarRegistro(ok); } catch (e) { log('registro oficial falhou:', e.message); extra = '\n⚠️ Não consegui publicar no canal de registros agora; vou tentar de novo automaticamente.'; }
    const apelido = await tentarApelido(obter(id));
    if (!apelido) extra += `\n⚠️ Não consegui mudar o apelido para **${apelidoNVB(ok.candidato.nome)}** (${obter(id).apelidoErro || 'erro'}). Vou tentar de novo automaticamente; se persistir, o cargo do bot precisa ficar acima do membro e ter "Gerenciar apelidos".`;
    await aviso(ok, `🎉 <@${ok.candidato.discordId}>, sua inscrição foi **APROVADA** por <@${eu.id}>! Bem-vindo(a) à NVB.${apelido ? ` Seu apelido agora é **${apelido}**.` : ''}`);
    return resp(i, `✅ Inscrição **${id}** aprovada.${apelido ? ` Apelido definido: **${apelido}**.` : ''}${extra}`);
  }
  if (acao === 'correcao') {
    try {
      mutar(d => { const a = d.inscricoes[id]; if (a.status !== 'pendente') throw new Recusa(`Esta inscrição já está ${ROTULO[a.status]}.`);
        a.status = 'em_atendimento'; a.versao++; registrar(a, 'devolveu a ficha para correção', eu); });
    } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
    const ok = obter(id);
    await atualizarCentral(ok); await atualizarPainel(ok);
    await aviso(ok, '↩️ A administração devolveu a ficha para correção. Recrutador, ajuste e envie novamente.');
    return resp(i, `↩️ Inscrição **${id}** devolvida para correção.`);
  }
}
async function concluirRecusa(i, id) {
  if (!await ehAprovador(i.user.id) || i.guild?.id !== cfg().centralGuildId) return resp(i, '⛔ Sem permissão.');
  await i.deferReply({ flags: EFEMERA });
  const motivo = i.fields.getTextInputValue('motivo').trim();
  if (!motivo) return i.editReply('⚠️ Escreva o motivo da recusa.');
  const eu = quem(i.member || i.user);
  try {
    mutar(d => { const a = d.inscricoes[id]; if (!a) throw new Recusa('Inscrição não encontrada.');
      if (a.status !== 'pendente') throw new Recusa(`Esta inscrição já está ${ROTULO[a.status]}${a.admin ? ` (decisão de ${a.admin.nome})` : ''}.`);
      a.status = 'recusada'; a.admin = eu; a.decididaEm = agora(); a.motivoRecusa = motivo; a.versao++; registrar(a, 'recusou a inscrição', eu, motivo); });
  } catch (e) { if (e instanceof Recusa) return resp(i, '⚠️ ' + e.message); throw e; }
  const ok = obter(id);
  await atualizarCentral(ok); await atualizarPainel(ok);
  await aviso(ok, `❌ <@${ok.candidato.discordId}>, sua inscrição não foi aprovada desta vez.`);
  return resp(i, `❌ Inscrição **${id}** recusada (registrada apenas na central).`);
}

// ───────────────────────── Painel público e comando ─────────────────────────
async function publicarPainel(canalId, por) {
  const c = cfg();
  if (!c.principalGuildId) throw new Error('Configure o servidor principal primeiro.');
  const ch = await canalDe(c.principalGuildId, canalId);
  if (!ch) throw new Error('Canal não encontrado no servidor principal (ou o bot não tem acesso).');
  const e = new EmbedBuilder().setColor(COR.roxo).setTitle('🩸 RECRUTAMENTO — NVB')
    .setDescription('Quer fazer parte da **Nytheris Vampyre Bloodline**?\n\nClique em **Fazer inscrição**, preencha a ficha e um recrutador vai te atender em um canal privado.');
  const row = new ActionRowBuilder().addComponents(btn(`${P}:iniciar`, '📝 Fazer inscrição', ButtonStyle.Primary));
  let m;
  try { m = await ch.send({ embeds: [e], components: [row] }); }
  catch (err) {
    console.error('[nvb-recrutamento] publicar painel:', err);
    throw new Recusa([50001, 50013].includes(err.code)
      ? `O bot não tem permissão no canal #${ch.name}. Ative: Ver canal, Enviar mensagens e Incorporar links.`
      : `O Discord recusou o painel (${err.code || ''} ${String(err.message).slice(0, 150)}).`);
  }
  mutar(d => { d.config.painel = { canalId: ch.id, msgId: m.id }; auditar('publicou o painel de inscrição', por, `#${ch.name}`); });
  return m;
}
const comandoSlash = {
  name: 'nvbrecrutamento',
  description: 'Publica o painel de inscrição do recrutamento NVB neste canal (admin)',
  default_member_permissions: String(PermissionFlagsBits.Administrator),
  options: [],
};
async function comandoPainel(i) {
  if (!i.guild || !i.memberPermissions?.has(PermissionFlagsBits.Administrator)) return resp(i, '⛔ Somente administradores.');
  await i.deferReply({ flags: EFEMERA });
  if (!cfg().principalGuildId) mutar(d => { d.config.principalGuildId = i.guild.id; auditar('definiu o servidor principal (comando)', quem(i.member), i.guild.name); });
  if (cfg().principalGuildId !== i.guild.id) return resp(i, '⚠️ Este não é o servidor principal configurado.');
  try { await publicarPainel(i.channelId, quem(i.member)); } catch (e) { return resp(i, '❌ ' + e.message); }
  return resp(i, '✅ Painel publicado neste canal. Configure o restante em https://tenchikho.site/nvb-recrutamento');
}

// ───────────────────────── Roteador de interações ─────────────────────────
async function tratar(i) {
  try {
    if (i.isChatInputCommand?.() && i.commandName === 'nvbrecrutamento') { await comandoPainel(i); return true; }
    const cid = i.customId || '';
    if (!cid.startsWith(P + ':')) return false;
    if (!client || !db) { await resp(i, 'O recrutamento está indisponível no momento.'); return true; }
    const [, acao, id] = cid.split(':');
    if (i.isButton()) {
      if (acao === 'iniciar') await iniciar(i);
      else if (acao === 'cont') await continuar(i, id);
      else if (['assumir', 'desassumir', 'reescrever', 'obs', 'enviar', 'excluir', 'excluirok'].includes(acao)) await acaoPainel(i, acao, id);
      else if (['aprovar', 'recusar', 'consultar', 'correcao'].includes(acao)) await acaoCentral(i, acao, id);
      else await resp(i, 'Ação desconhecida.');
    } else if (i.isModalSubmit()) {
      if (acao === 'm1') await enviarM1(i);
      else if (acao === 'm2') await concluirM2(i, id);
      else if (acao === 'mre') await salvarModalReescrever(i, id);
      else if (acao === 'mobs') await salvarModalObs(i, id);
      else if (acao === 'mrec') await concluirRecusa(i, id);
      else await resp(i, 'Ação desconhecida.');
    }
  } catch (e) {
    console.error('[nvb-recrutamento] erro na interação:', e);
    await resp(i, '❌ Ocorreu um erro inesperado. Nada foi perdido; tente novamente.');
  }
  return true;
}

// ───────────────────────── Recuperação (bot reiniciou / ficou offline) ─────────────────────────
async function reconciliar() {
  if (!client || !db || !client.isReady?.()) return;
  for (const app of Object.values(db.inscricoes)) {
    try {
      if (app.status === 'aprovada' && !app.registroPublicado && app.recrutador && app.admin) { await publicarRegistro(app); log('registro pendente publicado:', app.id); }
      if (app.status === 'aprovada' && !app.apelidoAplicado && (app.apelidoTentativas || 0) < 5) { await tentarApelido(app); }
      if (app.status === 'pendente' && !app.centralMsgId) { await postarCentral(app); log('ficha reenviada à central:', app.id); }
    } catch (e) { log('reconciliação falhou para', app.id, e.message); }
  }
}

// ───────────────────────── API do site ─────────────────────────
function filtrar(f) {
  const busca = String(f.busca || '').trim().toLowerCase();
  const de = f.de && /^\d{4}-\d{2}-\d{2}$/.test(f.de) ? Date.parse(f.de + 'T00:00:00Z') : null;
  const ate = f.ate && /^\d{4}-\d{2}-\d{2}$/.test(f.ate) ? Date.parse(f.ate + 'T23:59:59Z') : null;
  return Object.values(db.inscricoes).filter(a => {
    if (f.status ? a.status !== f.status : a.status === 'preenchendo') return false;
    if (f.recrutador && (a.recrutador?.id || '') !== f.recrutador) return false;
    if (f.admin && (a.admin?.id || '') !== f.admin) return false;
    const t = Date.parse(a.criadaEm);
    if (de !== null && t < de) return false;
    if (ate !== null && t > ate) return false;
    if (busca) {
      const c = a.candidato;
      if (![a.id, c.nome, c.usuario, c.discordId, c.roblox].some(x => String(x || '').toLowerCase().includes(busca))) return false;
    }
    return true;
  }).sort((x, y) => Date.parse(y.criadaEm) - Date.parse(x.criadaEm));
}
function linha(a) {
  const c = a.candidato;
  return {
    id: a.id, nome: c.nome, usuario: c.usuario, discordId: c.discordId, roblox: c.roblox, idade: c.idade,
    recrutador: a.recrutador, admin: a.admin, criadaEm: a.criadaEm, decididaEm: a.decididaEm,
    status: a.status, statusRotulo: ROTULO[a.status], observacoes: a.observacoes || a.motivoRecusa || '',
  };
}
function estatisticas() {
  const todas = Object.values(db.inscricoes).filter(a => a.status !== 'preenchendo');
  const n = s => todas.filter(a => a.status === s).length;
  return { total: todas.length, aprovados: n('aprovada'), recusados: n('recusada'), pendentes: n('pendente'), emAtendimento: n('em_atendimento'), excluidos: n('excluida') };
}
function opcoesFiltro() {
  const rec = new Map(), adm = new Map();
  for (const a of Object.values(db.inscricoes)) { if (a.recrutador) rec.set(a.recrutador.id, a.recrutador.nome); if (a.admin) adm.set(a.admin.id, a.admin.nome); }
  const arr = m => [...m].map(([id, nome]) => ({ id, nome })).sort((x, y) => x.nome.localeCompare(y.nome));
  return { recrutadores: arr(rec), admins: arr(adm) };
}
const csvCel = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
function gerarCsv(lista) {
  const cab = ['ID da inscrição', 'Nome', 'Usuário do Discord', 'ID do Discord', 'Nick do Roblox', 'Idade', 'Recrutador', 'Administrador autorizador', 'Data da inscrição', 'Data da aprovação/recusa', 'Status', 'Observações'];
  const rows = lista.map(a => [a.id, a.candidato.nome, a.candidato.usuario, a.candidato.discordId, a.candidato.roblox, a.candidato.idade, a.recrutador?.nome || '', a.admin?.nome || '', a.criadaEm, a.decididaEm || '', ROTULO[a.status], (a.observacoes || a.motivoRecusa || '').replace(/\s+/g, ' ')]);
  return '\ufeff' + [cab, ...rows].map(r => r.map(csvCel).join(',')).join('\r\n');
}
function validarConfig(b) {
  const lista = (v, nome) => {
    const a = Array.isArray(v) ? v.map(String) : String(v || '').split(/[\s,;]+/).filter(Boolean);
    if (a.some(x => !ID_RE.test(x))) throw new Recusa(`${nome}: use somente IDs numéricos.`);
    return [...new Set(a)].slice(0, 25);
  };
  const um = (v, nome, obrigatorio = false) => {
    const s = String(v || '').trim();
    if (!s && obrigatorio) throw new Recusa(`${nome}: obrigatório.`);
    if (s && !ID_RE.test(s)) throw new Recusa(`${nome}: ID inválido.`);
    return s;
  };
  const prefixoApelido = String(b.prefixoApelido || '『MEMBRO』NVB_').trim();
  if ([...prefixoApelido].length > 20) throw new Recusa('Prefixo do apelido: no máximo 20 caracteres.');
  const nova = {
    prefixoApelido,
    principalGuildId: um(b.principalGuildId, 'Servidor principal', true), centralGuildId: um(b.centralGuildId, 'Servidor da central', true),
    categoriaAtendimentoId: um(b.categoriaAtendimentoId, 'Categoria'), canalFichasId: um(b.canalFichasId, 'Canal de fichas'),
    canalRegistrosId: um(b.canalRegistrosId, 'Canal de registros'),
    cargosRecrutadores: lista(b.cargosRecrutadores, 'Recrutadores'), cargosAdminPrincipal: lista(b.cargosAdminPrincipal, 'Administração do principal'),
    cargosAprovadores: lista(b.cargosAprovadores, 'Aprovadores'),
  };
  if (nova.principalGuildId === nova.centralGuildId) throw new Recusa('O servidor principal e a central devem ser servidores diferentes.');
  if (!client?.guilds.cache.has(nova.principalGuildId)) throw new Recusa('O bot não está no servidor principal informado.');
  if (!client.guilds.cache.has(nova.centralGuildId)) throw new Recusa('O bot não está no servidor da central informado.');
  const ck = (g, id, nome) => { if (id && !client.guilds.cache.get(g).channels.cache.has(id)) throw new Recusa(`${nome}: não existe nesse servidor.`); };
  ck(nova.principalGuildId, nova.categoriaAtendimentoId, 'Categoria'); ck(nova.centralGuildId, nova.canalFichasId, 'Canal de fichas'); ck(nova.principalGuildId, nova.canalRegistrosId, 'Canal de registros');
  const ckr = (g, ids, nome) => ids.forEach(r => { if (!client.guilds.cache.get(g).roles.cache.has(r)) throw new Recusa(`${nome}: o cargo ${r} não existe nesse servidor.`); });
  ckr(nova.principalGuildId, nova.cargosRecrutadores, 'Recrutadores'); ckr(nova.principalGuildId, nova.cargosAdminPrincipal, 'Administração do principal'); ckr(nova.centralGuildId, nova.cargosAprovadores, 'Aprovadores');
  return nova;
}
const lerJson = (req, max = 64 * 1024) => new Promise((ok, no) => {
  let n = 0; const b = [];
  req.on('data', c => { n += c.length; if (n > max) { no(new Recusa('Corpo grande demais.')); req.destroy(); } else b.push(c); });
  req.on('end', () => { try { ok(b.length ? JSON.parse(Buffer.concat(b).toString('utf8')) : {}); } catch { no(new Recusa('JSON inválido.')); } });
  req.on('error', no);
});

/** Rotas do site. `h` traz { sendJson, sameOrigin } do server.js. Retorna true se tratou a rota. */
async function handleSite(ctx, url, h) {
  const p = url.pathname;
  const { req, res } = ctx;
  if (p === '/nvb-recrutamento' && req.method === 'GET') {
    let html;
    try { html = fs.readFileSync(path.join(__dirname, 'nvb-recrutamento.html')); } catch { h.sendJson(res, 404, { error: 'Página não encontrada.' }); return true; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Cache-Control': 'no-store' });
    res.end(html); return true;
  }
  if (!p.startsWith('/api/nvb-recrutamento/')) return false;
  const send = (s, b) => { h.sendJson(res, s, b); return true; };
  const u = ctx.session && ctx.session.u;
  if (!u || !ID_RE.test(String(u.id))) return send(401, { error: 'Entre com o Discord para acessar.' });
  if (!client || !db || !client.isReady()) return send(503, { error: 'O bot ainda não está pronto. Tente de novo em instantes.' });
  const niv = await nivel(u.id);
  if (!niv.acesso) return send(403, { error: 'Você não tem permissão para acessar o gerenciamento de recrutamento.' });
  const eu = { id: u.id, nome: cortar(u.global_name || u.username, 80) };
  const rota = p.slice('/api/nvb-recrutamento/'.length);
  const q = Object.fromEntries(url.searchParams);
  try {
    if (req.method !== 'GET' && !h.sameOrigin(req)) return send(403, { error: 'Origem não permitida.' });

    if (rota === 'eu' && req.method === 'GET') return send(200, { usuario: eu, admin: niv.admin, recrutador: niv.recrutador, aprovador: niv.aprovador, faltando: configFaltando() });
    if (rota === 'inscricoes' && req.method === 'GET') {
      const lista = filtrar(q);
      const pag = Math.max(1, Number(q.pagina) || 1); const lim = Math.min(100, Math.max(5, Number(q.limite) || 25));
      return send(200, { itens: lista.slice((pag - 1) * lim, pag * lim).map(linha), total: lista.length, pagina: pag, limite: lim, stats: estatisticas(), filtros: opcoesFiltro() });
    }
    if (rota === 'exportar' && req.method === 'GET') {
      const lista = filtrar(q);
      mutar(d => auditar('exportou relatório', eu, `${lista.length} inscrições (${q.formato === 'json' ? 'json' : 'csv'})`));
      const json = q.formato === 'json';
      const corpo = json ? JSON.stringify(lista, null, 2) : gerarCsv(lista);
      res.writeHead(200, { 'Content-Type': json ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="nvb-recrutamento.${json ? 'json' : 'csv'}"`, 'Cache-Control': 'no-store' });
      res.end(corpo); return true;
    }
    const m = rota.match(/^inscricoes\/(NVB-\d{4,})$/);
    if (m && req.method === 'GET') {
      const a = obter(m[1]);
      if (!a) return send(404, { error: 'Inscrição não encontrada.' });
      return send(200, { ...a, statusRotulo: ROTULO[a.status] });
    }
    if (rota === 'config' && req.method === 'GET') { if (!niv.admin) return send(403, { error: 'Somente administradores.' }); return send(200, { config: cfg() }); }
    if (rota === 'config' && req.method === 'PUT') {
      if (!niv.admin) return send(403, { error: 'Somente administradores.' });
      const nova = validarConfig(await lerJson(req));
      mutar(d => { d.config = { ...d.config, ...nova }; auditar('alterou a configuração', eu, 'IDs de servidores/canais/cargos'); });
      return send(200, { ok: true, config: cfg(), faltando: configFaltando() });
    }
    if (rota === 'guildas' && req.method === 'GET') {
      if (!niv.admin) return send(403, { error: 'Somente administradores.' });
      return send(200, { guildas: [...client.guilds.cache.values()].map(g => ({ id: g.id, nome: g.name })) });
    }
    if (rota === 'recursos' && req.method === 'GET') {
      if (!niv.admin) return send(403, { error: 'Somente administradores.' });
      const g = client.guilds.cache.get(String(q.guild || ''));
      if (!g) return send(404, { error: 'Servidor não encontrado.' });
      return send(200, {
        canais: [...g.channels.cache.values()].filter(c => c.isTextBased() && !c.isThread?.() && c.type !== ChannelType.GuildVoice).map(c => ({ id: c.id, nome: c.name })).sort((a, b) => a.nome.localeCompare(b.nome)),
        categorias: [...g.channels.cache.values()].filter(c => c.type === ChannelType.GuildCategory).map(c => ({ id: c.id, nome: c.name })),
        cargos: [...g.roles.cache.values()].filter(r => r.id !== g.id && !r.managed).map(r => ({ id: r.id, nome: r.name })).sort((a, b) => a.nome.localeCompare(b.nome)),
      });
    }
    if (rota === 'painel' && req.method === 'POST') {
      if (!niv.admin) return send(403, { error: 'Somente administradores.' });
      const b = await lerJson(req);
      if (!ID_RE.test(String(b.canalId || ''))) throw new Recusa('Escolha o canal do painel.');
      await publicarPainel(String(b.canalId), eu);
      return send(200, { ok: true });
    }
    return send(404, { error: 'Rota não encontrada.' });
  } catch (e) {
    if (e instanceof Recusa) return send(400, { error: e.message });
    console.error('[nvb-recrutamento] erro na API:', e);
    return send(500, { error: 'Erro interno ao processar o pedido.' });
  }
}

// ───────────────────────── Inicialização ─────────────────────────
function init(c, { DATA_DIR }) {
  client = c;
  DB_FILE = path.join(DATA_DIR, 'nvb-recrutamento.json');
  db = carregar();
  salvar(); // garante o arquivo (e a cópia .bak) desde o início
  const n = Object.keys(db.inscricoes).length;
  log(`banco carregado: ${n} inscrição(ões) em ${DB_FILE}`);
  c.once('ready', () => { reconciliar(); });
  if (timer) clearInterval(timer);
  timer = setInterval(() => reconciliar().catch(() => {}), 5 * 60 * 1000);
  timer.unref?.();
}

module.exports = { init, tratar, handleSite, comandoSlash, _teste: { get db() { return db; }, mutar, filtrar, gerarCsv, estatisticas, nivel, configFaltando, reconciliar } };

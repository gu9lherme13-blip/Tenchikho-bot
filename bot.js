require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, ChannelType, EmbedBuilder, PermissionFlagsBits, AuditLogEvent,
  ButtonBuilder, ButtonStyle, ActionRowBuilder, StringSelectMenuBuilder, UserSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle, AttachmentBuilder, Events,
} = require('discord.js');
const EFEMERA = 64; // flag de resposta visível só para quem clicou
const { COMMANDS: COMANDOS_ENTRETENIMENTO, tratarEntretenimento, tratarBotaoEntretenimento } = require('./entretenimento');
const { COMMANDS_INTERACOES, tratarInteracao } = require('./interacoes');
const { comandoIA, tratarIA } = require('./ia');
const { CARD: CARD_BV, gerarCardBoasVindas, montarBoasVindas } = require('./boasvindas-card');

const { DISCORD_TOKEN, CLIENT_ID, DISCORD_CLIENT_SECRET, PUBLIC_URL } = process.env;
process.on('unhandledRejection', e => console.error('Promessa sem tratamento:', (e && e.message) || e));
process.on('uncaughtException', e => console.error('Erro não tratado:', (e && e.stack) || e));
const FALTANDO = Object.entries({ DISCORD_TOKEN, CLIENT_ID, DISCORD_CLIENT_SECRET, PUBLIC_URL }).filter(([, v]) => !v).map(([n]) => n);
if (FALTANDO.length) {
  // Em vez de fechar (o Render ficaria reiniciando sem explicar nada), sobe só um aviso em /health.
  console.error(`Faltam variáveis de ambiente: ${FALTANDO.join(', ')}. Cadastre em Environment e reinicie.`);
  module.exports = {
    app: (req, res) => { res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify({ ok: false, bot: false, erro: 'Variáveis de ambiente faltando', faltando: FALTANDO })); },
    client: { isReady: () => false, ws: { ping: null } },
    estadoBot: { erro: `Faltam variáveis: ${FALTANDO.join(', ')}`, tentativas: 0 },
  };
  return;
}

const BASE = PUBLIC_URL.replace(/\/+$/, '');
const PREFIXO = (() => { try { return new URL(BASE).pathname.replace(/\/+$/, ''); } catch { return ''; } })();
const REDIRECT_URI = `${BASE}/auth/callback`;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Funções exibidas no painel. "implementada" indica se já tem comportamento no bot.
const FUNCOES = [
  { chave: 'chamada', nome: 'Chamada', implementada: false },
  { chave: 'ticket', nome: 'Ticket', implementada: true },
  { chave: 'moderacao', nome: 'Moderação', implementada: true },
  { chave: 'boasvindas', nome: 'Boas vindas', implementada: true },
  { chave: 'aniversario', nome: 'Aniversário', implementada: true },
  { chave: 'saida', nome: 'Saída', implementada: true },
  { chave: 'autocargo', nome: 'Auto cargo', implementada: true },
  { chave: 'games', nome: 'Games', implementada: true },
  { chave: 'recrutamento', nome: 'Recrutamento', implementada: true },
  { chave: 'cargo', nome: 'Cargos de função', implementada: true },
  { chave: 'roblox', nome: 'Roblox', implementada: true },
].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

// Campos aceitos por função. Qualquer outro campo é ignorado.
const CAMPOS = {
  boasvindas: {
    canalId: 'id', mensagem: 'texto', embed: 'bool', cargoId: 'id', dm: 'bool', mensagemDm: 'texto',
    tituloCartao: 'titulo', subtituloCartao: 'curto', textoCartao: 'texto', rodapeCartao: 'curto',
    corMoldura: 'cor', fotoUrl: 'texto', fotoDados: 'imagem', removerFoto: 'bool',
    corBordas: 'cor', corEfeitos: 'cor', corIcones: 'cor', corTitulo: 'cor', corMembro: 'cor', corMensagem: 'cor', corData: 'cor', corFundo: 'cor',
    efeitos: 'bool', textoMembro: 'curto', corFaixa1: 'cor', corFaixa2: 'cor', corFaixa3: 'cor', dataTexto: 'curto', desligado: 'bool',
    canalAnuncioId: 'id', textoAnuncio: 'texto',
  },
  avisos: { canalId: 'id' },
    ticket: { canalPainelId: 'id', categoriaId: 'id', cargoEquipeId: 'ids', tituloPainel: 'titulo', textoPainel: 'texto', opcoes: 'enorme', textoBotao: 'curto', textoBotaoFechar: 'curto', mensagemAbertura: 'texto' },
  aniversario: { canalId: 'id', horaPostagem: 'curto', mensagem: 'texto' },
  saida: { canalId: 'id', formato: 'curto', mensagem: 'texto', tituloEmbed: 'curto', logsCanalId: 'id' },
  moderacao: { logsCanalId: 'id', cargosIds: 'ids' },
  games: { categoriaId: 'id', canalMatematicaId: 'id', canalCacaId: 'id', canalResultadosId: 'id', canalXadrezId: 'id', canalDamaId: 'id', tituloEstatisticas: 'titulo', arquivoEstatisticas: 'curto', nomeMatematica: 'curto' },
  recrutamento: {
    servidorDestinoId: 'id', canalId: 'id', canalAprovacoesId: 'id', cargosAvaliamIds: 'ids',
    mensagemAprovacao: 'texto', mensagemRecusa: 'texto',
  },
  cargo: { canalPaginaId: 'id', servidorDestinoId: 'id', canalId: 'id', canalAprovacoesId: 'id', servidorHistoricoId: 'id', canalHistoricoId: 'id', cargosAvaliamIds: 'ids', cargosAtivos: 'ids', mensagemAprovacao: 'texto', mensagemRecusa: 'texto' },
};
const LIMITE_TEXTO = 500;

// ---------- configuração em disco (gravação atômica) ----------
function lerConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}
function salvarConfig(cfg) {
  const tmp = CONFIG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
  fs.renameSync(tmp, CONFIG_FILE);
}
function configDaFuncao(guildId, chave) {
  return lerConfig()[guildId]?.[chave] || { ativa: false, campos: {} };
}

// ---------- bot ----------
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    ...(process.env.MESSAGE_CONTENT === '1' ? [GatewayIntentBits.MessageContent] : []),
  ],
});

// ── Recrutamento NVB (bot + site no mesmo banco) ──
const nvbRecrutamento = require('./nvbrecrutamento.js');
try { nvbRecrutamento.init(client, { DATA_DIR }); } catch (e) { console.error('[nvb-recrutamento] não iniciou:', e.message); }

client.once(Events.ClientReady, c => console.log(`Tenchiko conectado como ${c.user.tag}`));
client.once(Events.ClientReady, async c => {
  try {
    const comandos = [
      {
        name: 'avatar',
        description: 'Mostra o avatar de um jogador do Roblox',
        options: [{ name: 'nick', description: 'Nome de usuário do Roblox', type: 3, required: true }],
      },
      {
        name: 'mod',
        description: 'Ações de moderação',
        options: [
          { name: 'avisar', description: 'Registra uma advertência', type: 1, options: [
            { name: 'usuario', description: 'Membro', type: 6, required: true },
            { name: 'motivo', description: 'Motivo', type: 3, required: true },
          ] },
          { name: 'silenciar', description: 'Silencia um membro por um tempo', type: 1, options: [
            { name: 'usuario', description: 'Membro', type: 6, required: true },
            { name: 'minutos', description: 'Tempo em minutos (1 a 40320)', type: 4, required: true, min_value: 1, max_value: 40320 },
            { name: 'motivo', description: 'Motivo', type: 3, required: true },
          ] },
          { name: 'limpar', description: 'Apaga mensagens do canal atual', type: 1, options: [
            { name: 'quantidade', description: 'Quantas mensagens (1 a 100)', type: 4, required: true, min_value: 1, max_value: 100 },
          ] },
          { name: 'bloquear', description: 'Impede que membros enviem mensagens neste canal', type: 1, options: [] },
          { name: 'desbloquear', description: 'Libera o envio de mensagens neste canal', type: 1, options: [] },
        ],
      },
      {
        name: 'aniversario',
        description: 'Registra o seu aniversário no servidor',
        options: [{ name: 'data', description: 'Dia e mês, no formato DD/MM (ex: 05/03)', type: 3, required: true }],
      },
      {
        name: 'aniversarios',
        description: 'Mostra os aniversários do servidor para todo mundo',
        options: [],
      },
      {
        name: 'estatisticas',
        description: 'Mostra o gráfico e a tabela com todos os jogadores dos Games',
        options: [],
      },
      {
        name: 'premiar',
        description: 'Registra e anuncia uma premiação (admin)',
        options: [
          { name: 'titulo', description: 'Nome da premiação (ex.: Campeão do mês)', type: 3, required: true },
          { name: 'vencedor', description: 'Quem ganhou', type: 6, required: true },
          { name: 'premio', description: 'O que a pessoa ganhou', type: 3, required: true },
          { name: 'cargo', description: 'Cargo para dar ao vencedor (opcional)', type: 8, required: false },
          { name: 'motivo', description: 'Motivo (opcional)', type: 3, required: false },
        ],
      },
      {
        name: 'recrutamento',
        description: 'Publica o painel de recrutamento neste canal (admin)',
        options: [],
      },
      nvbRecrutamento.comandoSlash,
      {
        name: 'cargo',
        description: 'Publica a página com os cargos de função da NVB (admin)',
        options: [],
      },
      ...COMANDOS_ENTRETENIMENTO,
      ...COMMANDS_INTERACOES,
      comandoIA,
    ];

    // Remove comandos globais antigos/stale e registra somente os comandos
    // atuais diretamente nos servidores. Isso evita que comandos removidos
    // como /acordar e /anime continuem aparecendo e retornando "não respondeu".
    await c.application.commands.set([]);
    const resultados = await Promise.allSettled(
      [...c.guilds.cache.values()].map(guild => guild.commands.set(comandos))
    );
    const falhas = resultados.filter(r => r.status === 'rejected');
    console.log(`Comandos registrados em ${resultados.length - falhas.length}/${resultados.length} servidor(es).`);
    for (const falha of falhas) console.error('Falha ao registrar comandos em servidor:', falha.reason?.message || falha.reason);
  } catch (e) {
    console.error('Falha ao registrar comandos:', e.message);
  }
  setInterval(() => checarAniversarios().catch(e => console.error('Aniversários:', e.message)), 60 * 1000);
});

// ---------- cartão de Boas-vindas em imagem ----------
function caminhoArredondado(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------- cartão de boas-vindas (estilo neon) ----------
// Cores e textos padrão. Manter igual ao PADRAO do cartao.html.
const BV_PADRAO = {
  corBordas: '#8b3dff', corEfeitos: '#b57bff', corIcones: '#9b6bff', corTitulo: '#a98bff',
  corMembro: '#c26bff', corMensagem: '#cdb4ff', corData: '#d9b8ff', corFundo: '#000000',
  tituloCartao: 'SEJA BEM-VINDO', textoMembro: '@MEMBRO',
  textoCartao: 'A NOSSA LINHAGEM NVB AGRADECE MUITO TER ENTRADO.',
};
// Quatro cartões com o mesmo visual e o mesmo editor: entrada, saída, DM de entrada e DM de saída.
const BV_TIPOS = {
  entrada:   { chave: 'boasvindas',     titulo: 'SEJA BEM-VINDO', texto: BV_PADRAO.textoCartao, agora: false, mensagem: 'Bem-vindo(a), {membro}!', dm: false },
  saida:     { chave: 'cartaoSaida',    titulo: 'ATÉ LOGO', texto: 'SENTIREMOS SUA FALTA. VOLTE SEMPRE!', agora: true, mensagem: '{membro} saiu do servidor.', dm: false },
  dmentrada: { chave: 'cartaoDmEntrada', titulo: 'SEJA BEM-VINDO', texto: 'QUE BOM TER VOCÊ CONOSCO! QUALQUER DÚVIDA, CHAME A EQUIPE.', agora: false, mensagem: 'Olá, {membro}! Bem-vindo(a) ao {servidor}!', dm: true },
  dmsaida:   { chave: 'cartaoDmSaida',  titulo: 'ATÉ LOGO', texto: 'FOI BOM TER VOCÊ POR AQUI. AS PORTAS CONTINUAM ABERTAS!', agora: true, mensagem: 'Poxa, {membro}! Que pena que você saiu do {servidor}.', dm: true },
};
const tipoValido = t => (BV_TIPOS[t] ? t : 'entrada');
const BV_CORES = ['corBordas', 'corEfeitos', 'corIcones', 'corTitulo', 'corMembro', 'corMensagem', 'corData', 'corFundo'];
const BV_FONTE_TITULO = '"Cinzel", "Trajan Pro", "DejaVu Serif", "Liberation Serif", "Times New Roman", serif';
const BV_FONTE_TEXTO = '"Segoe UI", "DejaVu Sans", "Liberation Sans", Arial, sans-serif';

function bvCor(c, chave) {
  const ok = v => /^#[0-9a-fA-F]{6}$/.test(v || '');
  if (ok(c?.[chave])) return c[chave];
  if (chave === 'corBordas' && ok(c?.corMoldura)) return c.corMoldura; // compatível com o campo antigo
  return BV_PADRAO[chave];
}

function clarear(hex, t) {
  const n = parseInt(hex.slice(1), 16);
  const m = v => Math.round(v + (255 - v) * t);
  return `rgb(${m((n >> 16) & 255)},${m((n >> 8) & 255)},${m(n & 255)})`;
}

function caminhoChanfrado(ctx, x, y, w, h, c) {
  ctx.beginPath();
  ctx.moveTo(x + c, y);
  ctx.lineTo(x + w - c, y);
  ctx.lineTo(x + w, y + c);
  ctx.lineTo(x + w, y + h - c);
  ctx.lineTo(x + w - c, y + h);
  ctx.lineTo(x + c, y + h);
  ctx.lineTo(x, y + h - c);
  ctx.lineTo(x, y + c);
  ctx.closePath();
}

// Traço neon: brilho colorido + núcleo mais claro.
function traçoNeon(ctx, cor, largura, fx) {
  ctx.save();
  ctx.strokeStyle = cor;
  ctx.lineWidth = largura;
  if (fx) { ctx.shadowColor = cor; ctx.shadowBlur = largura * 5; }
  ctx.stroke();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = clarear(cor, 0.6);
  ctx.lineWidth = Math.max(1, largura / 3);
  ctx.stroke();
  ctx.restore();
}

function estrela(ctx, x, y, r, cor, fx) {
  ctx.save();
  ctx.fillStyle = clarear(cor, 0.35);
  if (fx) { ctx.shadowColor = cor; ctx.shadowBlur = r * 1.6; }
  const k = r * 0.14;
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x + k, y - k, x + r, y);
  ctx.quadraticCurveTo(x + k, y + k, x, y + r);
  ctx.quadraticCurveTo(x - k, y + k, x - r, y);
  ctx.quadraticCurveTo(x - k, y - k, x, y - r);
  ctx.fill();
  ctx.restore();
}

function losango(ctx, x, y, w, h, cor, fx) {
  ctx.save();
  if (fx) { ctx.shadowColor = cor; ctx.shadowBlur = 22; }
  const g = ctx.createLinearGradient(x, y - h, x, y + h);
  g.addColorStop(0, clarear(cor, 0.5));
  g.addColorStop(0.5, cor);
  g.addColorStop(1, clarear(cor, 0.25));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x - w, y);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = clarear(cor, 0.75);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y - h * 0.55);
  ctx.lineTo(x + w * 0.4, y);
  ctx.lineTo(x, y + h * 0.55);
  ctx.lineTo(x - w * 0.4, y);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

// Raios de partículas nas laterais da área da imagem (só quando os efeitos estão ligados).
function raiosDePontos(ctx, x0, y0, w, h, cor) {
  let s = 20260101;
  const rnd = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  ctx.save();
  for (const lado of [0, 1]) {
    const g = ctx.createLinearGradient(lado ? x0 + w : x0, 0, lado ? x0 + w - 170 : x0 + 170, 0);
    g.addColorStop(0, cor + '40');
    g.addColorStop(1, cor + '00');
    ctx.fillStyle = g;
    ctx.fillRect(lado ? x0 + w - 170 : x0, y0, 170, h);
  }
  ctx.fillStyle = cor;
  ctx.strokeStyle = cor;
  for (const lado of [0, 1]) {
    for (let i = 0; i < 18; i++) {
      let x = lado ? x0 + w : x0;
      let y = y0 + rnd() * h;
      let ang = (lado ? Math.PI : 0) + (rnd() - 0.5) * 1.5;
      const passos = 14 + Math.floor(rnd() * 24);
      let ant = null;
      for (let p = 0; p < passos; p++) {
        ang += (rnd() - 0.5) * 0.8;
        const d = 7 + rnd() * 10;
        x += Math.cos(ang) * d;
        y += Math.sin(ang) * d;
        if (x < x0 || x > x0 + w || y < y0 || y > y0 + h) break;
        const fade = 1 - p / passos;
        for (let k = 0; k < 4; k++) {
          ctx.globalAlpha = Math.min(1, 0.1 + 0.8 * fade * rnd());
          ctx.beginPath();
          ctx.arc(x + (rnd() - 0.5) * 16, y + (rnd() - 0.5) * 16, 0.7 + rnd() * 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
        if (ant) {
          ctx.globalAlpha = 0.18 * fade;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(ant[0], ant[1]);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        ant = [x, y];
      }
    }
  }
  ctx.restore();
}

function quebrarPorLargura(ctx, texto, maxLargura) {
  const linhas = [];
  let atual = '';
  for (const palavra of String(texto).split(/\s+/).filter(Boolean)) {
    const tentativa = atual ? `${atual} ${palavra}` : palavra;
    if (atual && ctx.measureText(tentativa).width > maxLargura) {
      linhas.push(atual);
      atual = palavra;
    } else {
      atual = tentativa;
    }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

// Desenha uma linha de texto centralizada, reduzindo a fonte até caber na largura.
function textoCentral(ctx, texto, cx, y, { fonte, tamanho, cor, maxLargura, peso = 'bold', brilho = false }) {
  let t = tamanho;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (;;) {
    ctx.font = `${peso} ${t}px ${fonte}`;
    if (ctx.measureText(texto).width <= maxLargura || t <= 14) break;
    t -= 2;
  }
  const largura = ctx.measureText(texto).width;
  ctx.fillStyle = cor;
  if (brilho) { ctx.shadowColor = cor; ctx.shadowBlur = 18; }
  ctx.fillText(texto, cx, y);
  ctx.restore();
  return largura;
}

function dataEntradaTexto(data) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(data || new Date()).map(x => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} às ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

function relogio(ctx, x, y, r, cor, fx) {
  ctx.save();
  ctx.strokeStyle = cor;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  if (fx) { ctx.shadowColor = cor; ctx.shadowBlur = 10; }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, y - r * 0.55);
  ctx.lineTo(x, y);
  ctx.lineTo(x + r * 0.42, y + r * 0.3);
  ctx.stroke();
  ctx.restore();
}

async function gerarCartaoBoasVindas(member, c = {}) {
  // Entrada no servidor (envio, teste e pré-visualização) usa o card novo.
  if (!c.tipo || c.tipo === 'entrada') return gerarCardBoasVindas(member, BV_FONTE_TEXTO, c);
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const W = 1024, H = 1536;
  const fx = c.efeitos !== false;
  const cor = Object.fromEntries(BV_CORES.map(k => [k, bvCor(c, k)]));
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = cor.corFundo;
  ctx.fillRect(0, 0, W, H);

  // painéis: imagem (em cima) e texto (embaixo)
  const PX = 92, PW = W - 184;
  const IMG = { y: 92, h: 790 };
  const TXT = { y: 940, h: 465 };

  // imagem do topo (foto escolhida ou efeito padrão)
  ctx.save();
  caminhoChanfrado(ctx, PX, IMG.y, PW, IMG.h, 48);
  ctx.clip();
  const origem = c.fotoBuffer || c.fotoArquivo || c.fotoUrl;
  let temFoto = false;
  if (origem) {
    try {
      const foto = await loadImage(origem);
      const escala = Math.max(PW / foto.width, IMG.h / foto.height);
      const fw = foto.width * escala, fh = foto.height * escala;
      ctx.drawImage(foto, PX + (PW - fw) / 2, IMG.y + (IMG.h - fh) / 2, fw, fh);
      temFoto = true;
    } catch (e) {
      console.error('Cartão: imagem não carregou:', e.message);
    }
  }
  if (!temFoto && fx) raiosDePontos(ctx, PX, IMG.y, PW, IMG.h, cor.corEfeitos);
  ctx.restore();

  // molduras
  caminhoChanfrado(ctx, 18, 18, W - 36, H - 36, 64);
  traçoNeon(ctx, cor.corBordas, 3, fx);
  caminhoChanfrado(ctx, 42, 42, W - 84, H - 84, 48);
  traçoNeon(ctx, cor.corBordas, 6, fx);
  for (const area of [IMG, TXT]) {
    caminhoChanfrado(ctx, PX, area.y, PW, area.h, 48);
    traçoNeon(ctx, cor.corBordas, 5, fx);
    caminhoChanfrado(ctx, PX + 12, area.y + 12, PW - 24, area.h - 24, 38);
    ctx.save();
    ctx.globalAlpha = 0.55;
    traçoNeon(ctx, cor.corBordas, 2, false);
    ctx.restore();
  }

  // ornamentos (efeitos)
  losango(ctx, W / 2, 42, 20, 38, cor.corEfeitos, fx);
  losango(ctx, W / 2, 911, 20, 40, cor.corEfeitos, fx);
  losango(ctx, W / 2, H - 42, 20, 38, cor.corEfeitos, fx);
  for (const [x, y, r] of [[300, 46, 18], [724, 46, 18], [46, 365, 24], [978, 365, 24], [46, 720, 24], [978, 720, 24],
    [82, 940, 22], [942, 940, 22], [46, 1100, 20], [978, 1100, 20]]) estrela(ctx, x, y, r, cor.corEfeitos, fx);
  ctx.save();
  ctx.strokeStyle = cor.corBordas;
  ctx.globalAlpha = 0.8;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PX + 40, 911); ctx.lineTo(W / 2 - 60, 911);
  ctx.moveTo(W / 2 + 60, 911); ctx.lineTo(PX + PW - 40, 911);
  ctx.stroke();
  ctx.restore();

  // ícone de perfil (avatar circular)
  const ax = 262, ay = TXT.y + TXT.h / 2, r = 106;
  if (fx) {
    ctx.save();
    ctx.strokeStyle = cor.corEfeitos;
    for (const [dr, a] of [[22, 0.55], [34, 0.35], [46, 0.2]]) {
      ctx.globalAlpha = a;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ax, ay, r + dr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  let imgAvatar = null;
  try { imgAvatar = await loadImage(member.displayAvatarURL({ extension: 'png', size: 512 })); } catch (e) { console.error('Cartão: avatar:', e.message); }
  ctx.save();
  ctx.beginPath();
  ctx.arc(ax, ay, r - 6, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (imgAvatar) ctx.drawImage(imgAvatar, ax - r + 6, ay - r + 6, 2 * r - 12, 2 * r - 12);
  else { ctx.fillStyle = cor.corIcones; ctx.fillRect(ax - r, ay - r, 2 * r, 2 * r); }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(ax, ay, r, 0, Math.PI * 2);
  traçoNeon(ctx, cor.corIcones, 7, fx);

  // textos (lado direito)
  const tx = 662, tw = 500;
  const TP = BV_TIPOS[tipoValido(c.tipo)];
  const titulo = String(c.tituloCartao || TP.titulo).toUpperCase().slice(0, 40);
  ctx.save();
  const linhaTopo = ctx.createLinearGradient(tx - tw / 2, 0, tx + tw / 2, 0);
  linhaTopo.addColorStop(0, cor.corBordas + '00');
  linhaTopo.addColorStop(0.5, cor.corBordas);
  linhaTopo.addColorStop(1, cor.corBordas + '00');
  ctx.fillStyle = linhaTopo;
  ctx.fillRect(tx - tw / 2, TXT.y + 62, tw, 2);
  ctx.restore();
  textoCentral(ctx, titulo, tx, TXT.y + 150, { fonte: BV_FONTE_TITULO, tamanho: 84, cor: cor.corTitulo, maxLargura: tw, brilho: fx });

  const nome = String(member.user?.username || 'membro').toUpperCase();
  let textoMembro = String(c.textoMembro || BV_PADRAO.textoMembro).trim().toUpperCase();
  textoMembro = /^@?MEMBRO$/.test(textoMembro) ? `@${nome}` : textoMembro.replaceAll('{MEMBRO}', nome);
  textoCentral(ctx, textoMembro.slice(0, 40), tx, TXT.y + 222, { fonte: BV_FONTE_TITULO, tamanho: 54, cor: cor.corMembro, maxLargura: tw, brilho: fx });

  // divisor com pequenos losangos nas pontas
  const dy = TXT.y + 254;
  ctx.save();
  ctx.strokeStyle = cor.corBordas;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(tx - tw / 2 + 14, dy);
  ctx.lineTo(tx + tw / 2 - 14, dy);
  ctx.stroke();
  ctx.restore();
  estrela(ctx, tx - tw / 2 + 6, dy, 11, cor.corEfeitos, fx);
  estrela(ctx, tx + tw / 2 - 6, dy, 11, cor.corEfeitos, fx);

  // mensagem (até 3 linhas)
  const mensagem = String(c.textoCartao || TP.texto).toUpperCase().slice(0, 160);
  let tam = 36, linhas = [];
  for (; tam >= 22; tam -= 2) {
    ctx.font = `bold ${tam}px ${BV_FONTE_TEXTO}`;
    linhas = quebrarPorLargura(ctx, mensagem, tw);
    if (linhas.length <= 3) break;
  }
  linhas = linhas.slice(0, 3);
  let ly = TXT.y + 306;
  for (const linha of linhas) {
    textoCentral(ctx, linha, tx, ly, { fonte: BV_FONTE_TEXTO, tamanho: tam, cor: cor.corMensagem, maxLargura: tw });
    ly += Math.round(tam * 1.22);
  }

  // data e horário (juntos, com relógio)
  const dataTexto = dataEntradaTexto(TP.agora ? new Date() : (member.joinedAt || new Date())); // data e hora sempre automáticas
  ctx.font = `bold 36px ${BV_FONTE_TEXTO}`;
  const larg = Math.min(ctx.measureText(dataTexto).width, tw - 60);
  const inicio = tx - (larg + 62) / 2;
  relogio(ctx, inicio + 22, TXT.y + 413, 22, cor.corIcones, fx);
  textoCentral(ctx, dataTexto, inicio + 62 + larg / 2, TXT.y + 426, { fonte: BV_FONTE_TEXTO, tamanho: 36, cor: cor.corData, maxLargura: tw - 60 });

  // assinatura fixa: TENCHIKHO (branco, pequeno, sempre no rodapé)
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold 22px ${BV_FONTE_TEXTO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (typeof ctx.letterSpacing !== 'undefined') ctx.letterSpacing = '3px';
  ctx.fillText('TENCHIKHO', W / 2, 1452);
  ctx.restore();
  estrela(ctx, W / 2 - 118, 1445, 9, cor.corEfeitos, fx);
  estrela(ctx, W / 2 + 118, 1445, 9, cor.corEfeitos, fx);

  return canvas.encode('png');
}

// Monta o texto que vai junto do cartão (com {membro} e {servidor}).
function textoDoCartao(c, tipo, member, paraDm) {
  const T = BV_TIPOS[tipoValido(tipo)];
  const modelo = c.mensagem || T.mensagem;
  const nome = member.displayName || member.user?.username || 'membro';
  return modelo.replace(/\{membro\}/gi, paraDm ? nome : `<@${member.id}>`).replaceAll('{servidor}', member.guild?.name || 'servidor');
}
// Gera o cartão e envia num canal (destino = canal) ou por DM (destino = 'dm').
async function enviarCartaoMembro(member, tipo, destino, c, prefixo = '') {
  const t = tipoValido(tipo);
  const content = prefixo + textoDoCartao(c, t, member, destino === 'dm');
  if (destino === 'dm') return member.send({ content }); // DM: só mensagem, sem cartão
  if (t === 'entrada') return destino.send({ content, ...montarBoasVindas(member, c), allowedMentions: { parse: [] } });
  const png = await gerarCartaoBoasVindas(member, { ...c, tipo: t });
  const arquivo = [{ attachment: png, name: t.startsWith('saida') || t === 'dmsaida' ? 'ate-logo.png' : 'boas-vindas.png' }];
  return destino.send({ content, files: arquivo, allowedMentions: { parse: [] } });
}

client.on('guildMemberAdd', async member => {
  const dmCard = configDaFuncao(member.guild.id, 'cartaoDmEntrada');
  if (dmCard.ativa) await enviarCartaoMembro(member, 'dmentrada', 'dm', dmCard.campos || {}).catch(e => console.error('DM de entrada:', e.message));
  const cfg = configDaFuncao(member.guild.id, 'boasvindas');
  if (!cfg.ativa && !CARD_BV.canalId) return;
  const c = { ...(cfg.ativa ? cfg.campos : {}) };
  if (CARD_BV.canalId) c.canalId = CARD_BV.canalId;
  const modelo = '{membro}'; // o texto agora está dentro do card
  const texto = modelo.replaceAll('{membro}', `<@${member.id}>`);

  const canalId = CARD_BV.canalId || c.canalId;
  if (canalId) {
    const canal = member.guild.channels.cache.get(canalId);
    if (canal && canal.isTextBased()) {
      let payload = { content: texto, allowedMentions: { users: [member.id] } };
      try {
        Object.assign(payload, montarBoasVindas(member, c));
      } catch (e) {
        console.error('Cartão de boas-vindas (imagem):', e.message);
      }
      await canal.send(payload).catch(e => console.error('Boas-vindas:', e.message));
    }
  }

  if (c.canalAnuncioId) {
    const canalAnuncio = member.guild.channels.cache.get(c.canalAnuncioId);
    if (canalAnuncio && canalAnuncio.isTextBased()) {
      const textoAnuncio = (c.textoAnuncio || 'Boas-vindas ao NVB, seja bem-vindo(a), {membro}!').replaceAll('{membro}', `<@${member.id}>`);
      await canalAnuncio.send({ content: textoAnuncio, allowedMentions: { users: [member.id] } })
        .catch(e => console.error('Anúncio de entrada:', e.message));
    }
  }

  if (c.cargoId) {
    await member.roles.add(c.cargoId).catch(e => console.error('Boas-vindas cargo:', e.message));
  }

  if (c.dm && !dmCard.ativa) {
    const dmTexto = (c.mensagemDm || 'Bem-vindo(a) ao servidor!').replaceAll('{membro}', member.user.username);
    await member.send({ content: dmTexto }).catch(() => {});
  }
});


// ---------- tickets ----------
function parseOpcoes(texto) {
  return (texto || '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 25).map(l => {
    const partes = l.split('|');
    const label = (partes[0] || '').trim().slice(0, 100);
    const description = (partes[1] || '').trim().slice(0, 100);
    const mensagem = partes.slice(2).join('|').trim().replace(/\\n/g, '\n').slice(0, 4000);
    return { label, description: description || undefined, mensagem: mensagem || undefined };
  }).filter(o => o.label);
}

function idTicketNovo() {
  return crypto.randomBytes(6).toString('hex');
}

function normalizaTicketConfig(campos) {
  const v = validarCampos('ticket', campos || {});
  if (!v.ok) throw new Error(v.erro);
  return v.valor;
}

function ticketsDaGuild(guildId) {
  const cfg = configDaFuncao(guildId, 'ticket');
  const salvos = Array.isArray(cfg.tickets) ? cfg.tickets : [];
  // Compatibilidade com versões antigas que tinham apenas um painel.
  if (!salvos.length && cfg.campos?.canalPainelId) {
    return [{ id: 'legacy', ...cfg.campos }];
  }
  return salvos;
}

function salvarTicketsGuild(guildId, tickets, ativa = true) {
  const cfg = lerConfig();
  cfg[guildId] = cfg[guildId] || {};
  const atual = cfg[guildId].ticket || {};
  cfg[guildId].ticket = {
    ativa: ativa ?? !!atual.ativa,
    campos: atual.campos || {},
    tickets,
  };
  salvarConfig(cfg);
}

async function publicarPainelTicket(guild, campos, ticketId) {
  const canal = guild.channels.cache.get(campos.canalPainelId);
  if (!canal || !canal.isTextBased()) throw new Error('canal do painel inválido.');
  const cartao = new EmbedBuilder()
    .setTitle(campos.tituloPainel || '🎫 Atendimento')
    .setDescription(campos.textoPainel || 'Clique no botão para abrir um ticket privado com a equipe.')
    .setColor(0x3970ac);

  const lista = parseOpcoes(campos.opcoes);
  const linha = lista.length
    ? new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(`ticket:menu:${ticketId}`)
          .setPlaceholder('Selecione uma opção abaixo...')
          .addOptions(lista.map((o, idx) => ({ label: o.label, value: `op:${idx}`, description: o.description })))
      )
    : new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`ticket:abrir:${ticketId}`)
          .setLabel(campos.textoBotao || '🎫 Abrir ticket')
          .setStyle(ButtonStyle.Primary)
      );

  const payload = { embeds: [cartao], components: [linha] };
  if (campos.painelMsgId) {
    const antiga = await canal.messages.fetch(campos.painelMsgId).catch(() => null);
    if (antiga) {
      try { await antiga.edit(payload); return antiga.id; }
      catch (e) { console.error('Painel de tickets (editar):', e.message); }
    }
  }
  const nova = await canal.send(payload);
  return nova.id;
}

function normalizaCargos(x) {
  return Array.isArray(x) ? x : (x ? [x] : []);
}

// Histórico de todos os tickets (atendimento, parceria e denúncia), em um servidor e canal escolhidos.
function historicoTicketsCfg(gid) { return lerConfig()[gid]?.historicoTickets || {}; }
async function enviarHistoricoTicket(gid, canalTicket, titulo, cor, porUsuario, tipo) {
  const cfg = historicoTicketsCfg(gid);
  if (!cfg.canalId) return;
  const servidor = cfg.servidorId ? client.guilds.cache.get(cfg.servidorId) : null;
  if (!servidor) return;
  const canal = await servidor.channels.fetch(cfg.canalId).catch(() => null);
  if (!canal || !canal.isTextBased()) return;
  const origem = client.guilds.cache.get(gid);
  const embed = new EmbedBuilder()
    .setColor(cor)
    .setTitle(titulo)
    .addFields(
      { name: 'Ticket', value: `#${canalTicket.name}`.slice(0, 1024), inline: true },
      { name: 'Tipo', value: String(tipo || 'Ticket').slice(0, 1024), inline: true },
      { name: 'Servidor', value: (origem ? origem.name : gid).slice(0, 1024), inline: true },
      { name: 'Por', value: porUsuario ? `<@${porUsuario}>` : '-', inline: true },
    )
    .setTimestamp(new Date());
  await canal.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

async function abrirTicket(i, campos, opcao) {
  const tipo = opcao?.label || null;
  const guild = i.guild;
  const existente = guild.channels.cache.find(c => c.topic === `ticket:${i.user.id}`);
  if (existente) return i.reply({ content: `Você já tem um ticket aberto: <#${existente.id}>`, flags: EFEMERA });
  await i.deferReply({ flags: EFEMERA });
  const permissoesMembro = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory];
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: i.user.id, allow: permissoesMembro },
    { id: client.user.id, allow: [...permissoesMembro, PermissionFlagsBits.ManageChannels] },
  ];
  for (const cid of normalizaCargos(campos.cargoEquipeId)) overwrites.push({ id: cid, allow: permissoesMembro });
  const cfgTodos = lerConfig();
  cfgTodos[guild.id] = cfgTodos[guild.id] || {};
  const numero = (cfgTodos[guild.id].ticketNumero || 0) + 1;
  cfgTodos[guild.id].ticketNumero = numero;
  salvarConfig(cfgTodos);
  const numeroTxt = String(numero).padStart(3, '0');
  const nomeBase = [`ticket-${numeroTxt}`, tipo].filter(Boolean).join('-');
  const nome = nomeBase.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').slice(0, 90);
  const canal = await guild.channels.create({
    name: nome,
    type: ChannelType.GuildText,
    parent: campos.categoriaId || null,
    topic: `ticket:${i.user.id}`,
    permissionOverwrites: overwrites,
  });
  const botao = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket:fechar').setLabel(campos.textoBotaoFechar || '🔒 Fechar ticket').setStyle(ButtonStyle.Danger)
  );
  const corpo = (opcao?.mensagem || campos.mensagemAbertura || 'Olá {membro}! A equipe vai te atender em breve.').replaceAll('{membro}', `<@${i.user.id}>`);
  const mencaoEquipe = normalizaCargos(campos.cargoEquipeId).map(cid => `<@&${cid}>`).join(' ');
  await canal.send({
    content: mencaoEquipe || undefined,
    embeds: [new EmbedBuilder().setTitle(tipo ? `🎫 ${tipo}` : '🎫 Ticket').setDescription(corpo).setColor(0x3970ac)],
    components: [botao],
    allowedMentions: { users: [i.user.id], roles: normalizaCargos(campos.cargoEquipeId) },
  });
  await enviarHistoricoTicket(guild.id, canal, '🎫 Ticket aberto', 0x3970ac, i.user.id, tipo);
  const cargoTicket = cargoDoTipoTicket(tipo);
  if (cargoTicket) {
    registrarFichaTicket(guild.id, canal.id, cargoTicket.key, i.user.id);
    await canal.send({
      content: `📝 **${cargoTicket.tag} ${cargoTicket.nome}**: clique no botão abaixo para preencher sua ficha. As respostas são salvas etapa por etapa.`,
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticketficha:abrir').setLabel('📝 Preencher ficha').setStyle(ButtonStyle.Primary))],
      allowedMentions: { parse: [] },
    });
  }
  if (ehParceria(tipo)) {
    registrarParceria(guild.id, canal.id, tipo, i.user.id);
    const controles = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('parceria:gerar').setLabel('🔗 Gerar convite').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId('parceria:invalidar').setLabel('❌ Invalidar convite').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('parceria:ver').setLabel('👥 Ver representantes').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('parceria:adicionar').setLabel('👤 Adicionar já no servidor').setStyle(ButtonStyle.Secondary),
    );
    await canal.send({ content: `🤝 **${tipo}**\nPrimeiro representante: <@${i.user.id}>\nO convite do segundo representante é exclusivo deste ticket.`, components: [controles], allowedMentions: { users: [i.user.id] } });
  }
  await canal.send({ content: '🙋 Nenhum membro da staff assumiu este ticket ainda.', components: botoesAssumir(false), allowedMentions: { parse: [] } }).catch(() => null);
  await i.editReply({ content: `Ticket criado: <#${canal.id}>` });
}

async function fecharTicket(i) {
  const canal = i.channel;
  if (!canal || !canal.topic || !canal.topic.startsWith('ticket:')) {
    return i.reply({ content: 'Este não é um canal de ticket.', flags: EFEMERA });
  }
  await i.reply({ content: '🔒 Este ticket será fechado em 5 segundos.' });
  const parceriaFechando = lerParcerias(canal.guild.id)[canal.id];
  if (parceriaFechando) {
    await invalidarConviteParceria(canal.guild, parceriaFechando);
    atualizarParceria(canal.guild.id, canal.id, parceriaFechando);
  }
  removerFichaTicket(canal.guild.id, canal.id);
  removerParceria(canal.guild.id, canal.id);
  removerAssumido(canal.guild.id, canal.id);
  const abertoPor = (canal.topic || '').replace('ticket:', '');
  await enviarHistoricoTicket(canal.guild.id, canal, '🔒 Ticket fechado', 0xef4444, i.user.id, abertoPor ? `aberto por <@${abertoPor}>` : null);
  setTimeout(() => canal.delete('Ticket fechado').catch(e => console.error('Fechar ticket:', e.message)), 5000);
}

function comLimite(promessa, ms) {
  return Promise.race([
    promessa,
    new Promise((_, rej) => setTimeout(() => rej(new Error('o bot demorou mais de 12 segundos')), ms)),
  ]);
}

function abrirTicketSeguro(i, campos, tipo) {
  return comLimite(abrirTicket(i, campos, tipo), 12000);
}

async function tratarAvatar(i) {
  if (!i.guild) return i.reply({ content: 'Use este comando dentro de um servidor.', flags: EFEMERA });
  const cfg = configDaFuncao(i.guild.id, 'roblox');
  if (!cfg.ativa) return i.reply({ content: 'A função Roblox está desligada neste servidor.', flags: EFEMERA });
  const nick = i.options.getString('nick', true).trim();
  if (!/^[A-Za-z0-9_]{3,20}$/.test(nick)) {
    return i.reply({ content: 'Nick inválido. Use de 3 a 20 letras, números ou underline.', flags: EFEMERA });
  }
  await i.deferReply();
  try {
    const r1 = await fetch('https://users.roblox.com/v1/usernames/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ usernames: [nick], excludeBannedUsers: false }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r1.ok) throw new Error('usernames ' + r1.status);
    const usuario = (await r1.json()).data?.[0];
    if (!usuario) return await i.editReply({ content: `Não encontrei o jogador **${nick}** no Roblox.` });

    const r2 = await fetch(`https://thumbnails.roblox.com/v1/users/avatar?userIds=${usuario.id}&size=420x420&format=Png&isCircular=false`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!r2.ok) throw new Error('thumbnails ' + r2.status);
    const imagem = (await r2.json()).data?.[0]?.imageUrl || null;

    const embed = new EmbedBuilder()
      .setColor(0x22c55e)
      .setTitle('Avatar Roblox')
      .setURL(`https://www.roblox.com/users/${usuario.id}/profile`)
      .setDescription(`Avatar de ${usuario.name}`)
      .addFields(
        { name: 'Nome', value: usuario.displayName || usuario.name, inline: true },
        { name: 'ID', value: String(usuario.id), inline: true },
      )
      .setFooter({ text: 'Tenchikho' });
    if (imagem) embed.setImage(imagem);
    return await i.editReply({ embeds: [embed] });
  } catch (e) {
    console.error('Erro no /avatar:', e.message);
    return await i.editReply({ content: 'Não consegui consultar o Roblox agora. Tente de novo em instantes.' });
  }
}


// ---------- aniversário ----------
const ANIV_DIR = path.join(DATA_DIR, 'aniversarios');
fs.mkdirSync(ANIV_DIR, { recursive: true });
const ARQ_POSTADOS = path.join(ANIV_DIR, 'postados.json');
let postados = {};
try { postados = JSON.parse(fs.readFileSync(ARQ_POSTADOS, 'utf8')); } catch { postados = {}; }
function lerAniversarios(guildId) {
  try { return JSON.parse(fs.readFileSync(path.join(ANIV_DIR, `${guildId}.json`), 'utf8')); } catch { return []; }
}
function salvarAniversarios(guildId, lista) {
  const f = path.join(ANIV_DIR, `${guildId}.json`);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(lista, null, 2));
  fs.renameSync(tmp, f);
}
function dataValida(dia, mes) {
  const dias = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return mes >= 1 && mes <= 12 && dia >= 1 && dia <= dias[mes - 1];
}
function agoraBrasilia() {
  const f = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
  const hora = p.hour === '24' ? '00' : p.hour;
  return { dia: Number(p.day), mes: Number(p.month), data: `${p.year}-${p.month}-${p.day}`, hora: `${hora}:${p.minute}` };
}
async function checarAniversarios() {
  const t = agoraBrasilia();
  let mudou = false;
  for (const guild of client.guilds.cache.values()) {
    const cfg = configDaFuncao(guild.id, 'aniversario');
    if (!cfg.ativa) continue;
    const campos = cfg.campos || {};
    if (!campos.canalId) continue;
    const hora = campos.horaPostagem || '00:00';
    if (t.hora < hora) continue;
    const canal = await guild.channels.fetch(campos.canalId).catch(() => null);
    if (!canal || !canal.isTextBased()) continue;
    for (const a of lerAniversarios(guild.id)) {
      if (a.dia !== t.dia || a.mes !== t.mes) continue;
      const chave = `${guild.id}:${t.data}:${a.userId}`;
      if (postados[chave]) continue;
      const modelo = String(campos.mensagem || '').trim() || '🎉 Hoje é aniversário de {membro}! Parabéns!';
      const texto = modelo.replace(/\{membro\}/g, `<@${a.userId}>`);
      try {
        await canal.send({ content: texto, allowedMentions: { users: [a.userId] } });
        postados[chave] = true;
        mudou = true;
      } catch (e) {
        console.error('Aniversário não postado:', e.message);
      }
    }
  }
  // limpa registros de dias anteriores
  for (const k of Object.keys(postados)) {
    const data = k.split(':')[1];
    if (data && data < t.data) { delete postados[k]; mudou = true; }
  }
  if (mudou) fs.writeFileSync(ARQ_POSTADOS, JSON.stringify(postados));
}
async function tratarAniversario(i) {
  if (!i.guild) return i.reply({ content: 'Use este comando dentro de um servidor.', flags: EFEMERA });
  const cfg = configDaFuncao(i.guild.id, 'aniversario');
  if (!cfg.ativa) return i.reply({ content: 'A função Aniversário está desligada neste servidor.', flags: EFEMERA });
  const texto = i.options.getString('data', true).trim();
  const m = texto.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!m || !dataValida(Number(m[1]), Number(m[2]))) {
    return i.reply({ content: 'Data inválida. Use o formato DD/MM, por exemplo 05/03.', flags: EFEMERA });
  }
  const dia = Number(m[1]);
  const mes = Number(m[2]);
  const lista = lerAniversarios(i.guild.id).filter(a => a.userId !== i.user.id);
  lista.push({ userId: i.user.id, nome: i.member?.displayName || i.user.username, dia, mes });
  salvarAniversarios(i.guild.id, lista);
  const txt = `${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}`;
  return i.reply({ content: `Anotado! Seu aniversário é em ${txt}.`, flags: EFEMERA });
}

// Lista pública: qualquer membro pode ver os aniversários do servidor.
async function tratarListaAniversarios(i) {
  if (!i.guild) return i.reply({ content: 'Use este comando dentro de um servidor.', flags: EFEMERA });
  const cfg = configDaFuncao(i.guild.id, 'aniversario');
  if (!cfg.ativa) return i.reply({ content: 'A função Aniversário está desligada neste servidor.', flags: EFEMERA });
  const lista = lerAniversarios(i.guild.id).slice().sort((x, y) => (x.mes - y.mes) || (x.dia - y.dia));
  if (!lista.length) {
    return i.reply({ content: 'Ainda não há aniversários cadastrados. Use /aniversario para registrar o seu.', flags: EFEMERA });
  }
  let desc = '';
  let ocultos = 0;
  for (const a of lista) {
    const linha = `\`${String(a.dia).padStart(2, '0')}/${String(a.mes).padStart(2, '0')}\` · <@${a.userId}>\n`;
    if ((desc + linha).length > 3800) { ocultos++; continue; }
    desc += linha;
  }
  if (ocultos) desc += `\n…e mais ${ocultos} aniversário(s).`;
  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle('🎂 Aniversários do servidor')
    .setDescription(desc)
    .setFooter({ text: `Total: ${lista.length} cadastrado(s)` });
  return i.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

// ---------- estatísticas dos games (gráfico + tabela completa) ----------
// Gera um gráfico PNG com os 10 primeiros em pontos.
async function gerarGraficoEstatisticas(lista) {
  const { createCanvas } = require('@napi-rs/canvas');
  const top = lista.slice(0, 10);
  const largura = 800;
  const topo = 70;
  const linhaH = 44;
  const altura = topo + top.length * linhaH + 30;
  const canvas = createCanvas(largura, altura);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1e1f22';
  ctx.fillRect(0, 0, largura, altura);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 26px Sans';
  ctx.fillText('Top 10 em pontos', 24, 44);
  const max = Math.max(1, ...top.map(([, u]) => u.pontos));
  const cores = ['#f59e0b', '#cbd5e1', '#b45309'];
  top.forEach(([, u], n) => {
    const y = topo + n * linhaH;
    ctx.fillStyle = '#e5e7eb';
    ctx.font = '20px Sans';
    ctx.fillText(`${n + 1}. ${String(u.nome).slice(0, 18)}`, 24, y + 26);
    const x0 = 260;
    const w = Math.max(4, (u.pontos / max) * 400);
    ctx.fillStyle = cores[n] || '#22c55e';
    ctx.fillRect(x0, y + 8, w, 26);
    ctx.fillStyle = '#ffffff';
    ctx.font = '18px Sans';
    ctx.fillText(`${u.pontos} pts`, x0 + w + 10, y + 27);
  });
  return canvas.toBuffer('image/png');
}

// Tabela em texto com todos os jogadores, do primeiro ao último.
function tabelaEstatisticas(lista) {
  const cab = [
    '#'.padEnd(4), 'NOME'.padEnd(21), 'PTS'.padStart(4), 'J'.padStart(4),
    'V'.padStart(4), 'D'.padStart(4), 'E'.padStart(4), 'APROV'.padStart(7),
    'MEDIA'.padStart(6), 'ULTIMA'.padStart(10),
  ].join(' ');
  const linhas = [cab, '-'.repeat(cab.length)];
  lista.forEach(([, u], n) => {
    const aprov = u.partidas ? Math.round((u.vitorias / u.partidas) * 100) : 0;
    const media = u.partidas ? (u.pontos / u.partidas).toFixed(1) : '0.0';
    const ultima = u.ultima ? new Date(u.ultima).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—';
    linhas.push([
      String(n + 1).padEnd(4), String(u.nome).slice(0, 20).padEnd(21), String(u.pontos).padStart(4),
      String(u.partidas).padStart(4), String(u.vitorias).padStart(4), String(u.derrotas).padStart(4),
      String(u.empates).padStart(4), `${aprov}%`.padStart(7), media.padStart(6), ultima.padStart(10),
    ].join(' '));
  });
  return linhas.join('\n');
}

async function tratarEstatisticas(i) {
  if (!i.guild) return i.reply({ content: 'Use este comando dentro de um servidor.', flags: EFEMERA });
  await i.deferReply();
  const lista = Object.entries(lerRanking(i.guild.id))
    .sort((a, b) => (b[1].pontos - a[1].pontos) || (b[1].vitorias - a[1].vitorias));
  if (!lista.length) return i.editReply({ content: 'Ainda não há partidas registradas neste servidor.' });

  const cg = configDaFuncao(i.guild.id, 'games').campos || {};
  const base = String(cg.arquivoEstatisticas || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'tabela-completa';
  const nomeArquivo = `${base}.txt`;
  const participacoes = lista.reduce((soma, [, u]) => soma + u.partidas, 0);
  const medalhas = ['🥇', '🥈', '🥉'];
  const topo3 = lista.slice(0, 3).map(([, u], n) => `${medalhas[n]} ${u.nome} — ${u.pontos} pts`).join('\n');
  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(cg.tituloEstatisticas || '📊 Estatísticas dos Games')
    .setDescription(`**Jogadores:** ${lista.length}\n**Participações:** ${participacoes}\n\n${topo3}`)
    .setImage('attachment://estatisticas.png')
    .setFooter({ text: `A tabela com todos os jogadores está no arquivo ${nomeArquivo}` });
  const grafico = new AttachmentBuilder(await gerarGraficoEstatisticas(lista), { name: 'estatisticas.png' });
  const tabela = new AttachmentBuilder(Buffer.from(tabelaEstatisticas(lista), 'utf8'), { name: nomeArquivo });
  return i.editReply({ embeds: [embed], files: [grafico, tabela] });
}

// ---------- premiação manual ----------
const PREM_DIR = path.join(DATA_DIR, 'premiacoes');
fs.mkdirSync(PREM_DIR, { recursive: true });
function lerPremiacoes(gid) {
  try { return JSON.parse(fs.readFileSync(path.join(PREM_DIR, `${gid}.json`), 'utf8')); } catch { return []; }
}
function salvarPremiacoes(gid, lista) {
  const f = path.join(PREM_DIR, `${gid}.json`);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(lista, null, 2));
  fs.renameSync(tmp, f);
}

// Admin registra e anuncia uma premiação. Opcionalmente dá um cargo ao vencedor.
async function tratarPremiar(i) {
  if (!i.guild) return i.reply({ content: 'Use este comando dentro de um servidor.', flags: EFEMERA });
  const membro = await i.guild.members.fetch(i.user.id).catch(() => null);
  const admin = membro && (membro.permissions.has(PermissionFlagsBits.Administrator) || membro.permissions.has(PermissionFlagsBits.ManageGuild));
  if (!admin) return i.reply({ content: 'Só administradores podem registrar premiações.', flags: EFEMERA });

  await i.deferReply();
  const titulo = i.options.getString('titulo', true).trim().slice(0, 100);
  const premio = i.options.getString('premio', true).trim().slice(0, 200);
  const motivo = i.options.getString('motivo')?.trim().slice(0, 300) || null;
  const vencedor = i.options.getUser('vencedor', true);
  const cargo = i.options.getRole('cargo');

  let aviso = null;
  if (cargo) {
    const alvo = await i.guild.members.fetch(vencedor.id).catch(() => null);
    if (!alvo) aviso = 'O vencedor não está no servidor, então o cargo não foi dado.';
    else await alvo.roles.add(cargo).catch(e => { aviso = `Não consegui dar o cargo: ${e.message}`; });
  }

  let desc = `**Vencedor:** <@${vencedor.id}>\n**Prêmio:** ${premio}`;
  if (motivo) desc += `\n**Motivo:** ${motivo}`;
  if (cargo && !aviso) desc += `\n**Cargo recebido:** <@&${cargo.id}>`;
  const embed = new EmbedBuilder()
    .setColor(0xf59e0b)
    .setTitle(`🏆 ${titulo}`)
    .setDescription(desc)
    .setFooter({ text: `Premiado por ${i.member?.displayName || i.user.username}` })
    .setTimestamp();
  await i.editReply({ embeds: [embed], allowedMentions: { users: [vencedor.id] } });
  if (aviso) await i.followUp({ content: aviso, flags: EFEMERA }).catch(() => null);

  const lista = lerPremiacoes(i.guild.id);
  lista.push({
    id: crypto.randomUUID(),
    titulo,
    premio,
    motivo,
    vencedorId: vencedor.id,
    vencedorNome: vencedor.username,
    cargoId: cargo && !aviso ? cargo.id : null,
    por: i.user.id,
    em: new Date().toISOString(),
  });
  salvarPremiacoes(i.guild.id, lista);
}

// ---------- auto cargos (painéis) ----------
const AC_DIR = path.join(DATA_DIR, 'autocargos');
fs.mkdirSync(AC_DIR, { recursive: true });
function lerPaineis(gid) {
  try { return JSON.parse(fs.readFileSync(path.join(AC_DIR, `${gid}.json`), 'utf8')); } catch { return []; }
}
function salvarPaineis(gid, lista) {
  const f = path.join(AC_DIR, `${gid}.json`);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(lista, null, 2));
  fs.renameSync(tmp, f);
}
function validarPainel(b) {
  const erros = [];
  const nome = String(b.nome || '').trim();
  if (!nome || nome.length > 60) erros.push('Nome interno: de 1 a 60 caracteres.');
  const canalId = String(b.canalId || '').trim();
  if (!/^\d{17,20}$/.test(canalId)) erros.push('ID do canal inválido.');
  const titulo = String(b.titulo || '').trim();
  if (!titulo || titulo.length > 100) erros.push('Título: de 1 a 100 caracteres.');
  const descricao = String(b.descricao || '').trim();
  if (descricao.length > 400) erros.push('Descrição: até 400 caracteres.');
  const tipo = b.tipo === 'multipla' ? 'multipla' : 'unica';
  const ativo = !!b.ativo;
  const entrada = Array.isArray(b.opcoes) ? b.opcoes : [];
  if (!entrada.length) erros.push('Adicione pelo menos uma opção.');
  if (entrada.length > 25) erros.push('Um painel aceita no máximo 25 opções.');
  const opcoes = entrada.map((o, idx) => {
    const n = String(o.nome || '').trim();
    const cargoId = String(o.cargoId || '').trim();
    if (!n || n.length > 80) erros.push(`Opção ${idx + 1}: nome de 1 a 80 caracteres.`);
    if (!/^\d{17,20}$/.test(cargoId)) erros.push(`Opção ${idx + 1}: escolha um cargo.`);
    return {
      id: String(o.id || '') || crypto.randomUUID(),
      nome: n,
      emoji: String(o.emoji || '').trim().slice(0, 8) || null,
      cargoId,
      ativa: o.ativa !== false,
    };
  });
  return { erros, valor: { nome, canalId, titulo, descricao, tipo, ativo, opcoes } };
}
function montarPainelDiscord(p) {
  const ativas = p.opcoes.filter(o => o.ativa);
  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(p.titulo)
    .setDescription(p.descricao || 'Selecione abaixo os cargos que deseja receber.');
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`autocargo:${p.id}`)
    .setPlaceholder('Escolha seus cargos')
    .setMinValues(0)
    .setMaxValues(p.tipo === 'multipla' ? Math.max(1, ativas.length) : 1)
    .addOptions(ativas.map(o => {
      const opt = { label: o.nome.slice(0, 100), value: o.id };
      if (o.emoji) opt.emoji = o.emoji;
      return opt;
    }));
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

// Clique no menu: adiciona os cargos marcados e tira os que foram desmarcados
async function tratarAutocargo(i) {
  const pid = i.customId.split(':')[1];
  await i.deferReply({ flags: EFEMERA });
  if (!configDaFuncao(i.guild.id, 'autocargo').ativa) return i.editReply({ content: 'Os painéis de cargos estão desligados neste servidor.' });
  const p = lerPaineis(i.guild.id).find(x => x.id === pid);
  if (!p) return i.editReply({ content: 'Este painel não existe mais.' });
  if (!p.ativo) return i.editReply({ content: 'Este painel está desativado no momento.' });
  const membro = i.member;
  const escolhidos = new Set(i.values);
  const adicionar = [];
  const remover = [];
  for (const o of p.opcoes.filter(x => x.ativa)) {
    const tem = membro.roles.cache.has(o.cargoId);
    const quer = escolhidos.has(o.id);
    if (quer && !tem) adicionar.push(o.cargoId);
    if (!quer && tem) remover.push(o.cargoId);
  }
  try {
    if (adicionar.length) await membro.roles.add(adicionar);
    if (remover.length) await membro.roles.remove(remover);
  } catch (e) {
    return i.editReply({ content: 'Não consegui atualizar seus cargos. Confira se o bot tem a permissão "Gerenciar cargos" e está acima desses cargos.' });
  }
  const nomeDe = id => i.guild.roles.cache.get(id)?.name || 'cargo';
  const partes = [];
  if (adicionar.length) partes.push('Recebeu: ' + adicionar.map(nomeDe).join(', '));
  if (remover.length) partes.push('Removido: ' + remover.map(nomeDe).join(', '));
  return i.editReply({ content: partes.length ? partes.join(' · ') : 'Nenhuma alteração nos seus cargos.' });
}


// ---------- games (etapa 1) ----------
const GAMES_DIR = path.join(DATA_DIR, 'games');
fs.mkdirSync(GAMES_DIR, { recursive: true });
const NOMES_CANAIS = {
  categoria: '🎮・GAMES', xadrez: '♟️・xadrez', dama: '⚫・dama',
  caca: '🔎・caca-palavras', matematica: '➗・matematica', resultados: '🏆・resultado-games',
};
const PALAVRAS_CACA = ['ROBLOX', 'TENCHIKHO', 'DISCORD', 'GAMES', 'NVB', 'AVATAR', 'CARGO', 'TICKET', 'CHAMADA', 'MEMBRO', 'SERVIDOR', 'CONVITE'];
const DURACAO_JOGO_MS = 2 * 60 * 1000;
const jogosAtivos = new Map(); // canalId -> sessão em andamento

function lerRanking(gid) {
  try { return JSON.parse(fs.readFileSync(path.join(GAMES_DIR, `${gid}-ranking.json`), 'utf8')); } catch { return {}; }
}
function salvarRanking(gid, r) {
  const f = path.join(GAMES_DIR, `${gid}-ranking.json`);
  const t = f + '.tmp';
  fs.writeFileSync(t, JSON.stringify(r, null, 2));
  fs.renameSync(t, f);
}
function registrarEstatistica(gid, userId, nome, jogo, pontos, resultado) {
  const r = lerRanking(gid);
  const u = r[userId] || { nome, vitorias: 0, derrotas: 0, empates: 0, pontos: 0, partidas: 0, jogos: {} };
  u.nome = nome;
  u.partidas += 1;
  u.ultima = new Date().toISOString();
  u.pontos += pontos;
  u.jogos[jogo] = (u.jogos[jogo] || 0) + 1;
  if (resultado === 'vitoria') u.vitorias += 1;
  else if (resultado === 'derrota') u.derrotas += 1;
  else if (resultado === 'empate') u.empates += 1;
  r[userId] = u;
  salvarRanking(gid, r);
}

// Cria a categoria e os canais que faltam (não duplica nada)
async function prepararGames(guild) {
  const existentes = await guild.channels.fetch();
  let categoria = existentes.find(c => c.type === ChannelType.GuildCategory && c.name.toLowerCase() === NOMES_CANAIS.categoria.toLowerCase());
  if (!categoria) categoria = await guild.channels.create({ name: NOMES_CANAIS.categoria, type: ChannelType.GuildCategory });
  const ids = {};
  const criados = [];
  for (const chave of ['xadrez', 'dama', 'caca', 'matematica', 'resultados']) {
    const nome = NOMES_CANAIS[chave];
    let canal = existentes.find(c => c.parentId === categoria.id && c.name.toLowerCase() === nome.toLowerCase());
    if (!canal) {
      canal = await guild.channels.create({ name: nome, type: ChannelType.GuildText, parent: categoria.id });
      criados.push(nome);
    }
    ids[chave] = canal.id;
  }
  return { categoriaId: categoria.id, canais: ids, criados };
}

async function postarResultadoGames(guild, embed) {
  const campos = configDaFuncao(guild.id, 'games').campos || {};
  if (!campos.canalResultadosId) return;
  const canal = await guild.channels.fetch(campos.canalResultadosId).catch(() => null);
  if (canal && canal.isTextBased()) await canal.send({ embeds: [embed], allowedMentions: { parse: [] } });
}

function gerarQuestaoMat(nivel) {
  const r = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
  if (nivel === 'facil') {
    const op = Math.random() < 0.5 ? '+' : '-';
    let a = r(1, 50), b = r(1, 50);
    if (op === '-' && b > a) [a, b] = [b, a];
    return { pergunta: `${a} ${op} ${b} = ?`, resposta: op === '+' ? a + b : a - b };
  }
  if (nivel === 'medio') {
    if (Math.random() < 0.5) {
      const a = r(2, 12), b = r(2, 12);
      return { pergunta: `${a} × ${b} = ?`, resposta: a * b };
    }
    const b = r(2, 12), q = r(2, 12);
    return { pergunta: `${b * q} ÷ ${b} = ?`, resposta: q };
  }
  const a = r(10, 99), b = r(2, 12), c = r(1, 50);
  if (Math.random() < 0.5) return { pergunta: `${a} × ${b} + ${c} = ?`, resposta: a * b + c };
  return { pergunta: `(${a} + ${c}) × ${b} = ?`, resposta: (a + c) * b };
}

function nomeNivel(n) { return { facil: 'Fácil', medio: 'Médio', dificil: 'Difícil' }[n] || n; }

async function iniciarMatematica(i) {
  const cfg = configDaFuncao(i.guild.id, 'games');
  if (!cfg.ativa) return i.reply({ content: 'Os games estão desligados neste servidor.', flags: EFEMERA });
  const campos = cfg.campos || {};
  if (!campos.canalMatematicaId || i.channelId !== campos.canalMatematicaId) {
    return i.reply({ content: 'Use este comando no canal ➗・matematica.', flags: EFEMERA });
  }
  if (jogosAtivos.has(i.channelId)) return i.reply({ content: 'Já existe uma partida em andamento neste canal.', flags: EFEMERA });
  const nivel = i.options.getString('nivel', true);
  const sessao = {
    tipo: 'matematica', guildId: i.guild.id, canalId: i.channelId, nivel,
    inicio: Date.now(), placar: {}, questao: null, timer: null,
  };
  jogosAtivos.set(i.channelId, sessao);
  await i.reply({ content: `➗ Desafio de matemática (${nomeNivel(nivel)}) começou! Responda no chat. Duração: 2 minutos.` });
  sessao.timer = setTimeout(() => encerrarJogo(sessao), DURACAO_JOGO_MS);
  sessao.questao = gerarQuestaoMat(nivel);
  const canal = await i.guild.channels.fetch(i.channelId).catch(() => null);
  if (canal) await canal.send(`Quanto é: **${sessao.questao.pergunta}**`);
}

async function respostaMatematica(msg, sessao) {
  if (!sessao.questao) return;
  const texto = msg.content.trim();
  if (!/^-?\d+$/.test(texto)) return;
  const dono = sessao.placar[msg.author.id] || (sessao.placar[msg.author.id] = { nome: msg.member?.displayName || msg.author.username, acertos: 0, erros: 0, pontos: 0 });
  if (Number(texto) === sessao.questao.resposta) {
    dono.acertos += 1;
    dono.pontos += 10;
    await msg.reply(`✅ Acertou! +10 pontos.`).catch(() => {});
    sessao.questao = gerarQuestaoMat(sessao.nivel);
    await msg.channel.send(`Próxima: **${sessao.questao.pergunta}**`).catch(() => {});
  } else {
    dono.erros += 1;
    await msg.react('❌').catch(() => {});
  }
}

async function encerrarJogo(sessao) {
  if (!jogosAtivos.has(sessao.canalId)) return;
  jogosAtivos.delete(sessao.canalId);
  clearTimeout(sessao.timer);
  const guild = client.guilds.cache.get(sessao.guildId);
  if (!guild) return;
  const jogadores = Object.entries(sessao.placar).sort((a, b) => b[1].pontos - a[1].pontos);
  const topo = jogadores.length ? jogadores[0][1].pontos : 0;
  const campeoes = jogadores.filter(([, j]) => j.pontos === topo);
  const empate = campeoes.length > 1;
  for (const [uid, j] of jogadores) {
    const resultado = !jogadores.length ? null : (j.pontos === topo ? (empate ? 'empate' : 'vitoria') : 'derrota');
    if (resultado) registrarEstatistica(sessao.guildId, uid, j.nome, sessao.tipo, j.pontos, resultado);
  }
  const segundos = Math.round((Date.now() - sessao.inicio) / 1000);
  const linhas = jogadores.length
    ? jogadores.map(([, j]) => `• ${j.nome}: ${j.acertos} acertos, ${j.erros} erros, ${j.pontos} pts`).join('\n')
    : 'Ninguém respondeu.';
  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`🧮 Resultado: ${configDaFuncao(sessao.guildId, 'games').campos?.nomeMatematica || 'desafio de matemática'}`)
    .setDescription(linhas)
    .addFields(
      { name: 'Dificuldade', value: nomeNivel(sessao.nivel), inline: true },
      { name: 'Tempo', value: `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`, inline: true },
      { name: 'Vencedor', value: campeoes.length && topo > 0 ? (empate ? 'Empate: ' : '') + campeoes.map(([, j]) => j.nome).join(', ') : 'Nenhum', inline: true },
    )
    .setTimestamp(new Date());
  await postarResultadoGames(guild, embed);
  const canal = await guild.channels.fetch(sessao.canalId).catch(() => null);
  if (canal) await canal.send('🏁 Desafio encerrado. O resultado foi enviado para 🏆・resultado-games.').catch(() => {});
}

async function iniciarCaca(i) {
  const cfg = configDaFuncao(i.guild.id, 'games');
  if (!cfg.ativa) return i.reply({ content: 'Os games estão desligados neste servidor.', flags: EFEMERA });
  const campos = cfg.campos || {};
  if (!campos.canalCacaId || i.channelId !== campos.canalCacaId) {
    return i.reply({ content: 'Use este comando no canal 🔎・caca-palavras.', flags: EFEMERA });
  }
  if (jogosAtivos.has(i.channelId)) return i.reply({ content: 'Já existe uma partida em andamento neste canal.', flags: EFEMERA });
  const palavras = [...PALAVRAS_CACA].sort(() => Math.random() - 0.5).slice(0, 5);
  const grade = montarGradeCaca(palavras);
  const sessao = {
    tipo: 'caca', guildId: i.guild.id, canalId: i.channelId, palavras, grade,
    encontradas: new Set(), inicio: Date.now(), placar: {}, timer: null, nivel: 'padrao',
  };
  jogosAtivos.set(i.channelId, sessao);
  sessao.timer = setTimeout(() => encerrarJogo(sessao), DURACAO_JOGO_MS);
  const linhasGrade = grade.map(l => l.join(' ')).join('\n');
  await i.reply({
    content: `🔎 **CAÇA-PALAVRAS**\nEncontre as palavras na grade e digite-as no chat, uma de cada vez.\n\n\`\`\`\n${linhasGrade}\n\`\`\`\n**Palavras:** ${palavras.join(', ')}\n⏱️ Tempo: 02:00`,
  });
}

function montarGradeCaca(palavras) {
  const N = 12;
  const grade = Array.from({ length: N }, () => Array(N).fill(''));
  for (const palavra of palavras) {
    let colocada = false;
    for (let tent = 0; tent < 200 && !colocada; tent++) {
      const horizontal = Math.random() < 0.5;
      const r = Math.floor(Math.random() * N);
      const c = Math.floor(Math.random() * N);
      const dr = horizontal ? 0 : 1;
      const dc = horizontal ? 1 : 0;
      if (r + dr * (palavra.length - 1) >= N || c + dc * (palavra.length - 1) >= N) continue;
      let cabe = true;
      for (let k = 0; k < palavra.length; k++) {
        const celula = grade[r + dr * k][c + dc * k];
        if (celula && celula !== palavra[k]) { cabe = false; break; }
      }
      if (!cabe) continue;
      for (let k = 0; k < palavra.length; k++) grade[r + dr * k][c + dc * k] = palavra[k];
      colocada = true;
    }
  }
  const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  return grade.map(l => l.map(c => c || letras[Math.floor(Math.random() * letras.length)]));
}

async function respostaCaca(msg, sessao) {
  const texto = msg.content.trim().toUpperCase();
  if (!/^[A-Z]{3,20}$/.test(texto)) return;
  const dono = sessao.placar[msg.author.id] || (sessao.placar[msg.author.id] = { nome: msg.member?.displayName || msg.author.username, acertos: 0, erros: 0, pontos: 0 });
  if (sessao.palavras.includes(texto) && !sessao.encontradas.has(texto)) {
    sessao.encontradas.add(texto);
    dono.acertos += 1;
    dono.pontos += 10;
    await msg.reply(`✅ **${texto}** encontrada! +10 pontos.`).catch(() => {});
    if (sessao.encontradas.size === sessao.palavras.length) encerrarJogo(sessao);
  } else if (!sessao.palavras.includes(texto)) {
    dono.erros += 1;
    await msg.react('❌').catch(() => {});
  }
}

client.on('messageCreate', async msg => {
  if (msg.author.bot || !msg.guild) return;
  const sessao = jogosAtivos.get(msg.channelId);
  if (!sessao) return;
  if (sessao.tipo === 'matematica') return respostaMatematica(msg, sessao);
  if (sessao.tipo === 'caca') return respostaCaca(msg, sessao);
});


// ---------- saída ----------
const TEXTO_SAIDA_PADRAO = '👋 Membro saiu\n\nO membro {user} deixou o servidor.\n\n👥 Membros restantes: {memberCount}';
function dataBR(d) { return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }); }
function horaBR(d) { return d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }); }
function dadosSaida(userId, displayName, guild, tipo) {
  const agora = new Date();
  const username = (guild.members.cache.get(userId)?.user.username) || displayName;
  return {
    user: `<@${userId}>`,
    username,
    displayName,
    server: guild.name,
    memberCount: String(guild.memberCount),
    userId,
    date: dataBR(agora),
    time: horaBR(agora),
    tipo,
  };
}
function formatarSaida(modelo, dados) {
  return String(modelo).replace(/\{(\w+)\}/g, (m, k) => (dados[k] !== undefined ? dados[k] : m));
}
async function enviarSaida(canal, campos, dados, avatar, tipo, motivo) {
  const texto = formatarSaida(String(campos.mensagem || '').trim() || TEXTO_SAIDA_PADRAO, dados)
    + (motivo ? `\n\n📝 Motivo: ${motivo}` : '');
  if (campos.formato === 'embed') {
    const embed = new EmbedBuilder()
      .setColor(0xdc2626)
      .setTitle(formatarSaida(campos.tituloEmbed || '🚪 Membro saiu', dados))
      .setDescription(texto)
      .setFooter({ text: 'Tenchikho' })
      .setTimestamp(new Date());
    if (avatar) embed.setThumbnail(avatar);
    await canal.send({ embeds: [embed], allowedMentions: { users: [dados.userId] } });
  } else {
    await canal.send({ content: texto, allowedMentions: { users: [dados.userId] } });
  }
}
// Descobre se a saída foi por conta própria, expulsão ou banimento (registro de auditoria)
async function tipoDeSaida(guild, userId) {
  const agora = Date.now();
  try {
    const bans = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberBanAdd, limit: 5 });
    const b = bans.entries.find(e => e.target?.id === userId && agora - e.createdTimestamp < 15000);
    if (b) return { tipo: 'banido', moderador: b.executor, motivo: b.reason || null };
    const kicks = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberKick, limit: 5 });
    const k = kicks.entries.find(e => e.target?.id === userId && agora - e.createdTimestamp < 15000);
    if (k) return { tipo: 'expulso', moderador: k.executor, motivo: k.reason || null };
  } catch { /* sem permissão de auditoria: trata como saída comum */ }
  return { tipo: 'saiu', moderador: null, motivo: null };
}
client.on('guildMemberRemove', async member => {
  const cartaoSaida = configDaFuncao(member.guild.id, 'cartaoSaida');
  const cartaoDm = configDaFuncao(member.guild.id, 'cartaoDmSaida');
  const temCartaoCanal = !!(cartaoSaida.ativa && cartaoSaida.campos?.canalId);
  if (cartaoDm.ativa) await enviarCartaoMembro(member, 'dmsaida', 'dm', cartaoDm.campos || {}).catch(e => console.error('DM de saída (o membro pode ter DMs fechadas):', e.message));
  if (temCartaoCanal) {
    const canalC = await member.guild.channels.fetch(cartaoSaida.campos.canalId).catch(() => null);
    if (canalC && canalC.isTextBased()) await enviarCartaoMembro(member, 'saida', canalC, cartaoSaida.campos).catch(e => console.error('Cartão de saída:', e.message));
  }
  const cfg = configDaFuncao(member.guild.id, 'saida');
  if (!cfg.ativa) return;
  const c = cfg.campos || {};
  const info = await tipoDeSaida(member.guild, member.id);
  const nome = member.displayName || member.user.username;
  const dados = dadosSaida(member.id, nome, member.guild, info.tipo);
  if (c.canalId && !temCartaoCanal) {
    const canal = await member.guild.channels.fetch(c.canalId).catch(() => null);
    if (canal && canal.isTextBased()) {
      await enviarSaida(canal, c, dados, member.user.displayAvatarURL(), info.tipo, info.motivo)
        .catch(e => console.error('Saída não enviada:', e.message));
    }
  }
  if (c.logsCanalId) {
    const logs = await member.guild.channels.fetch(c.logsCanalId).catch(() => null);
    if (logs && logs.isTextBased()) {
      const rotulo = { saiu: 'Saiu por conta própria', expulso: 'Expulso', banido: 'Banido' }[info.tipo];
      const embed = new EmbedBuilder()
        .setColor(info.tipo === 'saiu' ? 0x6b7280 : 0xdc2626)
        .setTitle(`🚪 ${rotulo}`)
        .addFields(
          { name: 'Usuário', value: `${nome} (${member.user.username})`, inline: true },
          { name: 'ID', value: member.id, inline: true },
          { name: 'Data', value: `${dados.date} ${dados.time}`, inline: true },
          { name: 'Moderador', value: info.moderador ? `<@${info.moderador.id}>` : '—', inline: true },
          { name: 'Motivo', value: info.motivo || '—', inline: true },
        )
        .setTimestamp(new Date());
      await logs.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
});

// ---------- moderação ----------
const MOD_DIR = path.join(DATA_DIR, 'moderacao');
fs.mkdirSync(MOD_DIR, { recursive: true });
function lerMod(gid) {
  try { return JSON.parse(fs.readFileSync(path.join(MOD_DIR, `${gid}.json`), 'utf8')); }
  catch { return { avisos: [], acoes: [] }; }
}
function salvarMod(gid, d) {
  const f = path.join(MOD_DIR, `${gid}.json`);
  const t = f + '.tmp';
  fs.writeFileSync(t, JSON.stringify(d, null, 2));
  fs.renameSync(t, f);
}
function podeModerar(membro, guild) {
  if (membro.permissions.has(PermissionFlagsBits.Administrator) || membro.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  const cargos = configDaFuncao(guild.id, 'moderacao').campos?.cargosIds || [];
  return cargos.some(id => membro.roles.cache.has(id));
}
// Retorna uma mensagem de erro se a ação não puder ser feita, ou null se puder
function hierarquiaMod(moderador, alvo, guild) {
  if (alvo.id === guild.ownerId) return 'O dono do servidor não pode ser moderado.';
  if (alvo.id === moderador.id) return 'Você não pode aplicar uma ação em você mesmo.';
  const me = guild.members.me;
  if (me && alvo.roles.highest.position >= me.roles.highest.position) return 'O cargo desse membro está igual ou acima do cargo do bot.';
  const modAdmin = moderador.id === guild.ownerId || moderador.permissions.has(PermissionFlagsBits.Administrator);
  if (!modAdmin && alvo.roles.highest.position >= moderador.roles.highest.position) return 'O cargo desse membro está igual ou acima do seu.';
  return null;
}
function registrarAcaoMod(gid, tipo, alvo, moderador, motivo, detalhe) {
  const d = lerMod(gid);
  d.acoes.push({
    id: crypto.randomUUID(), tipo,
    userId: alvo.id, nome: alvo.nome,
    moderadorId: moderador.id, moderadorNome: moderador.nome,
    motivo: motivo || null, detalhe: detalhe || null,
    data: new Date().toISOString(),
  });
  salvarMod(gid, d);
}
async function logarMod(guild, titulo, campos) {
  const cfg = configDaFuncao(guild.id, 'moderacao').campos || {};
  if (!cfg.logsCanalId) return;
  const canal = await guild.channels.fetch(cfg.logsCanalId).catch(() => null);
  if (!canal || !canal.isTextBased()) return;
  const embed = new EmbedBuilder().setColor(0xdc2626).setTitle(titulo).addFields(campos).setTimestamp(new Date());
  await canal.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
}
async function tratarMod(i) {
  if (!i.guild) return i.reply({ content: 'Use este comando dentro de um servidor.', flags: EFEMERA });
  if (!configDaFuncao(i.guild.id, 'moderacao').ativa) return i.reply({ content: 'A moderação está desligada neste servidor.', flags: EFEMERA });
  const moderador = i.member;
  if (!podeModerar(moderador, i.guild)) return i.reply({ content: 'Você não tem permissão para usar a moderação.', flags: EFEMERA });
  const sub = i.options.getSubcommand();
  const eu = { id: i.user.id, nome: moderador.displayName || i.user.username };
  await i.deferReply({ flags: EFEMERA });
  try {
    if (sub === 'avisar') {
      const alvoM = i.options.getMember('usuario');
      const motivo = i.options.getString('motivo', true);
      if (!alvoM) return i.editReply({ content: 'Esse usuário não está no servidor.' });
      const erro = hierarquiaMod(moderador, alvoM, i.guild);
      if (erro) return i.editReply({ content: erro });
      const d = lerMod(i.guild.id);
      d.avisos.push({ id: crypto.randomUUID(), userId: alvoM.id, nome: alvoM.displayName, moderadorId: eu.id, moderadorNome: eu.nome, motivo, data: new Date().toISOString() });
      salvarMod(i.guild.id, d);
      const total = d.avisos.filter(a => a.userId === alvoM.id).length;
      registrarAcaoMod(i.guild.id, 'advertencia', { id: alvoM.id, nome: alvoM.displayName }, eu, motivo, `Advertência ${total}`);
      await alvoM.send(`⚠️ Você recebeu uma advertência no servidor ${i.guild.name}.\n📝 Motivo: ${motivo}`).catch(() => {});
      await logarMod(i.guild, '⚠️ Advertência aplicada', [
        { name: 'Usuário', value: `<@${alvoM.id}>`, inline: true },
        { name: 'Moderador', value: `<@${eu.id}>`, inline: true },
        { name: 'Motivo', value: motivo },
        { name: 'Advertências', value: `${total}` , inline: true },
      ]);
      return i.editReply({ content: `⚠️ Advertência aplicada a <@${alvoM.id}>. Motivo: ${motivo}. Advertências: ${total}.` });
    }
    if (sub === 'silenciar') {
      const alvoM = i.options.getMember('usuario');
      const minutos = i.options.getInteger('minutos', true);
      const motivo = i.options.getString('motivo', true);
      if (!alvoM) return i.editReply({ content: 'Esse usuário não está no servidor.' });
      const erro = hierarquiaMod(moderador, alvoM, i.guild);
      if (erro) return i.editReply({ content: erro });
      await alvoM.timeout(minutos * 60 * 1000, motivo);
      registrarAcaoMod(i.guild.id, 'silenciamento', { id: alvoM.id, nome: alvoM.displayName }, eu, motivo, `${minutos} min`);
      await logarMod(i.guild, '🔇 Membro silenciado', [
        { name: 'Usuário', value: `<@${alvoM.id}>`, inline: true },
        { name: 'Moderador', value: `<@${eu.id}>`, inline: true },
        { name: 'Tempo', value: `${minutos} min`, inline: true },
        { name: 'Motivo', value: motivo },
      ]);
      return i.editReply({ content: `🔇 <@${alvoM.id}> silenciado por ${minutos} minuto(s). Motivo: ${motivo}.` });
    }
    if (sub === 'expulsar') {
      const alvoM = i.options.getMember('usuario');
      const motivo = i.options.getString('motivo', true);
      if (!alvoM) return i.editReply({ content: 'Esse usuário não está no servidor.' });
      const erro = hierarquiaMod(moderador, alvoM, i.guild);
      if (erro) return i.editReply({ content: erro });
      await alvoM.kick(motivo);
      registrarAcaoMod(i.guild.id, 'expulsao', { id: alvoM.id, nome: alvoM.displayName }, eu, motivo, null);
      await logarMod(i.guild, '👢 Membro expulso', [
        { name: 'Usuário', value: `${alvoM.displayName} (${alvoM.id})`, inline: true },
        { name: 'Moderador', value: `<@${eu.id}>`, inline: true },
        { name: 'Motivo', value: motivo },
      ]);
      return i.editReply({ content: `👢 ${alvoM.displayName} foi expulso. Motivo: ${motivo}.` });
    }
    if (sub === 'banir') {
      const usuario = i.options.getUser('usuario', true);
      const motivo = i.options.getString('motivo', true);
      const alvoM = await i.guild.members.fetch(usuario.id).catch(() => null);
      if (alvoM) {
        const erro = hierarquiaMod(moderador, alvoM, i.guild);
        if (erro) return i.editReply({ content: erro });
      }
      await i.guild.members.ban(usuario.id, { reason: motivo });
      registrarAcaoMod(i.guild.id, 'banimento', { id: usuario.id, nome: usuario.username }, eu, motivo, null);
      await logarMod(i.guild, '🔨 Membro banido', [
        { name: 'Usuário', value: `${usuario.username} (${usuario.id})`, inline: true },
        { name: 'Moderador', value: `<@${eu.id}>`, inline: true },
        { name: 'Motivo', value: motivo },
        { name: 'Data', value: dataBR(new Date()), inline: true },
      ]);
      return i.editReply({ content: `🔨 ${usuario.username} foi banido. Motivo: ${motivo}.` });
    }
    if (sub === 'desbanir') {
      const id = i.options.getString('id_usuario', true).trim();
      if (!/^\d{17,20}$/.test(id)) return i.editReply({ content: 'ID inválido.' });
      await i.guild.members.unban(id);
      registrarAcaoMod(i.guild.id, 'desbanimento', { id, nome: id }, eu, null, null);
      await logarMod(i.guild, '🔓 Membro desbanido', [
        { name: 'Usuário', value: id, inline: true },
        { name: 'Moderador', value: `<@${eu.id}>`, inline: true },
      ]);
      return i.editReply({ content: `🔓 Banimento removido do ID ${id}.` });
    }
    if (sub === 'limpar') {
      const q = i.options.getInteger('quantidade', true);
      const apagadas = await i.channel.bulkDelete(q, true);
      registrarAcaoMod(i.guild.id, 'limpeza', { id: i.channelId, nome: i.channel.name }, eu, null, `${apagadas.size} mensagens`);
      await logarMod(i.guild, '🧹 Mensagens apagadas', [
        { name: 'Canal', value: `<#${i.channelId}>`, inline: true },
        { name: 'Moderador', value: `<@${eu.id}>`, inline: true },
        { name: 'Quantidade', value: `${apagadas.size}`, inline: true },
      ]);
      return i.editReply({ content: `🧹 ${apagadas.size} mensagem(ns) apagada(s). (Mensagens com mais de 14 dias não podem ser apagadas.)` });
    }
    if (sub === 'bloquear' || sub === 'desbloquear') {
      const bloquear = sub === 'bloquear';
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: bloquear ? false : null });
      registrarAcaoMod(i.guild.id, bloquear ? 'canal_bloqueado' : 'canal_desbloqueado', { id: i.channelId, nome: i.channel.name }, eu, null, null);
      await logarMod(i.guild, bloquear ? '🔒 Canal bloqueado' : '🔓 Canal desbloqueado', [
        { name: 'Canal', value: `<#${i.channelId}>`, inline: true },
        { name: 'Moderador', value: `<@${eu.id}>`, inline: true },
      ]);
      return i.editReply({ content: bloquear ? '🔒 Canal bloqueado para envio de mensagens.' : '🔓 Canal liberado para envio de mensagens.' });
    }
    return i.editReply({ content: 'Ação desconhecida.' });
  } catch (e) {
    return i.editReply({ content: 'Não consegui executar a ação: ' + e.message + '. Confira se o bot tem a permissão necessária e se o cargo dele está acima do membro.' });
  }
}

// ---------- cargos de função NVB: uma ficha por cargo ----------
const CARGOS_FUNCAO = [
  { key: 'ADM', tag: '[ADM]', nome: 'Ancião Vampírico', id: '1551323498411069542', perguntas: [
    "🏰 Já teve experiência em cargos administrativos ou de liderança? (Se sim, qual?)",
    "💭 Por que deseja fazer parte da Administração Geral da NVB?",
    "🧠 Como você poderia contribuir com a liderança nas decisões e no desenvolvimento da linhagem?",
    "🔐 O cargo ADM possui acesso a informações e assuntos internos importantes. Como garantiria a confidencialidade dessas informações?",
    "⚖️ Se discordasse de uma decisão da liderança, como agiria?",
    "🤝 Se uma amizade próxima estivesse envolvida em uma situação que exigisse uma decisão administrativa, como garantiria que seus interesses pessoais não interferissem?",
    "🛡️ Na sua opinião, quais são as principais responsabilidades e os limites de autoridade de um administrador?",
    "⏰ Qual é a sua disponibilidade para exercer as funções administrativas?",
    "✔️ Compromete-se a exercer o cargo com ética, discrição e responsabilidade, respeitando a hierarquia, preservando informações internas e utilizando seus acessos e autoridade exclusivamente para os interesses da NVB?",
  ]},
  { key: 'CMDT', tag: '[CMDT]', nome: 'Lorde Vampírico', id: '1551328744524877884', perguntas: [
    "🏰 Já teve experiência em cargos de liderança ou coordenação? (Se sim, qual?)",
    "💭 Por que deseja assumir o cargo de Coordenação e Liderança da NVB?",
    "👥 Como você organizaria e acompanharia o trabalho das equipes sob sua supervisão?",
    "⚖️ Se algum responsável de setor não estiver cumprindo suas funções, como você lidaria com a situação?",
    "🤝 Como agiria diante de um desentendimento entre membros da Staff?",
    "🧠 Na sua opinião, o que é necessário para ser um bom líder?",
    "📢 Como garantiria uma boa comunicação e organização entre os setores?",
    "⏰ Qual é a sua disponibilidade para exercer o cargo?",
    "✔️ Compromete-se a liderar com responsabilidade, respeito e imparcialidade, colaborando com a liderança e garantindo o bom funcionamento das equipes?",
  ]},
  { key: 'MOD', tag: '[MOD]', nome: 'Guardião Vampírico', id: '1553393845365121146', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Moderação da NVB?",
    "📜 Você conhece e está disposto(a) a estudar e seguir todas as regras do servidor?",
    "🚨 Se presenciar uma discussão acalorada entre membros, como agiria para controlar a situação?",
    "⚖️ Se um membro desrespeitar uma regra, mas alegar que foi apenas uma brincadeira, como avaliaria a situação?",
    "🔍 O que faria se recebesse uma denúncia contra um membro, mas não tivesse provas suficientes para confirmar a infração?",
    "🛡️ Como agiria se outro moderador estivesse abusando de suas permissões?",
    "⏰ Qual é a sua disponibilidade para acompanhar e moderar o servidor?",
    "✔️ Compromete-se a aplicar as regras com imparcialidade, respeitar os membros e utilizar suas permissões exclusivamente para fins de moderação?",
  ]},
  { key: 'SUP', tag: '[SUP]', nome: 'Curador Vampírico', id: '1551324965301780621', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Suporte da NVB?",
    "🤝 Como agiria se um membro procurasse você precisando de ajuda ou orientação?",
    "💬 Se alguém estivesse com dificuldades para entender o funcionamento do servidor, como ajudaria essa pessoa?",
    "🧩 Como lidaria com um membro insatisfeito ou frustrado que procurasse o suporte para apresentar uma reclamação?",
    "🔐 Se um membro compartilhasse um problema pessoal com você, como lidaria com essa situação?",
    "🚨 Se um membro relatasse uma situação envolvendo infrações, conflitos graves ou algo que estivesse além das suas responsabilidades, como você agiria?",
    "⏰ Qual é a sua disponibilidade para atender e auxiliar os membros?",
    "✔️ Compromete-se a atender os membros com paciência, educação e respeito, oferecendo orientação e auxílio sempre que necessário, preservando a discrição sobre assuntos particulares?",
  ]},
  { key: 'INF', tag: '[INF]', nome: 'Arauto Vampírico', id: '1551330085057994852', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Influenciadores da NVB?",
    "📱 Você já teve experiência criando conteúdos ou divulgando comunidades nas redes sociais? (Se sim, quais?)",
    "🎥 Que tipos de conteúdos você gostaria de produzir para divulgar a NVB?",
    "💡 Como você faria para atrair a atenção de novas pessoas e despertar o interesse delas pela nossa linhagem?",
    "🤝 Como agiria caso surgisse algum comentário negativo ou crítica direcionada à NVB nas redes sociais?",
    "🛡️ Na sua opinião, quais cuidados um influenciador deve ter ao representar publicamente um clã?",
    "⏰ Qual é a sua disponibilidade para contribuir com a divulgação e produção de conteúdos?",
    "✔️ Compromete-se a representar e divulgar a NVB com responsabilidade, respeito e dedicação, mantendo uma postura adequada e seguindo as orientações da liderança?",
  ]},
  { key: 'EDT', tag: '[EDT]', nome: 'Artífice Vampírico', id: '1572688491475636234', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Edição da NVB?",
    "🎬 Você já possui experiência com edição? (Se sim, qual tipo de edição?)",
    "📱 Quais aplicativos ou programas você utiliza para editar?",
    "🎥 Você trabalha com edição de vídeos, imagens ou ambos?",
    "🖌️ Que tipo de conteúdo você consegue editar para a NVB? (Ex.: vídeos, montagens, capas, thumbnails e conteúdos para redes sociais.)",
    "📁 Você possui algum trabalho ou portfólio que possa apresentar?",
    "💡 Como você lida com uma edição que precisa ser refeita ou receber várias alterações?",
    "🤝 Como agiria caso a liderança solicitasse mudanças em uma edição que você produziu?",
    "⏰ Qual é a sua disponibilidade para realizar edições para a NVB?",
    "✔️ Compromete-se a realizar as edições da NVB com dedicação, criatividade e responsabilidade, respeitando os prazos e as orientações da liderança?",
  ]},
  { key: 'ORG', tag: '[ORG]', nome: 'Regente Vampírico', id: '1551331391432826911', perguntas: [
    "💭 Por que deseja assumir a organização de atividades e eventos da NVB?",
    "📋 Como faria para planejar e organizar um evento, desde a preparação até sua realização?",
    "👥 Como agiria se uma atividade tivesse pouca participação dos membros?",
    "💡 Se precisasse organizar uma atividade, mas estivesse sem ideias, como buscaria novas propostas?",
    "🤝 Está disposto(a) a trabalhar em equipe e coordenar atividades com outros membros da Staff?",
    "⏰ Qual é a sua disponibilidade para organizar e participar dos eventos do clã?",
    "✔️ Compromete-se a organizar as atividades com responsabilidade, criatividade e dedicação, respeitando os membros, valorizando a participação de todos, mesmo em atividades com pouca adesão, e seguindo as orientações da liderança?",
  ]},
  { key: 'REC', tag: '[REC]', nome: 'Caçador Vampírico', id: '1552639778539708467', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Recrutamento da NVB?",
    "🎯 Como você abordaria alguém que demonstrasse interesse em conhecer ou entrar no clã?",
    "🗣️ Como apresentaria a NVB a uma pessoa que ainda não conhece nossa comunidade?",
    "🤝 Como ajudaria um novo integrante a se adaptar à NVB e se sentir acolhido nos primeiros dias?",
    "❓ Se alguém demonstrasse interesse em entrar, mas tivesse dúvidas ou inseguranças, como você ajudaria essa pessoa?",
    "🔍 Na sua opinião, o que devemos observar ao convidar alguém para fazer parte da NVB?",
    "⏰ Qual é a sua disponibilidade para realizar recrutamentos?",
    "✔️ Compromete-se a realizar os recrutamentos com educação, respeito e responsabilidade, apresentando corretamente a NVB e seguindo as orientações da liderança?",
  ]},
  { key: 'STAFF', tag: '[STAFF]', nome: 'Recrutador da Staff', id: '1572689129370558484', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Recrutamento da Staff?",
    "🏰 Já teve experiência em Staff, liderança ou avaliação de membros? (Se sim, qual?)",
    "🔍 Na sua opinião, quais características uma pessoa deve ter para fazer parte da Staff da NVB?",
    "⚖️ Como avaliaria alguém que deseja entrar na Staff, mas possui pouca experiência?",
    "🧠 Se um candidato apresentasse um bom comportamento, mas ainda não estivesse preparado para assumir um cargo, como você agiria?",
    "🤝 Como ajudaria um candidato durante o período de avaliação e treinamento?",
    "🔐 Como garantiria que as informações e avaliações dos candidatos fossem mantidas em sigilo?",
    "⏰ Qual é a sua disponibilidade para realizar avaliações e acompanhar candidatos da Staff?",
    "✔️ Compromete-se a realizar a seleção e avaliação de novos integrantes da Staff com responsabilidade, imparcialidade e discrição, seguindo os critérios e orientações da liderança da NVB?",
  ]},
  { key: 'SYNC', tag: '[SYNC]', nome: 'Mestre da Sincronia', id: '1567339439850520667', perguntas: [
    "💭 Por que deseja assumir o cargo de Mestre da Sincronia na NVB?",
    "💃 Você costuma frequentar mapas de dança no Roblox? (Ex.: Salão de Fiesta e outros.)",
    "🎮 Já foi SYNC em algum outro clã? Se sim, por quanto tempo e em qual clã?",
    "🎶 Você tem facilidade para acompanhar o ritmo das músicas e escolher danças que combinem com elas?",
    "⏰ Qual é a sua disponibilidade para comandar as danças durante as atividades do clã?",
    "✔️ Compromete-se a exercer a função de SYNC com dedicação, responsabilidade e participação nas atividades da NVB, avisando a liderança com antecedência caso não possa comparecer ou cumprir alguma atividade?",
  ]},
  { key: 'MODCMDT', tag: '[MOD CMDT]', nome: 'Lorde Guardião', id: '1572683202626191400', perguntas: [
    "🏰 Já teve experiência em cargos de liderança ou comando na área de moderação? (Se sim, qual?)",
    "💭 Por que deseja assumir o comando da equipe de Moderação da NVB?",
    "👥 Como você organizaria e acompanharia o trabalho dos Moderadores?",
    "⚖️ Se um Moderador aplicasse uma punição de forma incorreta, como você lidaria com a situação?",
    "🛡️ Como agiria caso um membro da equipe de Moderação estivesse abusando de suas permissões?",
    "🤝 Como resolveria um conflito entre Moderadores sem prejudicar o funcionamento da equipe?",
    "📢 Como garantiria que a equipe conheça e siga corretamente as regras e orientações da liderança?",
    "⏰ Qual é a sua disponibilidade para supervisionar a equipe de Moderação?",
    "✔️ Compromete-se a liderar a equipe de Moderação com responsabilidade, imparcialidade e respeito, supervisionando o trabalho dos Moderadores e utilizando sua autoridade exclusivamente para os interesses da NVB?",
  ]},
  { key: 'RECCMDT', tag: '[REC CMDT]', nome: 'Lorde Recrutador', id: '1572684854619799763', perguntas: [
    "🏰 Já teve experiência em cargos de liderança ou coordenação de recrutamento? (Se sim, qual?)",
    "💭 Por que deseja assumir o comando da equipe de Recrutamento da NVB?",
    "👥 Como você organizaria e acompanharia o trabalho dos Recrutadores?",
    "🎯 Como avaliaria se um candidato possui o perfil adequado para fazer parte da NVB?",
    "🗣️ Se um Recrutador estivesse abordando pessoas de forma inadequada, como lidaria com a situação?",
    "🤝 Como ajudaria os Recrutadores a melhorar sua abordagem e seus resultados?",
    "📈 O que faria para melhorar o recrutamento e aumentar a entrada de novos membros na NVB?",
    "⏰ Qual é a sua disponibilidade para supervisionar a equipe de Recrutamento?",
    "✔️ Compromete-se a liderar a equipe de Recrutamento com responsabilidade, respeito e organização, garantindo que os recrutamentos sejam realizados de forma adequada e seguindo as orientações da liderança?",
  ]},
  { key: 'ORGCMDT', tag: '[ORG CMDT]', nome: 'Lorde Regente', id: '1572685819804651520', perguntas: [
    "🏰 Já teve experiência em cargos de liderança ou organização de eventos? (Se sim, qual?)",
    "💭 Por que deseja assumir o comando da equipe de Organização da NVB?",
    "👥 Como você organizaria e acompanharia o trabalho dos Organizadores?",
    "📋 Como planejaria o calendário de atividades e eventos da NVB?",
    "💡 Se a equipe estivesse sem ideias para novos eventos, como buscaria novas propostas?",
    "⚠️ Se um evento estivesse acontecendo e surgisse um problema, como você agiria para solucioná-lo?",
    "🤝 Como dividiria as responsabilidades entre os membros da equipe de Organização?",
    "⏰ Qual é a sua disponibilidade para supervisionar a equipe e acompanhar os eventos?",
    "✔️ Compromete-se a liderar a equipe de Organização com responsabilidade, criatividade e dedicação, garantindo o bom planejamento das atividades e seguindo as orientações da liderança?",
  ]},
  { key: 'EST', tag: '[EST]', nome: 'Estilista Vampírico', id: '1552109087855214602', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Estética e Identidade Visual da NVB?",
    "🎨 Você já teve experiência criando estilos, artes ou trabalhando com identidade visual? (Se sim, qual?)",
    "🖌️ Quais aplicativos ou ferramentas você utiliza para criar ou editar materiais visuais?",
    "🦇 Como você definiria o estilo visual ideal para a NVB?",
    "💡 Como criaria materiais que mantivessem a identidade vampírica da NVB sem deixar a aparência repetitiva?",
    "🤝 Como agiria caso a liderança solicitasse alterações em uma criação sua?",
    "📱 Que tipos de materiais você gostaria de produzir para a NVB? (Ex.: banners, capas, artes, elementos visuais e divulgação.)",
    "⏰ Qual é a sua disponibilidade para realizar trabalhos relacionados à estética da NVB?",
    "✔️ Compromete-se a cuidar da estética e identidade visual da NVB com criatividade, dedicação e responsabilidade, respeitando a identidade da linhagem e as orientações da liderança?",
  ]},
  { key: 'LDT', tag: '[LDT]', nome: 'Líder de Torcida', id: '1572686586401923143', perguntas: [
    "💭 Por que deseja assumir o cargo de Líder de Torcida da NVB?",
    "📣 Já teve experiência liderando torcidas, grupos ou atividades de animação? (Se sim, qual?)",
    "🔥 Como você faria para incentivar os membros durante eventos e apresentações?",
    "👥 Como organizaria os membros da torcida para manter a participação e a organização?",
    "🎭 O que faria para animar a comunidade caso os membros estivessem pouco participativos?",
    "🤝 Como trabalharia junto com os responsáveis pelos eventos e apresentações?",
    "⚠️ Como agiria caso houvesse desorganização ou conflitos durante uma atividade?",
    "⏰ Qual é a sua disponibilidade para participar e liderar a torcida durante os eventos?",
    "✔️ Compromete-se a representar a torcida da NVB com energia, respeito e responsabilidade, incentivando os membros e colaborando para o bom andamento das atividades e apresentações?",
  ]},
  { key: 'ANM', tag: '[ANM]', nome: 'Animador Vampírico', id: '1572687050476617959', perguntas: [
    "💭 Por que deseja fazer parte da equipe de Animação da NVB?",
    "🎭 Você já teve experiência animando grupos, comunidades ou eventos? (Se sim, qual?)",
    "💡 Que tipos de atividades ou brincadeiras você criaria para aumentar a interação entre os membros?",
    "👥 Como faria para incluir membros mais tímidos ou pouco participativos nas atividades?",
    "🔥 Se um evento estivesse com pouca interação, o que faria para animar os participantes?",
    "🤝 Como trabalharia junto com a equipe de Organização para tornar os eventos mais divertidos?",
    "🧠 Na sua opinião, o que um bom Animador deve fazer para manter a comunidade ativa e participativa?",
    "⏰ Qual é a sua disponibilidade para participar e ajudar na animação das atividades?",
    "✔️ Compromete-se a promover a interação e diversão na NVB com respeito, criatividade e responsabilidade, colaborando com a equipe e seguindo as orientações da liderança?",
  ]},
];

const FICHA_TEMPO_MS = 30 * 60 * 1000;
const FICHA_SESSOES = new Map();

function cargoFuncaoPorKey(key) { return CARGOS_FUNCAO.find(c => c.key === key) || null; }

function sessaoFicha(guildId, userId) {
  const chave = `${guildId}:${userId}`;
  const s = FICHA_SESSOES.get(chave);
  if (s && Date.now() - s.atualizadaEm < FICHA_TEMPO_MS) return s;
  FICHA_SESSOES.delete(chave);
  return null;
}
function novaSessaoFicha(guildId, userId, cargoKey) {
  const s = { cargoKey, respostas: {}, atualizadaEm: Date.now() };
  FICHA_SESSOES.set(`${guildId}:${userId}`, s);
  return s;
}

// Campos fixos + todas as perguntas do cargo, sem cortar nenhuma.
function camposDaFicha(cargo) {
  const campos = [
    { id: 'nome', rotulo: 'Nome', max: 40, paragrafo: false },
    { id: 'idade', rotulo: 'Idade', max: 3, paragrafo: false },
    { id: 'roblox', rotulo: 'Nick no Roblox', max: 20, paragrafo: false },
    { id: 'discord', rotulo: 'Nick no Discord', max: 40, paragrafo: false },
  ];
  cargo.perguntas.forEach((texto, idx) => {
    campos.push({
      id: `p${idx}`, rotulo: texto, num: idx + 1, pergunta: true, paragrafo: true, max: 1000,
      simNao: idx === cargo.perguntas.length - 1,
    });
  });
  return campos;
}
// Modal do Discord aceita no máximo 5 campos, então a ficha é dividida em etapas de 5.
function dividirEtapas(campos) {
  const etapas = [];
  for (let k = 0; k < campos.length; k += 5) etapas.push(campos.slice(k, k + 5));
  return etapas;
}

function montarEtapaFicha(cargo, k) {
  const etapas = dividirEtapas(camposDaFicha(cargo));
  const total = etapas.length;
  const linhas = etapas[k].map(c => (c.pergunta ? `**${c.num}.** ${c.rotulo}` : `• **${c.rotulo}**`));
  const embed = new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle(`📋 ${cargo.tag} ${cargo.nome} — Etapa ${k + 1} de ${total}`.slice(0, 256))
    .setDescription(linhas.join('\n\n').slice(0, 4000))
    .setFooter({ text: k + 1 < total ? 'Preencha esta etapa para ir para a próxima.' : 'Última etapa: depois dela você confere e envia.' });
  const botao = new ButtonBuilder()
    .setCustomId(`ticketficha:etapa:${k}`)
    .setLabel(`Preencher etapa ${k + 1} de ${total}`)
    .setStyle(ButtonStyle.Primary);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(botao)] };
}

function botaoEnviarFicha() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticketficha:enviar').setLabel('📤 Enviar candidatura').setStyle(ButtonStyle.Success)
  );
}

function modalDaEtapa(cargo, k) {
  const etapa = dividirEtapas(camposDaFicha(cargo))[k];
  const modal = new ModalBuilder()
    .setCustomId(`ticketficha:modal:${k}`)
    .setTitle(`${cargo.tag} ${cargo.nome} ${k + 1}`.slice(0, 45));
  modal.addComponents(...etapa.map(c => new ActionRowBuilder().addComponents(
    new TextInputBuilder()
      .setCustomId(c.id)
      .setLabel((c.pergunta ? `${c.num}. ${c.rotulo}` : c.rotulo).slice(0, 45))
      .setStyle(c.paragrafo ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(c.max)
      .setPlaceholder(c.rotulo.slice(0, 100))
  )));
  return modal;
}

// ---------- ficha de cargo dentro do ticket ----------
function fichasTicketLer(gid) { return lerConfig()[gid]?.fichasTicket || {}; }
function fichasTicketSalvar(gid, obj) {
  const cfg = lerConfig();
  cfg[gid] = cfg[gid] || {};
  cfg[gid].fichasTicket = obj;
  salvarConfig(cfg);
}
function registrarFichaTicket(gid, canalId, cargoKey, candidatoId) {
  const f = fichasTicketLer(gid);
  f[canalId] = { cargoKey, candidatoId, candidaturaId: null, criadoEm: new Date().toISOString() };
  fichasTicketSalvar(gid, f);
}
function removerFichaTicket(gid, canalId) {
  const f = fichasTicketLer(gid);
  if (f[canalId]) { delete f[canalId]; fichasTicketSalvar(gid, f); }
}
// Rótulo da opção do painel, ex.: "🎫 [ADM] Ancião Vampírico" -> cargo ADM
function cargoDoTipoTicket(tipo) {
  const n = String(tipo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^[^\[\p{L}]+/u, '').trim().toLowerCase();
  return CARGOS_FUNCAO.find(c => n.startsWith(c.tag.toLowerCase())) || null;
}

// Mensagem da DM: usa o texto do painel Cargos de função, com {membro} trocado pelo nome.
function textoDecisaoCargo(gid, c) {
  const cfg = configDaFuncao(gid, 'cargo').campos || {};
  const modelo = c.status === 'aprovada' ? cfg.mensagemAprovacao : cfg.mensagemRecusa;
  const padrao = c.status === 'aprovada'
    ? `✅ Sua ficha para ${c.funcao.tag} ${c.funcao.nome} foi APROVADA! Bem-vindo(a) à NVB.`
    : `❌ Sua ficha para ${c.funcao.tag} ${c.funcao.nome} não foi aprovada desta vez.`;
  return (modelo || padrao).replaceAll('{membro}', c.usuario || 'candidato');
}

function configCargo(gid) { return configDaFuncao(gid, 'cargo').campos || {}; }

// Cargos marcados no site. Vazio = todos os 16.
function cargosAtivosCargo(gid) {
  return normalizaCargos(configCargo(gid).cargosAtivos);
}

function servidorDestinoCargo(gid) {
  const destino = configCargo(gid).servidorDestinoId;
  return (destino && client.guilds.cache.get(destino)) || client.guilds.cache.get(gid) || null;
}

// Quem decide: admin do servidor onde o botão está, cargos de avaliação do módulo,
// e (só no mesmo servidor) os cargos de equipe dos painéis de Tickets.
async function podeDecidirCargo(i, gidOrigem) {
  const m = i.member;
  if (!m) return false;
  if (m.permissions.has(PermissionFlagsBits.Administrator) || m.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  if (normalizaCargos(configCargo(gidOrigem).cargosAvaliamIds).some(id => m.roles.cache.has(id))) return true;
  if (i.guild.id === gidOrigem) {
    const equipe = ticketsDaGuild(gidOrigem).flatMap(t => normalizaCargos(t.cargoEquipeId));
    return equipe.some(id => m.roles.cache.has(id));
  }
  return false;
}

// Registro no canal de histórico (pode estar em outro servidor).
async function enviarHistoricoCargo(gidOrigem, c, porId) {
  const cfg = configCargo(gidOrigem);
  if (!cfg.canalHistoricoId) return;
  const servidorHist = cfg.servidorHistoricoId ? client.guilds.cache.get(cfg.servidorHistoricoId) : null;
  if (!servidorHist) return;
  const canal = await servidorHist.channels.fetch(cfg.canalHistoricoId).catch(() => null);
  if (!canal || !canal.isTextBased()) return;
  const titulo = c.status === 'aprovada' ? '✅ Cargo aprovado' : c.status === 'reprovada' ? '❌ Ficha reprovada' : '📨 Nova ficha';
  const cor = c.status === 'aprovada' ? 0x22c55e : c.status === 'reprovada' ? 0xef4444 : 0x7c3aed;
  const origem = client.guilds.cache.get(gidOrigem);
  const embed = new EmbedBuilder()
    .setColor(cor)
    .setTitle(titulo)
    .addFields(
      { name: 'Candidato', value: `<@${c.userId}>`, inline: true },
      { name: 'Cargo', value: `${c.funcao.tag} ${c.funcao.nome}`.slice(0, 1024), inline: true },
      { name: 'Servidor de origem', value: (origem ? origem.name : gidOrigem).slice(0, 1024), inline: true },
      { name: 'Decidido por', value: porId ? `<@${porId}>` : '-', inline: true },
    )
    .setFooter({ text: `Candidatura ${c.id}` })
    .setTimestamp(new Date(c.decididaEm || c.criadaEm || Date.now()));
  await canal.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
}

async function postarFichaCargo(canal, c) {
  const msg = await canal.send({ embeds: [embedCandidaturaTicket(c)], components: botoesDecisaoTicket(c, true), allowedMentions: { parse: [] } });
  c.canalDestinoId = canal.id;
  c.guildDestinoId = canal.guild.id;
  c.mensagemId = msg.id;
}

function embedCandidaturaTicket(c) {
  return new EmbedBuilder()
    .setColor(c.status === 'aprovada' ? 0x22c55e : c.status === 'reprovada' ? 0xef4444 : 0x7c3aed)
    .setTitle(`Ficha: ${c.funcao.tag} ${c.funcao.nome}`.slice(0, 256))
    .addFields(
      { name: 'Candidato', value: `<@${c.userId}>`, inline: true },
      { name: 'Idade', value: String(c.idade).slice(0, 1024), inline: true },
      { name: 'Roblox', value: String(c.roblox).slice(0, 1024), inline: true },
      { name: 'Nick no Discord', value: String(c.nomeDiscord).slice(0, 1024), inline: true },
    )
    .setFooter({ text: `Status: ${c.status}` });
}
function botoesDecisaoTicket(c, comDecisao) {
  const linha = [];
  if (comDecisao) {
    linha.push(new ButtonBuilder().setCustomId(`ticketficha:aprovar:${c.servidorOrigemId}:${c.id}`).setLabel('APROVAR').setStyle(ButtonStyle.Success));
    linha.push(new ButtonBuilder().setCustomId(`ticketficha:recusar:${c.servidorOrigemId}:${c.id}`).setLabel('REPROVAR').setStyle(ButtonStyle.Danger));
  }
  linha.push(new ButtonBuilder().setCustomId(`ticketficha:verficha:${c.servidorOrigemId}:${c.id}`).setLabel('VER FICHA').setStyle(ButtonStyle.Secondary));
  return [new ActionRowBuilder().addComponents(...linha)];
}

// Botão 📝 Preencher ficha, mostrado dentro do ticket de cargo.
// Qualquer erro dentro de uma etapa de ficha ou de parceria aparece para o membro, em vez de travar.
function protegerInteracao(fn) {
  return async i => {
    try {
      return await fn(i);
    } catch (e) {
      console.error(`Ficha/Parceria (${fn.name}):`, e.message, e.stack);
      const texto = `Não consegui concluir: ${e.message}. Avise a staff com esta mensagem.`;
      if (i.deferred || i.replied) await i.editReply({ content: texto }).catch(() => {});
      else await i.reply({ content: texto, flags: EFEMERA }).catch(() => {});
    }
  };
}

// ---------- assumir ticket: só uma pessoa da staff por ticket ----------
function lerAssumidos(gid) { return lerConfig()[gid]?.ticketsAssumidos || {}; }
function salvarAssumidos(gid, obj) {
  const cfg = lerConfig();
  cfg[gid] = cfg[gid] || {};
  cfg[gid].ticketsAssumidos = obj;
  salvarConfig(cfg);
}
function removerAssumido(gid, canalId) {
  const todos = lerAssumidos(gid);
  if (todos[canalId]) { delete todos[canalId]; salvarAssumidos(gid, todos); }
}
function botoesAssumir(assumido) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('ticket:assumir').setLabel('🙋 Assumir ticket').setStyle(ButtonStyle.Primary).setDisabled(assumido),
    new ButtonBuilder().setCustomId('ticket:liberar').setLabel('🔓 Liberar ticket').setStyle(ButtonStyle.Secondary),
  )];
}
async function podeAssumirTicket(i) {
  const m = i.member;
  if (!m) return false;
  if (m.permissions.has(PermissionFlagsBits.Administrator) || m.permissions.has(PermissionFlagsBits.ManageGuild)) return true;
  const equipe = ticketsDaGuild(i.guild.id).flatMap(t => normalizaCargos(t.cargoEquipeId));
  return equipe.some(id => m.roles.cache.has(id));
}
async function tratarAssumir(i) {
  const gid = i.guild.id;
  const canalId = i.channel.id;
  const acao = i.customId.split(':')[1];
  const responder = t => i.reply({ content: t, flags: EFEMERA }).catch(() => null);
  if (!(await podeAssumirTicket(i))) return responder('Só a equipe pode assumir ou liberar tickets.');
  const todos = lerAssumidos(gid);
  const atual = todos[canalId];
  if (acao === 'assumir') {
    if (atual && atual.userId === i.user.id) return responder('Você já assumiu este ticket.');
    if (atual) return responder(`Este ticket já foi assumido por <@${atual.userId}>.`);
    todos[canalId] = { userId: i.user.id, em: new Date().toISOString() };
    salvarAssumidos(gid, todos);
    await i.message.edit({ content: `🙋 Assumido por <@${i.user.id}>`, components: botoesAssumir(true), allowedMentions: { parse: [] } }).catch(() => null);
    return responder('✅ Você assumiu este ticket.');
  }
  if (acao === 'liberar') {
    if (!atual) return responder('Este ticket não está assumido.');
    const admin = i.member.permissions.has(PermissionFlagsBits.Administrator) || i.member.permissions.has(PermissionFlagsBits.ManageGuild);
    if (atual.userId !== i.user.id && !admin) return responder(`Só quem assumiu (<@${atual.userId}>) ou um administrador pode liberar.`);
    delete todos[canalId];
    salvarAssumidos(gid, todos);
    await i.message.edit({ content: '🔓 Ticket livre para ser assumido.', components: botoesAssumir(false), allowedMentions: { parse: [] } }).catch(() => null);
    return responder('Ticket liberado.');
  }
  return responder('Ação desconhecida.');
}

async function abrirFichaTicket(i) {
  const gid = i.guild.id;
  const reg = fichasTicketLer(gid)[i.channel?.id];
  if (!reg) return i.reply({ content: 'Este canal não tem ficha de cargo.', flags: EFEMERA });
  if (i.user.id !== reg.candidatoId) return i.reply({ content: 'Só quem abriu o ticket pode preencher a ficha.', flags: EFEMERA });
  if (reg.candidaturaId) {
    const ja = lerCandidaturas(gid).find(x => x.id === reg.candidaturaId);
    if (ja && ja.status === 'pendente') return i.reply({ content: 'Sua ficha já foi enviada e está em análise.', flags: EFEMERA });
    if (ja && ja.status === 'aprovada') return i.reply({ content: 'Sua candidatura já foi aprovada.', flags: EFEMERA });
  }
  const cargo = cargoFuncaoPorKey(reg.cargoKey);
  if (!cargo) return i.reply({ content: 'Cargo inválido neste ticket.', flags: EFEMERA });
  novaSessaoFicha(gid, i.user.id, cargo.key);
  return i.reply({ content: `Ficha: ${cargo.tag} ${cargo.nome}. Preencha as etapas na ordem.`, ...montarEtapaFicha(cargo, 0), flags: EFEMERA });
}

async function abrirEtapaFicha(i) {
  const k = Number(i.customId.split(':')[2]);
  const sessao = sessaoFicha(i.guild.id, i.user.id);
  const cargo = sessao && cargoFuncaoPorKey(sessao.cargoKey);
  if (!cargo) return i.reply({ content: 'Sua ficha expirou. Clique em 📝 Preencher ficha de novo.', flags: EFEMERA });
  return i.showModal(modalDaEtapa(cargo, k));
}

// Recebe uma etapa. Se tiver erro, a etapa não é salva e o candidato preenche de novo.
async function salvarEtapaFicha(i) {
  const k = Number(i.customId.split(':')[2]);
  const sessao = sessaoFicha(i.guild.id, i.user.id);
  const cargo = sessao && cargoFuncaoPorKey(sessao.cargoKey);
  if (!cargo) return i.reply({ content: 'Sua ficha expirou. Clique em 📝 Preencher ficha de novo.', flags: EFEMERA });
  const etapas = dividirEtapas(camposDaFicha(cargo));
  if (!etapas[k]) return i.reply({ content: 'Etapa inválida.', flags: EFEMERA });

  const valores = {};
  const erros = [];
  for (const c of etapas[k]) {
    const v = (i.fields.getTextInputValue(c.id) || '').trim();
    valores[c.id] = v;
    if (!v) { erros.push(`${c.rotulo}: campo vazio.`); continue; }
    if (c.id === 'idade') {
      if (!/^\d{1,3}$/.test(v)) erros.push('Idade: use só números.');
      else if (Number(v) < 15) erros.push('O recrutamento da NVB é destinado a membros com 15 anos ou mais.');
    }
    if (c.id === 'roblox' && !/^[A-Za-z0-9_]{3,20}$/.test(v)) {
      erros.push('Nick no Roblox: use de 3 a 20 letras, números ou underline.');
    }
    if (c.simNao && !/^(sim|não|nao)\b/i.test(v)) erros.push(`Pergunta ${c.num}: escreva Sim ou Não no início da resposta.`);
  }
  if (erros.length) {
    return i.reply({
      content: `Esta etapa não foi salva:\n• ${erros.join('\n• ')}`,
      components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ticketficha:etapa:${k}`).setLabel(`Preencher etapa ${k + 1} de novo`).setStyle(ButtonStyle.Primary)
      )],
      flags: EFEMERA,
    });
  }
  Object.assign(sessao.respostas, valores);
  sessao.atualizadaEm = Date.now();

  if (k + 1 < etapas.length) {
    return i.reply({ content: `✅ Etapa ${k + 1} salva.`, ...montarEtapaFicha(cargo, k + 1), flags: EFEMERA });
  }
  return i.reply({ content: '✅ Ficha completa. Confira e envie.', components: [botaoEnviarFicha()], flags: EFEMERA });
}

// Envia a ficha para análise dentro do próprio ticket.
async function enviarFichaTicket(i) {
  await i.deferReply({ flags: EFEMERA });
  const responder = texto => i.editReply({ content: texto }).catch(() => null);
  const gid = i.guild.id;
  const reg = fichasTicketLer(gid)[i.channel?.id];
  if (!reg) return responder('Este canal não tem ficha de cargo.');
  if (i.user.id !== reg.candidatoId) return responder('Só quem abriu o ticket pode enviar a ficha.');
  const sessao = sessaoFicha(gid, i.user.id);
  const cargo = sessao && cargoFuncaoPorKey(sessao.cargoKey);
  if (!cargo) return responder('Sua ficha expirou. Clique em 📝 Preencher ficha de novo.');
  const campos = camposDaFicha(cargo);
  if (campos.some(c => !sessao.respostas[c.id])) return responder('Faltam respostas. Preencha todas as etapas antes de enviar.');

  const lista = lerCandidaturas(gid);
  if (lista.some(c => c.userId === i.user.id && c.status === 'pendente')) {
    return responder('Você já tem uma ficha pendente.');
  }
  const r = sessao.respostas;
  const nome = i.user.globalName || i.user.username;
  const agora = new Date().toISOString();
  const c = {
    id: crypto.randomUUID(),
    userId: i.user.id,
    usuario: nome,
    nomeDiscord: (r.discord || nome).slice(0, 40),
    idade: r.idade,
    roblox: r.roblox,
    motivo: '',
    experiencia: '',
    jaParticipou: '',
    horario: '',
    funcao: { key: cargo.key, tag: cargo.tag, nome: cargo.nome, id: cargo.id },
    fichaBasica: { nome: r.nome, idade: r.idade, roblox: r.roblox, discord: r.discord },
    fichaRespostas: campos.filter(x => x.pergunta).map(x => ({ numero: x.num, pergunta: x.rotulo, resposta: r[x.id] })),
    servidorOrigemId: gid,
    canalId: i.channel.id,
    origem: 'ticket',
    status: 'pendente',
    criadaEm: agora,
    historico: [{ quando: agora, acao: 'enviada' }],
  };
  lista.push(c);
  salvarCandidaturas(gid, lista);
  FICHA_SESSOES.delete(`${gid}:${i.user.id}`);

  const f = fichasTicketLer(gid);
  if (f[i.channel.id]) { f[i.channel.id].candidaturaId = c.id; fichasTicketSalvar(gid, f); }

  const destino = servidorDestinoCargo(gid);
  const idFichas = configCargo(gid).canalId;
  const canalFichas = destino && idFichas ? await destino.channels.fetch(idFichas).catch(() => null) : null;
  if (canalFichas && canalFichas.isTextBased()) {
    await postarFichaCargo(canalFichas, c);
    await i.channel.send({
      content: `📨 Ficha enviada para análise${destino.id !== gid ? ` no servidor **${destino.name}**` : ''}. Você será avisado(a) aqui quando houver uma decisão.`,
      allowedMentions: { parse: [] },
    }).catch(() => null);
  } else {
    await postarFichaCargo(i.channel, c);
  }
  salvarCandidaturas(gid, lista);
  await enviarHistoricoCargo(gid, c, null);

  const dm = await enviarDMCandidato(c.userId,
    '📋 Sua ficha de recrutamento foi recebida!\n\nEla está em análise no seu ticket. Você receberá uma mensagem quando houver uma decisão.');
  c.dmConfirmacao = dm && dm.ok ? { enviada: true, em: new Date().toISOString() } : { enviada: false, em: new Date().toISOString() };
  salvarCandidaturas(gid, lista);
  return responder(`✅ Ficha enviada para ${cargo.tag} ${cargo.nome}! A equipe vai analisar neste ticket.`);
}

// APROVAR, REPROVAR e VER FICHA dentro do ticket.
async function tratarDecisaoTicket(i) {
  const [, acao, gidOrigem, cid] = i.customId.split(':');
  await i.deferReply({ flags: EFEMERA });
  const responder = texto => i.editReply({ content: texto }).catch(() => null);
  if (!(await podeDecidirCargo(i, gidOrigem))) return responder('Você não tem permissão para decidir esta ficha.');
  const lista = lerCandidaturas(gidOrigem);
  const c = lista.find(x => x.id === cid);
  if (!c || !c.funcao) return responder('Candidatura não encontrada.');

  if (acao === 'verficha') {
    const respostas = c.fichaRespostas || [];
    const embeds = [new EmbedBuilder()
      .setColor(0x7c3aed)
      .setTitle(`Ficha: ${c.funcao.tag} ${c.funcao.nome}`.slice(0, 256))
      .addFields(
        { name: 'Candidato', value: `<@${c.userId}> (${c.usuario})`.slice(0, 1024), inline: true },
        { name: 'Nome', value: String(c.fichaBasica?.nome || '-').slice(0, 1024), inline: true },
        { name: 'Idade', value: String(c.idade || '-').slice(0, 1024), inline: true },
        { name: 'Roblox', value: String(c.roblox || '-').slice(0, 1024), inline: true },
        { name: 'Nick no Discord', value: String(c.nomeDiscord || '-').slice(0, 1024), inline: true },
        { name: 'Status', value: String(c.status).slice(0, 1024), inline: true },
      )];
    for (let k = 0; k < respostas.length; k += 4) {
      embeds.push(new EmbedBuilder().setColor(0x7c3aed).addFields(
        respostas.slice(k, k + 4).map(r => ({ name: `${r.numero}. ${r.pergunta}`.slice(0, 256), value: String(r.resposta || '-').slice(0, 1024) }))
      ));
    }
    return i.editReply({ embeds: embeds.slice(0, 10) }).catch(() => null);
  }

  if (c.status !== 'pendente') return responder('Esta ficha já foi decidida.');
  const origem = client.guilds.cache.get(gidOrigem);
  if (!origem) return responder('O bot não está mais no servidor de origem da candidatura.');
  const agora = new Date().toISOString();
  const avisos = [];
  if (acao === 'aprovar') {
    const membro = await origem.members.fetch(c.userId).catch(() => null);
    if (!membro) return responder('O candidato não está mais no servidor de origem.');
    try {
      await membro.roles.add(c.funcao.id);
    } catch (e) {
      return responder(`Não consegui dar o cargo ${c.funcao.tag} ${c.funcao.nome}: ${e.message}. Confira se o bot tem Gerenciar Cargos no servidor de origem e se o cargo dele está acima. A candidatura continua pendente.`);
    }
    c.cargoAplicado = { id: c.funcao.id, em: agora };
    const base = (membro.displayName || membro.user.globalName || membro.user.username).replace(/^\[[^\]]*\]NVB_/i, '').trim();
    await membro.setNickname(`${c.funcao.tag}NVB_${base}`.slice(0, 32)).catch(e => avisos.push(`apelido não alterado: ${e.message}`));
    c.status = 'aprovada';
  } else if (acao === 'recusar') {
    c.status = 'reprovada';
  } else {
    return responder('Ação desconhecida.');
  }
  c.decididaPor = i.user.id;
  c.decididaEm = agora;
  c.historico = [...(c.historico || []), { quando: agora, acao: c.status, por: i.user.id }];
  salvarCandidaturas(gidOrigem, lista);

  await enviarDMCandidato(c.userId, textoDecisaoCargo(gidOrigem, c)).catch(() => null);
  await i.message.edit({ embeds: [embedCandidaturaTicket(c)], components: botoesDecisaoTicket(c, false) }).catch(() => null);

  const resumo = `${c.status === 'aprovada' ? '✅ Aprovada' : '❌ Reprovada'}: ${c.funcao.tag} ${c.funcao.nome} — <@${c.userId}> por <@${i.user.id}>`;
  const idAprov = configCargo(gidOrigem).canalAprovacoesId || configCargo(gidOrigem).canalId;
  const canalAprov = idAprov ? await i.guild.channels.fetch(idAprov).catch(() => null) : null;
  if (canalAprov && canalAprov.isTextBased()) await canalAprov.send({ content: resumo, allowedMentions: { parse: [] } }).catch(() => null);
  const canalTicket = await origem.channels.fetch(c.canalId).catch(() => null);
  if (canalTicket && canalTicket.isTextBased()) await canalTicket.send({ content: resumo, allowedMentions: { parse: [] } }).catch(() => null);
  await enviarHistoricoCargo(gidOrigem, c, i.user.id);
  return responder(`${resumo}${avisos.length ? '\nAviso: ' + avisos.join('; ') : ''}`);
}

// ---------- tickets de parceria: segundo representante ----------
function normalizaTipoTicket(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^[^\p{L}]+/u, '').trim().toLowerCase();
}
const TIPOS_PARCERIA = ['parceria de cla', 'parceria de comunidade', 'parceria de mapa'];
function ehParceria(tipo) { return TIPOS_PARCERIA.includes(normalizaTipoTicket(tipo)); }

function lerParcerias(guildId) { return lerConfig()[guildId]?.parcerias || {}; }
function salvarParcerias(guildId, parcerias) {
  const cfg = lerConfig();
  cfg[guildId] = cfg[guildId] || {};
  cfg[guildId].parcerias = parcerias;
  salvarConfig(cfg);
}
function atualizarParceria(guildId, canalId, dados) {
  const todas = lerParcerias(guildId);
  todas[canalId] = dados;
  salvarParcerias(guildId, todas);
}
function registrarParceria(guildId, canalId, tipo, primeiroRepId) {
  atualizarParceria(guildId, canalId, {
    tipo, primeiroRepId, segundoRepId: null, token: null, tokenAtivo: false, criadoEm: new Date().toISOString(),
  });
}
function removerParceria(guildId, canalId) {
  const todas = lerParcerias(guildId);
  if (todas[canalId]) { delete todas[canalId]; salvarParcerias(guildId, todas); }
}

// Botões do ticket de parceria: gerar, invalidar, ver representantes e entrar.
// Apaga o link de convite do ticket (quando é invalidado ou o ticket fecha).
async function invalidarConviteParceria(guild, p) {
  if (!p || !p.inviteCode) return;
  await guild.invites.delete(p.inviteCode, 'Convite de segundo representante encerrado').catch(() => null);
  p.inviteCode = null;
  p.inviteCriadoEm = null;
}

// Entrada pelo link do segundo representante: libera o canal do ticket para quem entrou.
client.on('guildMemberAdd', async membro => {
  try {
    const abertas = Object.entries(lerParcerias(membro.guild.id))
      .filter(([, p]) => p.inviteCode && !p.segundoRepId && Date.now() - (p.inviteCriadoEm || 0) < 86400000);
    if (!abertas.length) return;
    if (Date.now() - (membro.joinedTimestamp || 0) > 60000) return;
    const atuais = await membro.guild.invites.fetch().catch(() => null);
    if (!atuais) return;
    // Link de uso único some depois de usado: o que sumiu foi o usado por esta entrada.
    const usado = abertas.find(([, p]) => !atuais.has(p.inviteCode));
    if (!usado) return;
    const [canalId, p] = usado;
    const canal = await membro.guild.channels.fetch(canalId).catch(() => null);
    if (!canal) return;
    await canal.permissionOverwrites.edit(membro.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
    p.segundoRepId = membro.id;
    p.inviteCode = null;
    p.inviteCriadoEm = null;
    p.tokenAtivo = false;
    p.token = null;
    atualizarParceria(membro.guild.id, canalId, p);
    await canal.send({
      content: `✅ Segundo representante conectado!\n\n<@${membro.id}> entrou neste ticket como segundo representante.\n\nAgora os representantes podem continuar o atendimento neste mesmo ticket.`,
      allowedMentions: { users: [membro.id] },
    }).catch(() => null);
  } catch (e) {
    console.error('Parceria (entrada pelo link):', e.message);
  }
});

async function tratarParceria(i) {
  const gid = i.guild.id;
  const canalId = i.channel?.id;
  const p = lerParcerias(gid)[canalId];
  const responder = texto => i.reply({ content: texto, flags: EFEMERA }).catch(() => null);
  if (!p) return responder('Este canal não é um ticket de parceria.');
  const equipe = !!i.member && (i.member.permissions.has(PermissionFlagsBits.Administrator) || i.member.permissions.has(PermissionFlagsBits.ManageGuild));
  const primeiro = i.user.id === p.primeiroRepId;
  const acao = i.customId.split(':')[1];

  if (acao === 'ver') {
    return responder(`👤 Primeiro representante: <@${p.primeiroRepId}>\n👤 Segundo representante: ${p.segundoRepId ? `<@${p.segundoRepId}>` : 'ainda não entrou'}`);
  }
  if (acao === 'gerar') {
    if (!primeiro && !equipe) return responder('Só o primeiro representante pode gerar o convite.');
    if (p.segundoRepId) return responder('Este ticket já tem um segundo representante.');
    await invalidarConviteParceria(i.guild, p);
    let link = null;
    try {
      const convite = await i.channel.createInvite({ maxUses: 1, maxAge: 86400, unique: true, reason: 'Segundo representante do ticket de parceria' });
      p.inviteCode = convite.code;
      p.inviteCriadoEm = Date.now();
      link = `https://discord.gg/${convite.code}`;
    } catch (e) {
      console.error('Parceria (criar convite):', e.message);
    }
    atualizarParceria(gid, canalId, p);
    if (!link) return responder('⚠️ Não consegui criar o convite. Confira se o bot tem Criar convite neste canal.');
    await i.channel.send({
      content: `🔗 **Convite do segundo representante**\nClique para entrar como segundo representante neste ticket. Vale 24 horas e só para uma entrada.\n${link}`,
      allowedMentions: { parse: [] },
    }).catch(() => null);
    return responder('✅ Convite postado no ticket.');
  }
  if (acao === 'adicionar') {
    if (!primeiro && !equipe) return responder('Só o primeiro representante ou a equipe pode adicionar o segundo representante.');
    if (p.segundoRepId) return responder('Este ticket já tem um segundo representante.');
    return i.reply({
      content: 'Escolha o membro que será o segundo representante. Ele precisa estar no servidor.',
      components: [new ActionRowBuilder().addComponents(
        new UserSelectMenuBuilder().setCustomId('parceria:escolher').setPlaceholder('Escolha o membro').setMinValues(1).setMaxValues(1)
      )],
      flags: EFEMERA,
    });
  }
  if (acao === 'invalidar') {
    if (!primeiro && !equipe) return responder('Só o primeiro representante ou a equipe pode invalidar o convite.');
    await invalidarConviteParceria(i.guild, p);
    p.token = null;
    p.tokenAtivo = false;
    p.tokenExpira = null;
    atualizarParceria(gid, canalId, p);
    return responder('❌ Convite invalidado.');
  }
  if (acao === 'entrar') {
    if (primeiro) return responder('Você é o primeiro representante deste ticket.');
    if (p.segundoRepId) return responder('Este ticket já tem um segundo representante.');
    if (!p.tokenAtivo || !p.token) return responder('Não há convite ativo. Peça ao primeiro representante para gerar um.');
    return i.showModal(new ModalBuilder()
      .setCustomId('parceria:modal')
      .setTitle('Segundo representante')
      .addComponents(new ActionRowBuilder().addComponents(
        new TextInputBuilder().setCustomId('codigo').setLabel('Código do convite').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(16)
      )));
  }
  return responder('Ação desconhecida.');
}

// Adiciona como segundo representante um membro que já está no servidor.
async function tratarEscolherSegundo(i) {
  await i.deferReply({ flags: EFEMERA });
  const responder = t => i.editReply({ content: t }).catch(() => null);
  const gid = i.guild.id;
  const canalId = i.channel.id;
  const p = lerParcerias(gid)[canalId];
  if (!p) return responder('Este canal não é um ticket de parceria.');
  if (i.user.id !== p.primeiroRepId && !(await podeAssumirTicket(i))) return responder('Só o primeiro representante ou a equipe pode fazer isso.');
  if (p.segundoRepId) return responder('Este ticket já tem um segundo representante.');
  const escolhido = i.values[0];
  if (escolhido === p.primeiroRepId) return responder('O primeiro representante não pode ser o segundo.');
  const membro = await i.guild.members.fetch(escolhido).catch(() => null);
  if (!membro) return responder('Esse membro não está no servidor.');
  await i.channel.permissionOverwrites.edit(escolhido, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
  await invalidarConviteParceria(i.guild, p);
  p.segundoRepId = escolhido;
  atualizarParceria(gid, canalId, p);
  await i.channel.send({
    content: `✅ Segundo representante conectado!\n\n<@${escolhido}> entrou neste ticket como segundo representante.\n\nAgora os representantes podem continuar o atendimento neste mesmo ticket.`,
    allowedMentions: { users: [escolhido] },
  }).catch(() => null);
  return responder('✅ Segundo representante adicionado.');
}

async function tratarModalParceria(i) {
  await i.deferReply({ flags: EFEMERA });
  const responder = texto => i.editReply({ content: texto }).catch(() => null);
  const gid = i.guild.id;
  const canalId = i.channel?.id;
  const p = lerParcerias(gid)[canalId];
  if (!p) return responder('Este canal não é um ticket de parceria.');
  if (i.user.id === p.primeiroRepId) return responder('Você é o primeiro representante deste ticket.');
  if (p.segundoRepId) return responder('Este ticket já tem um segundo representante.');
  if (!p.tokenAtivo || !p.token) return responder('Convite inválido ou já usado.');
  const codigo = (i.fields.getTextInputValue('codigo') || '').trim().toUpperCase();
  if (codigo !== p.token) return responder('Código inválido para este ticket.');
  try {
    await i.channel.permissionOverwrites.edit(i.user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
  } catch (e) {
    return responder('Não consegui liberar o canal para você: ' + e.message);
  }
  p.segundoRepId = i.user.id;
  p.tokenAtivo = false;
  p.token = null;
  atualizarParceria(gid, canalId, p);
  await i.channel.send({
    content: `✅ Segundo representante conectado!\n\n<@${i.user.id}> entrou neste ticket como segundo representante.\n\nAgora os representantes podem continuar o atendimento neste mesmo ticket.`,
    allowedMentions: { users: [i.user.id] },
  }).catch(() => null);
  return responder('Você entrou neste ticket como segundo representante.');
}

// ---------- /cargo: página com o menu dos cargos de função ----------
async function publicarPainelCargo(i) {
  const membro = await i.guild.members.fetch(i.user.id).catch(() => null);
  const admin = membro && (membro.permissions.has(PermissionFlagsBits.Administrator) || membro.permissions.has(PermissionFlagsBits.ManageGuild));
  if (!admin) return i.reply({ content: 'Só administradores podem publicar a página de cargos.', flags: EFEMERA });
  if (!configDaFuncao(i.guild.id, 'cargo').ativa) {
    return i.reply({ content: 'Ative o módulo Cargos de função no painel antes de publicar.', flags: EFEMERA });
  }
  if (!configDaFuncao(i.guild.id, 'ticket').ativa || !ticketsDaGuild(i.guild.id).length) {
    return i.reply({ content: 'Crie e ative um painel de Tickets antes de publicar a página de cargos.', flags: EFEMERA });
  }
  const lista = CARGOS_FUNCAO.map(c => `**${c.tag} ${c.nome}**`).join('\n');
  const embed = new EmbedBuilder()
    .setTitle('🦇 CARGOS DE FUNÇÃO DA NVB')
    .setDescription(`Escolha abaixo o cargo que deseja ocupar. Vai abrir um ticket privado com a sua ficha.\n\n${lista}`.slice(0, 4000))
    .setColor(0x3970ac);
  const ativos = cargosAtivosCargo(i.guild.id);
  const escolhidos = CARGOS_FUNCAO.filter(c => ativos.includes(c.key));
  const opcoesMenu = escolhidos.length ? escolhidos : CARGOS_FUNCAO;
  const menu = new StringSelectMenuBuilder()
    .setCustomId('cargo:menu')
    .setPlaceholder('Escolha o cargo de função...')
    .addOptions(opcoesMenu.map(c => ({ label: `${c.tag} ${c.nome}`.slice(0, 100), value: c.key })));
  const cfgCargo = configDaFuncao(i.guild.id, 'cargo').campos || {};
  const canal = (cfgCargo.canalPaginaId && i.guild.channels.cache.get(cfgCargo.canalPaginaId)) || i.channel;
  await canal.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] });
  return i.reply({ content: `Página de cargos publicada em <#${canal.id}>.`, flags: EFEMERA });
}

// Escolha no menu da página: abre o ticket do cargo (o ticket guarda a ficha).
async function abrirCargoPeloMenu(i) {
  if (!configDaFuncao(i.guild.id, 'cargo').ativa) return i.reply({ content: 'Os cargos de função estão desligados.', flags: EFEMERA });
  const cfg = configDaFuncao(i.guild.id, 'ticket');
  if (!cfg.ativa && !ticketsDaGuild(i.guild.id).length) return i.reply({ content: 'O sistema de tickets está desligado.', flags: EFEMERA });
  const ticket = ticketsDaGuild(i.guild.id)[0];
  if (!ticket) return i.reply({ content: 'Nenhum painel de Tickets configurado.', flags: EFEMERA });
  const cargo = cargoFuncaoPorKey(i.values[0]);
  if (!cargo) return i.reply({ content: 'Cargo inválido.', flags: EFEMERA });
  const ativos = cargosAtivosCargo(i.guild.id);
  if (ativos.length && !ativos.includes(cargo.key)) return i.reply({ content: 'Este cargo não está aberto no momento.', flags: EFEMERA });
  return await abrirTicketSeguro(i, ticket, { label: `${cargo.tag} ${cargo.nome}` });
}

client.on('interactionCreate', async i => {
  if (await nvbRecrutamento.tratar(i)) return; // recrutamento NVB (botões, modais e /nvbrecrutamento)
  if (i.isChatInputCommand() && i.commandName === 'avatar') return tratarAvatar(i);
  if (i.isChatInputCommand() && i.commandName === 'tenchikho') return tratarIA(i);
  if (i.isChatInputCommand() && i.commandName === 'aniversario') return tratarAniversario(i);
  if (i.isChatInputCommand() && i.commandName === 'aniversarios') return tratarListaAniversarios(i);
  if (i.isChatInputCommand() && i.commandName === 'premiar') return tratarPremiar(i);
  if (i.isChatInputCommand() && i.commandName === 'estatisticas') return tratarEstatisticas(i);
  if (i.isChatInputCommand() && i.commandName === 'mod') return tratarMod(i);
  if (i.isChatInputCommand() && i.commandName === 'interacao') return tratarInteracao(i);
  if (i.isChatInputCommand() && COMANDOS_ENTRETENIMENTO.some(c => c.name === i.commandName)) return tratarEntretenimento(i);
  if (i.isButton() && (i.customId.startsWith('quiz:') || i.customId.startsWith('livros:') || i.customId.startsWith('livropage:') || i.customId.startsWith('cardbook:') || i.customId.startsWith('livrocard:'))) return tratarBotaoEntretenimento(i);
  if (i.isChatInputCommand() && i.commandName === 'recrutamento') return publicarPainelRecrutamento(i);
  if (i.isChatInputCommand() && i.commandName === 'cargo') return publicarPainelCargo(i);
  if (i.isStringSelectMenu() && i.customId === 'cargo:menu' && i.guild) return abrirCargoPeloMenu(i);
  if (i.isButton() && i.customId === CANDIDATURA_BOTAO) return abrirModalCandidatura(i);
  if (i.isModalSubmit() && i.customId === CANDIDATURA_MODAL) return tratarModalCandidatura(i);
  if (i.isButton() && (i.customId === 'ticket:assumir' || i.customId === 'ticket:liberar') && i.guild) return protegerInteracao(tratarAssumir)(i);
  if (i.isButton() && i.customId === 'ticketficha:abrir' && i.guild) return protegerInteracao(abrirFichaTicket)(i);
  if (i.isButton() && i.customId.startsWith('ticketficha:etapa:') && i.guild) return protegerInteracao(abrirEtapaFicha)(i);
  if (i.isModalSubmit() && i.customId.startsWith('ticketficha:modal:') && i.guild) return protegerInteracao(salvarEtapaFicha)(i);
  if (i.isButton() && i.customId === 'ticketficha:enviar' && i.guild) return protegerInteracao(enviarFichaTicket)(i);
  if (i.isButton() && /^ticketficha:(aprovar|recusar|verficha):/.test(i.customId) && i.guild) return protegerInteracao(tratarDecisaoTicket)(i);
  if (i.isUserSelectMenu() && i.customId === 'parceria:escolher' && i.guild) return protegerInteracao(tratarEscolherSegundo)(i);
  if (i.isButton() && i.customId.startsWith('parceria:') && i.guild) return protegerInteracao(tratarParceria)(i);
  if (i.isModalSubmit() && i.customId === 'parceria:modal' && i.guild) return protegerInteracao(tratarModalParceria)(i);
  if (i.isButton() && i.customId.startsWith('recrutamento:') && i.guild) return tratarBotaoRecrutamento(i);
  if (i.isStringSelectMenu() && i.customId.startsWith('autocargo:') && i.guild) return tratarAutocargo(i);

  // Nunca deixe uma interação antiga ficar sem resposta. Isso é especialmente
  // útil enquanto o Discord atualiza/remova comandos antigos do cache.
  if (i.isChatInputCommand()) {
    return i.reply({ content: '⚠️ Este comando não está mais disponível no TENCHIKHO. Use um comando que apareça atualmente no menu /.', flags: EFEMERA }).catch(() => {});
  }

  if (!i.guild || !(i.isButton() || i.isStringSelectMenu())) return;
  try {
    const cfg = configDaFuncao(i.guild.id, 'ticket');
    if (!cfg.ativa && !ticketsDaGuild(i.guild.id).length) return i.reply({ content: 'O sistema de tickets está desligado.', flags: EFEMERA });
    if (i.isStringSelectMenu() && i.customId.startsWith('ticket:menu')) {
      const ticketId = i.customId.split(':')[2];
      const tickets = ticketsDaGuild(i.guild.id);
      const ticket = tickets.find(t => t.id === ticketId) || tickets[0];
      if (!ticket) return i.reply({ content: 'Este painel de ticket não está mais configurado.', flags: EFEMERA });
      const lista = parseOpcoes(ticket.opcoes);
      const idx = Number(String(i.values[0]).split(':')[1]);
      return await abrirTicketSeguro(i, ticket, lista[idx] || { label: 'Ticket' });
    }
    if (i.isButton() && i.customId.startsWith('ticket:abrir')) {
      const ticketId = i.customId.split(':')[2];
      const tickets = ticketsDaGuild(i.guild.id);
      const ticket = tickets.find(t => t.id === ticketId) || tickets[0];
      if (!ticket) return i.reply({ content: 'Este painel de ticket não está mais configurado.', flags: EFEMERA });
      return await abrirTicketSeguro(i, ticket, null);
    }
    if (i.isButton() && i.customId === 'ticket:fechar') return await fecharTicket(i);
  } catch (e) {
    console.error('Tickets:', e.message, e.stack);
    const msgErro = { content: `Não consegui abrir o ticket: ${e.message}. Confira se o bot tem Gerenciar Canais e se a categoria existe.`, flags: EFEMERA };
    if (i.deferred || i.replied) await i.editReply(msgErro).catch(() => {});
    else await i.reply(msgErro).catch(() => {});
  }
});

client.on('error', e => console.error('Erro no bot:', e.message));

// Conexão com o Discord: se falhar, mostra o motivo e tenta de novo sozinho (o painel e o /health continuam no ar).
const estadoBot = { erro: null, tentativas: 0 };
async function conectarDiscord() {
  estadoBot.tentativas++;
  try {
    await client.login(DISCORD_TOKEN);
    estadoBot.erro = null;
  } catch (e) {
    estadoBot.erro = e.message;
    let dica = '';
    if (/disallowed intents/i.test(e.message)) dica = ' → Developer Portal → seu app → Bot → Privileged Gateway Intents → ligue "Server Members Intent" e salve.';
    else if (/token/i.test(e.message)) dica = ' → Confira DISCORD_TOKEN no Render (use o token da aba Bot, sem aspas nem espaços).';
    console.error(`Falha ao conectar no Discord (tentativa ${estadoBot.tentativas}): ${e.message}${dica}`);
    try { client.destroy(); } catch { /* ignora */ }
    const espera = /token/i.test(e.message) ? 600000 : Math.min(300000, 15000 * estadoBot.tentativas);
    setTimeout(conectarDiscord, espera);
  }
}
conectarDiscord();


// ---------- sessões ----------
const sessoes = new Map();
const estados = new Map();

function cookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || '').split(';').map(s => s.trim().split('='))
      .filter(p => p.length === 2).map(([k, v]) => [k, decodeURIComponent(v)])
  );
}
function sessaoAtual(req) {
  const sid = cookies(req).sid;
  const s = sid && sessoes.get(sid);
  if (!s || s.expira < Date.now()) return null;
  return s;
}
// Administrador ou Gerenciar Servidor
function podeGerenciar(g) {
  const p = BigInt(g.permissoes);
  return (p & 0x8n) !== 0n || (p & 0x20n) !== 0n;
}

// ---------- servidor web ----------
const app = express();
app.use(express.json({ limit: '3mb' }));
// Painel antigo do bot (arquivos soltos na raiz: bot-painel.html etc.). Os caminhos /api, /auth e /convidar ganham o prefixo (/bot).
const htmlCache = {};
function enviarHtml(arquivo) {
  return (req, res) => {
    if (!htmlCache[arquivo]) {
      const bruto = fs.readFileSync(path.join(__dirname, arquivo), 'utf8');
      htmlCache[arquivo] = bruto.replace(/(["'`])\/(api|auth|convidar)(?=[\/?"'`])/g, `$1${PREFIXO}/$2`);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(htmlCache[arquivo]);
  };
}
for (const rota of ['/recrutamento', '/recrutamento.html']) app.get(rota, enviarHtml('bot-recrutamento.html'));
app.get('/assets/hero.jpg', (req, res) => res.sendFile(path.join(__dirname, 'bot-hero.jpg')));

app.get('/health', (req, res) => res.json({ ok: true, bot: client.isReady(), erro: estadoBot.erro, tentativas: estadoBot.tentativas, ping: client.isReady() ? client.ws.ping : null, uptimeSeconds: Math.floor(process.uptime()) }));

app.get('/convidar', (req, res) => {
  const url = 'https://discord.com/oauth2/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID,
    scope: 'bot applications.commands',
    permissions: process.env.BOT_PERMISSIONS || '0',
  });
  res.redirect(url);
});

const voltarDe = new Map();
// ---------- link do segundo representante (dentro ou fora do servidor) ----------
const parceriaEstados = new Map();

// Página do link: é ela que o Discord lê para montar a prévia (título, texto e imagem do site).
app.get('/parceria/entrar/:gid/:cid/:token', (req, res) => {
  const { gid, cid, token } = req.params;
  const p = lerParcerias(gid)[cid];
  if (!p || !p.tokenAtivo || !p.token || p.token !== token || Date.now() > (p.tokenExpira || 0)) {
    return res.status(400).send('Este link não é válido, já foi usado ou expirou. Peça um novo ao primeiro representante.');
  }
  const urlPagina = `${BASE}/parceria/entrar/${gid}/${cid}/${token}`;
  const urlLogin = `${BASE}/parceria/login/${gid}/${cid}/${token}`;
  const imagem = `${BASE}/assets/hero.jpg`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Segundo representante — NVB</title>
<meta name="description" content="Você foi convidado(a) para entrar como segundo representante deste ticket de parceria da NVB.">
<meta name="theme-color" content="#22c55e">
<meta property="og:site_name" content="Tenchikho">
<meta property="og:type" content="website">
<meta property="og:title" content="Segundo representante — NVB">
<meta property="og:description" content="Clique para entrar como segundo representante neste ticket de parceria.">
<meta property="og:url" content="${urlPagina}">
<meta property="og:image" content="${imagem}">
<meta name="twitter:card" content="summary_large_image">
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0f0c;color:#e5e7eb;font-family:system-ui,sans-serif;padding:24px;box-sizing:border-box}
  .cartao{max-width:420px;text-align:center}
  h1{color:#22c55e;font-size:22px;margin:0 0 12px}
  p{line-height:1.5;margin:0 0 24px}
  a.botao{display:inline-block;background:#22c55e;color:#06210f;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:999px}
</style>
</head>
<body>
<main class="cartao">
  <h1>Segundo representante</h1>
  <p>Você foi convidado(a) para entrar como segundo representante deste ticket de parceria da NVB. Clique abaixo para entrar com o Discord.</p>
  <a class="botao" href="${urlLogin}">Entrar com o Discord</a>
</main>
</body>
</html>`);
});

app.get('/parceria/login/:gid/:cid/:token', (req, res) => {
  const { gid, cid, token } = req.params;
  const p = lerParcerias(gid)[cid];
  if (!p || !p.tokenAtivo || !p.token || p.token !== token || Date.now() > (p.tokenExpira || 0)) {
    return res.status(400).send('Este link não é válido, já foi usado ou expirou. Peça um novo ao primeiro representante.');
  }
  const st = crypto.randomBytes(16).toString('hex');
  estados.set(st, Date.now() + 10 * 60e3);
  parceriaEstados.set(st, { gid, cid, token });
  const url = 'https://discord.com/oauth2/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'identify guilds.join',
    state: st,
  });
  res.redirect(url);
});

async function concluirEntradaParceria(res, accessToken, { gid, cid, token }) {
  const p = lerParcerias(gid)[cid];
  if (!p || !p.tokenAtivo || p.token !== token || Date.now() > (p.tokenExpira || 0)) {
    return res.status(400).send('Este link já foi usado, expirou ou foi invalidado.');
  }
  if (p.segundoRepId) return res.status(400).send('Este ticket já tem um segundo representante.');
  const guild = client.guilds.cache.get(gid);
  const canal = guild ? await guild.channels.fetch(cid).catch(() => null) : null;
  if (!guild || !canal) return res.status(500).send('Não encontrei o ticket. Avise a staff.');

  const usuario = await (await fetch('https://discord.com/api/users/@me', {
    headers: { Authorization: `Bearer ${accessToken}` },
  })).json();
  if (!usuario.id) return res.status(400).send('Não consegui identificar sua conta. Tente de novo.');

  // Adiciona ao servidor se ainda não estiver (201 = entrou, 204 = já estava).
  const add = await fetch(`https://discord.com/api/guilds/${gid}/members/${usuario.id}`, {
    method: 'PUT',
    headers: { Authorization: `Bot ${DISCORD_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ access_token: accessToken }),
  });
  if (add.status !== 201 && add.status !== 204) {
    console.error('Parceria (adicionar ao servidor):', add.status, await add.text().catch(() => ''));
    return res.status(500).send('Não consegui adicionar você ao servidor. Avise a staff.');
  }

  await canal.permissionOverwrites.edit(usuario.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true });
  p.segundoRepId = usuario.id;
  p.tokenAtivo = false;
  p.token = null;
  p.tokenExpira = null;
  atualizarParceria(gid, cid, p);
  await canal.send({
    content: `✅ Segundo representante conectado!\n\n<@${usuario.id}> entrou neste ticket como segundo representante.\n\nAgora os representantes podem continuar o atendimento neste mesmo ticket.`,
    allowedMentions: { users: [usuario.id] },
  }).catch(() => null);
  res.redirect(`https://discord.com/channels/${gid}/${cid}`);
}

app.get('/auth/login', (req, res) => {
  const st = crypto.randomBytes(16).toString('hex');
  estados.set(st, Date.now() + 10 * 60e3);
  voltarDe.set(st, req.query.voltar === '/recrutamento' ? '/recrutamento' : '/');
  const url = 'https://discord.com/oauth2/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: 'identify guilds',
    state: st,
  });
  res.redirect(url);
});

app.get('/auth/callback', async (req, res) => {
  const { code, state } = req.query;
  if (!code || !estados.has(state) || estados.get(state) < Date.now()) {
    return res.status(400).send('Login inválido. Tente de novo pelo painel.');
  }
  const destino = voltarDe.get(state) || '/';
  voltarDe.delete(state);
  estados.delete(state);
  try {
    const tokenResp = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
      }),
    });
    const token = await tokenResp.json();
    if (!token.access_token) return res.status(400).send('Falha no login com o Discord.');
    const pendenteParceria = parceriaEstados.get(state);
    if (pendenteParceria) {
      parceriaEstados.delete(state);
      return await concluirEntradaParceria(res, token.access_token, pendenteParceria);
    }
    const h = { Authorization: `Bearer ${token.access_token}` };
    const user = await (await fetch('https://discord.com/api/users/@me', { headers: h })).json();
    const guilds = await (await fetch('https://discord.com/api/users/@me/guilds', { headers: h })).json();

    const sid = crypto.randomBytes(24).toString('hex');
    sessoes.set(sid, {
      user: {
        id: user.id,
        nome: user.global_name || user.username,
        avatar: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128` : null,
      },
      guilds: guilds.map(g => ({ id: g.id, nome: g.name, icon: g.icon || null, permissoes: g.permissions })),
      expira: Date.now() + 12 * 3600e3,
    });
    res.setHeader('Set-Cookie', `sid=${sid}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=43200`);
    res.redirect(PREFIXO + destino);
  } catch (e) {
    console.error('Login:', e.message);
    res.status(500).send('Erro no login. Tente de novo.');
  }
});

app.post('/auth/logout', (req, res) => {
  const sid = cookies(req).sid;
  if (sid) sessoes.delete(sid);
  res.setHeader('Set-Cookie', 'sid=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const s = sessaoAtual(req);
  if (!s) return res.status(401).json({ error: 'Faça login com o Discord.' });
  const servidores = s.guilds.filter(podeGerenciar).map(g => ({
    id: g.id,
    nome: g.nome,
    icon: g.icon || null,
    botPresente: client.guilds.cache.has(g.id),
  }));
  res.json({ user: s.user, servidores, botOnline: client.isReady(), botNome: client.user ? client.user.username : null, botAvatar: client.user ? client.user.displayAvatarURL({ extension: 'png', size: 128 }) : null });
});

// Checa login, permissão no servidor e presença do bot antes de cada ação.
function autorizar(req, res) {
  const s = sessaoAtual(req);
  if (!s) { res.status(401).json({ error: 'Faça login com o Discord.' }); return null; }
  const g = s.guilds.find(x => x.id === req.params.id);
  if (!g || !podeGerenciar(g)) { res.status(403).json({ error: 'Sem permissão neste servidor.' }); return null; }
  const guild = client.guilds.cache.get(g.id);
  if (!guild) { res.status(409).json({ error: 'O bot não está neste servidor. Use "Convidar bot".' }); return null; }
  return guild;
}

app.get('/api/guilds/:id/funcoes', (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const lista = FUNCOES.map(f => ({ ...f, ...configDaFuncao(guild.id, f.chave) }));
  res.json({ funcoes: lista });
});

app.get('/api/guilds/:id/cargos', (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const cargos = guild.roles.cache
    .filter(r => !r.managed && r.id !== guild.id)
    .sort((a, b) => b.position - a.position)
    .map(r => ({ id: r.id, nome: r.name }));
  res.json({ cargos });
});

app.get('/api/guilds/:id/canais', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  await guild.channels.fetch().catch(() => {});
  const canais = guild.channels.cache
    .filter(c => c.type === ChannelType.GuildText)
    .map(c => ({ id: c.id, nome: c.name }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  res.json({ canais });
});

function validarCampos(chave, campos) {
  const esquema = CAMPOS[chave];
  if (!esquema) return { ok: true, valor: {} };
  const valor = {};
  for (const [nome, tipo] of Object.entries(esquema)) {
    const v = campos?.[nome];
    if (v === undefined || v === null || v === '') continue;
    if (tipo === 'bool') {
      valor[nome] = ['true', 'sim', true].includes(v);
    } else if (tipo === 'imagem') {
      const d = String(v);
      if (!/^data:image\/(png|jpeg|jpg);base64,/.test(d)) return { ok: false, erro: 'A foto precisa ser PNG ou JPG.' };
      valor[nome] = d;
    } else if (tipo === 'cor') {
      const cor = String(v).trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(cor)) return { ok: false, erro: `${nome} precisa ser uma cor no formato #RRGGBB.` };
      valor[nome] = cor;
    } else if (tipo === 'ids') {
      const lista = (Array.isArray(v) ? v : [v]).map(x => String(x)).filter(Boolean);
      if (lista.length > 10) return { ok: false, erro: `${nome}: no máximo 10 cargos.` };
      if (lista.some(x => !/^\d{17,20}$/.test(x))) return { ok: false, erro: `ID de cargo inválido em ${nome}.` };
      valor[nome] = lista;
    } else if (tipo === 'id') {
      if (!/^\d{17,20}$/.test(String(v))) return { ok: false, erro: `ID inválido em ${nome}.` };
      valor[nome] = String(v);
    } else {
      const limite = tipo === 'curto' ? 80 : tipo === 'titulo' ? 256 : tipo === 'longo' ? 1500 : tipo === 'enorme' ? 1000000 : LIMITE_TEXTO;
      const t = String(v).trim();
      if (t.length > limite) return { ok: false, erro: `${nome} passa de ${limite} caracteres.` };
      valor[nome] = t;
    }
  }
  return { ok: true, valor };
}

// Pré-visualização do cartão de Boas-vindas: usa o mesmo gerador do envio real.
app.post('/api/guilds/:id/boasvindas/preview', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const sessao = sessaoAtual(req);
  const v = validarCampos('boasvindas', req.body?.campos);
  if (!v.ok) return res.status(400).json({ error: v.erro });
  try {
    const membro = await guild.members.fetch(sessao.user.id);
    const salvo = configDaFuncao(guild.id, 'boasvindas').campos || {};
    const c = { ...v.valor, fotoArquivo: salvo.fotoArquivo };
    if (v.valor.removerFoto) delete c.fotoArquivo;
    if (v.valor.fotoDados) {
      const m = v.valor.fotoDados.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      c.fotoBuffer = Buffer.from(m[2], 'base64');
      if (c.fotoBuffer.length > 2 * 1024 * 1024) return res.status(400).json({ error: 'A foto passa de 2 MB.' });
    }
    const png = await gerarCartaoBoasVindas(membro, c);
    res.json({ imagem: 'data:image/png;base64,' + png.toString('base64') });
  } catch (e) {
    console.error('Pré-visualização de boas-vindas:', e.message);
    res.status(500).json({ error: 'Não consegui gerar a pré-visualização: ' + e.message });
  }
});

app.put('/api/guilds/:id/funcoes/:chave', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const { chave } = req.params;
  if (!FUNCOES.some(f => f.chave === chave)) return res.status(404).json({ error: 'Função não existe.' });
  const v = validarCampos(chave, req.body?.campos);
  if (!v.ok) return res.status(400).json({ error: v.erro });
  if (chave === 'boasvindas') {
    const anteriorC = configDaFuncao(guild.id, 'boasvindas').campos || {};
    if (v.valor.fotoDados) {
      const m = v.valor.fotoDados.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 2 * 1024 * 1024) return res.status(400).json({ error: 'A foto passa de 2 MB.' });
      const pasta = path.join(DATA_DIR, 'cartoes');
      fs.mkdirSync(pasta, { recursive: true });
      const arquivo = path.join(pasta, `${guild.id}-foto.${m[1] === 'png' ? 'png' : 'jpg'}`);
      fs.writeFileSync(arquivo, buf);
      v.valor.fotoArquivo = arquivo;
    } else if (v.valor.removerFoto) {
      if (anteriorC.fotoArquivo) fs.rmSync(anteriorC.fotoArquivo, { force: true });
    } else if (anteriorC.fotoArquivo) {
      v.valor.fotoArquivo = anteriorC.fotoArquivo;
    }
    delete v.valor.fotoDados;
    delete v.valor.removerFoto;
  }
  const ativa = !!req.body?.ativa;
  const fn = FUNCOES.find(f => f.chave === chave);
  if (ativa && !fn.implementada) {
    return res.status(400).json({ error: 'Esta função ainda não tem comportamento no bot.' });
  }
  if (chave === 'ticket') {
    // A função Tickets agora é gerenciada pelos endpoints /tickets.
    // Este endpoint continua existindo para compatibilidade e para ativar/desativar a função.
  }
  const cfg = lerConfig();
  cfg[guild.id] = cfg[guild.id] || {};
  if (chave === 'ticket') {
    const anterior = cfg[guild.id].ticket || {};
    cfg[guild.id][chave] = { ativa, campos: anterior.campos || v.valor, tickets: Array.isArray(anterior.tickets) ? anterior.tickets : [] };
  } else {
    cfg[guild.id][chave] = { ativa, campos: v.valor };
  }
  try { salvarConfig(cfg); } catch (e) { return res.status(500).json({ error: 'Não consegui salvar.' }); }
  res.json({ ok: true, configuracao: cfg[guild.id][chave] });
});

// ---------- gerenciamento de vários painéis de tickets ----------
app.get('/api/guilds/:id/tickets', (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const cfg = configDaFuncao(guild.id, 'ticket');
  res.json({ tickets: ticketsDaGuild(guild.id), ativa: !!cfg.ativa, historico: historicoTicketsCfg(guild.id) });
});

app.put('/api/guilds/:id/historico-tickets', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const servidorId = String(req.body?.servidorId || '');
  const canalId = String(req.body?.canalId || '');
  if (canalId && !/^\d{17,20}$/.test(canalId)) return res.status(400).json({ error: 'ID do canal inválido.' });
  if (servidorId && !/^\d{17,20}$/.test(servidorId)) return res.status(400).json({ error: 'ID do servidor inválido.' });
  const cfg = lerConfig();
  cfg[guild.id] = cfg[guild.id] || {};
  cfg[guild.id].historicoTickets = { servidorId, canalId };
  salvarConfig(cfg);
  res.json({ ok: true });
});

app.post('/api/guilds/:id/tickets', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  try {
    const campos = normalizaTicketConfig(req.body?.campos);
    if (!campos.canalPainelId) throw new Error('Escolha o canal do painel.');
    const ticket = { id: idTicketNovo(), ...campos };
    ticket.painelMsgId = await publicarPainelTicket(guild, ticket, ticket.id);
    const atuais = ticketsDaGuild(guild.id).filter(t => t.id !== 'legacy');
    const cfg = configDaFuncao(guild.id, 'ticket');
    salvarTicketsGuild(guild.id, [...atuais, ticket], cfg.ativa);
    res.json({ ok: true, ticket });
  } catch (e) {
    res.status(400).json({ error: 'Não consegui criar o ticket: ' + e.message });
  }
});

app.put('/api/guilds/:id/tickets/:ticketId', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  try {
    const id = String(req.params.ticketId);
    const todos = ticketsDaGuild(guild.id);
    const antigo = todos.find(t => t.id === id);
    if (!antigo) return res.status(404).json({ error: 'Ticket não encontrado.' });
    const campos = normalizaTicketConfig(req.body?.campos);
    if (!campos.canalPainelId) throw new Error('Escolha o canal do painel.');
    const novoId = id === 'legacy' ? idTicketNovo() : id;
    const ticket = { id: novoId, ...campos, painelMsgId: antigo.painelMsgId };
    if (antigo.canalPainelId && antigo.canalPainelId !== campos.canalPainelId && antigo.painelMsgId) {
      const canalAntigo = guild.channels.cache.get(antigo.canalPainelId);
      if (canalAntigo?.isTextBased()) {
        const msgAntiga = await canalAntigo.messages.fetch(antigo.painelMsgId).catch(() => null);
        if (msgAntiga) await msgAntiga.delete().catch(() => {});
      }
      ticket.painelMsgId = null;
    }
    ticket.painelMsgId = await publicarPainelTicket(guild, ticket, ticket.id);
    const atuais = todos.filter(t => t.id !== 'legacy' && t.id !== id);
    const atualizados = [...atuais, ticket];
    const cfg = configDaFuncao(guild.id, 'ticket');
    salvarTicketsGuild(guild.id, atualizados, cfg.ativa);
    res.json({ ok: true, ticket });
  } catch (e) {
    res.status(400).json({ error: 'Não consegui editar o ticket: ' + e.message });
  }
});

app.delete('/api/guilds/:id/tickets/:ticketId', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  try {
    const id = String(req.params.ticketId);
    const atuais = ticketsDaGuild(guild.id).filter(t => t.id !== 'legacy');
    const ticket = atuais.find(t => t.id === id);
    if (!ticket) return res.status(404).json({ error: 'Ticket não encontrado.' });
    if (ticket.painelMsgId && ticket.canalPainelId) {
      const canal = guild.channels.cache.get(ticket.canalPainelId);
      if (canal?.isTextBased()) {
        const msg = await canal.messages.fetch(ticket.painelMsgId).catch(() => null);
        if (msg) await msg.delete().catch(() => {});
      }
    }
    const cfg = configDaFuncao(guild.id, 'ticket');
    salvarTicketsGuild(guild.id, atuais.filter(t => t.id !== id), cfg.ativa);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Não consegui excluir o ticket: ' + e.message });
  }
});

// Envia uma mensagem de teste agora, usando os campos do formulário (sem salvar).
app.post('/api/guilds/:id/funcoes/:chave/teste', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const sessao = sessaoAtual(req);
  const { chave } = req.params;
  const fn = FUNCOES.find(f => f.chave === chave);
  if (!fn) return res.status(404).json({ error: 'Função não existe.' });
  if (!fn.implementada) return res.status(400).json({ error: 'Esta função ainda não tem comportamento no bot para testar.' });
  if (chave === 'saida') {
    const v = validarCampos(chave, req.body?.campos);
    if (!v.ok) return res.status(400).json({ error: v.erro });
    if (!v.valor.canalId) return res.status(400).json({ error: 'Escolha o canal de saída e clique em Salvar antes do teste.' });
    const canal = await guild.channels.fetch(v.valor.canalId).catch(() => null);
    if (!canal || !canal.isTextBased()) return res.status(400).json({ error: 'O bot não encontrou o canal de saída. Confira se ele tem permissão para ver e enviar mensagens nele.' });
    const membro = await guild.members.fetch(sessao.user.id).catch(() => null);
    const dados = dadosSaida(membro ? membro.id : sessao.user.id, membro ? membro.displayName : sessao.user.nome, guild, 'saiu');
    try {
      await enviarSaida(canal, v.valor, dados, membro ? membro.user.displayAvatarURL() : null, 'saiu', null);
    } catch (e) {
      return res.status(400).json({ error: 'Não consegui enviar o teste: ' + e.message });
    }
    return res.json({ ok: true, mensagem: 'Teste enviado no canal de saída.' });
  }
  if (chave === 'moderacao') {
    const v = validarCampos(chave, req.body?.campos);
    if (!v.ok) return res.status(400).json({ error: v.erro });
    if (!v.valor.logsCanalId) return res.status(400).json({ error: 'Escolha o canal de logs e clique em Salvar antes do teste.' });
    const canal = await guild.channels.fetch(v.valor.logsCanalId).catch(() => null);
    if (!canal || !canal.isTextBased()) return res.status(400).json({ error: 'O bot não encontrou o canal de logs.' });
    try { await canal.send('🧪 Teste: os logs de moderação vão aparecer aqui.'); }
    catch (e) { return res.status(400).json({ error: 'Não consegui enviar no canal de logs: ' + e.message }); }
    return res.json({ ok: true, mensagem: 'Teste enviado no canal de logs.' });
  }
  if (chave === 'recrutamento') {
    const v = validarCampos(chave, req.body?.campos);
    if (!v.ok) return res.status(400).json({ error: v.erro });
    const membro = await guild.members.fetch(sessao.user.id).catch(() => null);
    if (!membro) return res.status(400).json({ error: 'Você precisa estar no servidor para receber o teste.' });
    const nome = sessao.user.nome || membro.user.username;
    const targetGuild = client.guilds.cache.get(v.valor.servidorDestinoId || guild.id);
    if (!targetGuild) return res.status(400).json({ error: 'O bot não está no servidor de destino. Convide o bot para os dois servidores.' });
    if (!v.valor.canalId) return res.status(400).json({ error: 'Escolha o canal das fichas no servidor de destino e clique em Salvar antes do teste.' });
    const canalFichas = await targetGuild.channels.fetch(v.valor.canalId).catch(() => null);
    if (!canalFichas) return res.status(400).json({ error: 'O bot não encontrou o canal das fichas no servidor de destino. Confira as permissões.' });
    try {
      await canalFichas.send(`🧪 Teste: esta é a forma como as fichas vão aparecer aqui, com os botões Aprovar e Recusar.`);
    } catch (e) {
      return res.status(400).json({ error: 'Não consegui enviar no canal das fichas: ' + e.message + '. Dê ao bot as permissões Ver canal e Enviar mensagens nele.' });
    }
    if (v.valor.canalAprovacoesId) {
      const canalAprov = await targetGuild.channels.fetch(v.valor.canalAprovacoesId).catch(() => null);
      if (canalAprov?.isTextBased()) await canalAprov.send('🧪 Teste: este canal receberá o resultado de cada aprovação ou recusa.').catch(() => {});
    }
    const texto = textoAprovacao(v.valor, nome);
    try {
      await membro.send(texto);
    } catch (e) {
      return res.status(400).json({ error: 'Não consegui mandar a DM de teste: ' + e.message + '. Confira se o seu privado aceita mensagens de membros do servidor.' });
    }
    return res.json({ ok: true, mensagem: 'Teste enviado no servidor de destino: ficha no canal escolhido e resultado no canal de aprovações.' });
  }
  if (!['boasvindas', 'avisos'].includes(chave)) return res.status(400).json({ error: 'Esta função não tem teste de mensagem. Use Ativar.' });
  const v = validarCampos(chave, req.body?.campos);
  if (!v.ok) return res.status(400).json({ error: v.erro });
  const canalId = v.valor.canalId;
  if (!canalId) return res.status(400).json({ error: 'Escolha um canal para o teste.' });
  const canal = guild.channels.cache.get(canalId);
  if (!canal || !canal.isTextBased()) return res.status(400).json({ error: 'Canal inválido.' });
  const texto = chave === 'boasvindas'
    ? (v.valor.mensagem || 'Bem-vindo(a), {membro}!').replace(/\{membro\}/gi, `<@${sessao.user.id}>`)
    : '🧪 Teste da função Avisos.';
  try {
    console.log(`Teste de boas-vindas: cartao=${!!(chave === 'boasvindas' && v.valor.embed)} canal=${canal.name}`);
    if (chave === 'boasvindas' && v.valor.embed) {
      const membro = await guild.members.fetch(sessao.user.id);
      const cartao = montarBoasVindas(membro, { ...configDaFuncao(guild.id, 'boasvindas').campos, ...v.valor });
      await canal.send({ content: texto, ...cartao, allowedMentions: { users: [sessao.user.id] } });
    } else {
      await canal.send({ content: texto, allowedMentions: { users: [sessao.user.id] } });
    }
    if (chave === 'boasvindas' && v.valor.canalAnuncioId) {
      const canalAnuncio = guild.channels.cache.get(v.valor.canalAnuncioId);
      if (canalAnuncio && canalAnuncio.isTextBased()) {
        const textoAnuncio = (v.valor.textoAnuncio || 'Boas-vindas ao NVB, seja bem-vindo(a), {membro}!').replaceAll('{membro}', `<@${sessao.user.id}>`);
        await canalAnuncio.send({ content: textoAnuncio, allowedMentions: { users: [sessao.user.id] } });
      }
    }
    if (chave === 'boasvindas' && v.valor.dm) {
      const membro = await guild.members.fetch(sessao.user.id);
      const dmTexto = (v.valor.mensagemDm || 'Bem-vindo(a) ao servidor!').replaceAll('{membro}', membro.user.username);
      try {
        await membro.send({ content: dmTexto });
      } catch (e) {
        console.error('Teste de DM:', e.message);
        return res.status(400).json({ error: 'O canal foi enviado, mas não consegui mandar a DM: ' + e.message + '. Confira se o seu privado aceita mensagens de membros do servidor.' });
      }
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('Teste de boas-vindas:', e.message);
    res.status(500).json({ error: 'Não consegui enviar: ' + e.message });
  }
});

app.post('/api/guilds/:id/avisos', async (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const cfg = configDaFuncao(guild.id, 'avisos');
  if (!cfg.ativa) return res.status(400).json({ error: 'Ative a função Avisos antes de enviar.' });
  const canalId = String(req.body?.canalId || '');
  const texto = String(req.body?.texto || '').trim();
  if (!/^\d{17,20}$/.test(canalId)) return res.status(400).json({ error: 'Escolha um canal.' });
  if (!texto || texto.length > 1500) return res.status(400).json({ error: 'O aviso precisa ter de 1 a 1500 caracteres.' });
  const canal = guild.channels.cache.get(canalId);
  if (!canal || !canal.isTextBased()) return res.status(400).json({ error: 'Canal inválido.' });
  try {
    await canal.send({ content: texto, allowedMentions: { parse: [] } });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Não consegui enviar. Confira as permissões do bot nesse canal.' });
  }
});

const PORT = Number(process.env.PORT) || 3000;

// ---------- recrutamento ----------
const PERGUNTAS = [
  { campo: 'nomeDiscord', rotulo: 'Nome no Discord', max: 40 },
  { campo: 'idade', rotulo: 'Idade', max: 3 },
  { campo: 'experiencia', rotulo: 'Experiência', max: 500 },
  { campo: 'jaParticipou', rotulo: 'Já participou de algum clã/comunidade?', max: 300 },
  { campo: 'horario', rotulo: 'Horário disponível', max: 120 },
  { campo: 'motivo', rotulo: 'Motivo de entrar', max: 500 },
  { campo: 'roblox', rotulo: 'Nick no Roblox', max: 20 },
];
const CAND_DIR = path.join(DATA_DIR, 'candidaturas');
fs.mkdirSync(CAND_DIR, { recursive: true });
function arquivoCandidaturas(guildId) { return path.join(CAND_DIR, `${guildId}.json`); }
function lerCandidaturas(guildId) {
  try { return JSON.parse(fs.readFileSync(arquivoCandidaturas(guildId), 'utf8')); } catch { return []; }
}
function salvarCandidaturas(guildId, lista) {
  const f = arquivoCandidaturas(guildId);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(lista, null, 2));
  fs.renameSync(tmp, f);
}
function textoAprovacao(campos, nome) {
  return textoComMembro(campos.mensagemAprovacao, nome,
    'Parabéns, sua candidatura foi aprovada! Seja bem-vindo(a) à NVB.');
}
function textoComMembro(modelo, nome, padrao) {
  return (String(modelo || '').trim() || padrao).replace(/\{membro\}/g, nome);
}

// Envia DM diretamente pelo ID salvo na candidatura. Não depende de o candidato
// estar no servidor de recrutamento ou no servidor de destino.
async function enviarDMCandidato(userId, texto) {
  let ultimoErro = null;
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    try {
      const usuario = await client.users.fetch(String(userId), { force: true });
      if (!usuario) throw new Error('Usuário não encontrado.');
      const dm = await usuario.createDM();
      await dm.send({ content: String(texto), allowedMentions: { parse: [] } });
      return { ok: true };
    } catch (e) {
      ultimoErro = e;
      if (tentativa < 2) await new Promise(r => setTimeout(r, 700));
    }
  }
  return { ok: false, error: ultimoErro?.message || 'Falha desconhecida ao enviar DM.' };
}
async function podeAvaliar(s, guild) {
  const g = s.guilds.find(x => x.id === guild.id);
  if (g && podeGerenciar(g)) return true;
  const cargos = configDaFuncao(guild.id, 'recrutamento').campos?.cargosAvaliamIds || [];
  if (!cargos.length) return false;
  try {
    const m = await guild.members.fetch(s.user.id);
    return cargos.some(id => m.roles.cache.has(id));
  } catch { return false; }
}
async function autorizarRecrutamento(req, res) {
  const s = sessaoAtual(req);
  if (!s) { res.status(401).json({ error: 'Faça login com o Discord.' }); return null; }
  const guild = client.guilds.cache.get(req.params.id);
  if (!guild) { res.status(409).json({ error: 'O bot não está neste servidor.' }); return null; }
  if (!(await podeAvaliar(s, guild))) { res.status(403).json({ error: 'Sem permissão para ver as candidaturas.' }); return null; }
  return { s, guild };
}


// O servidor de destino é configurado no servidor público. As fichas e os resultados
// são enviados para o servidor da STAFF, enquanto a candidatura continua vinculada
// ao servidor público onde o membro a enviou.
function servidorDestinoRecrutamento(sourceGuildId) {
  const cfg = configDaFuncao(sourceGuildId, 'recrutamento').campos || {};
  return client.guilds.cache.get(cfg.servidorDestinoId || sourceGuildId) || null;
}

// Posta o resultado da decisão no canal de aprovações (se configurado).
async function postarResultadoCanal(targetGuild, sourceGuild, c, porId) {
  const campos = configDaFuncao(sourceGuild.id, 'recrutamento').campos || {};
  if (!campos.canalAprovacoesId) return;
  const canal = await targetGuild.channels.fetch(campos.canalAprovacoesId).catch(() => null);
  if (!canal || !canal.isTextBased()) return;
  const aprovada = c.status === 'aprovada';
  const embed = new EmbedBuilder()
    .setColor(aprovada ? 0x22c55e : 0xdc2626)
    .setTitle(aprovada ? '✅ Candidatura aprovada' : '❌ Candidatura recusada')
    .addFields(
      { name: 'Candidato', value: `<@${c.userId}> (${c.usuario})`, inline: true },
      { name: 'Roblox', value: c.roblox, inline: true },
      { name: 'Servidor', value: sourceGuild.name.slice(0, 1024), inline: true },
      { name: 'Decidida por', value: `<@${porId}>`, inline: true },
    )
    .setTimestamp(new Date());
  await canal.send({ embeds: [embed], allowedMentions: { parse: [] } });
}

// Aprovação/recusa acontece no servidor da STAFF. Quando aprovado, o bot altera
// apenas o apelido do membro no servidor público.
async function executarDecisao(targetGuild, sourceGuild, c, acao, porId) {
  const campos = configDaFuncao(sourceGuild.id, 'recrutamento').campos || {};
  const avisos = [];
  const agora = new Date().toISOString();
  const nomeCurto = (c.nomeDiscord || c.usuario || '').trim();
  if (acao === 'aprovar') {
    const membro = await sourceGuild.members.fetch(c.userId).catch(() => null);
    if (!membro) throw new Error('O candidato não está mais no servidor público.');

    const baseNome = (membro.displayName || membro.user.globalName || membro.user.username || nomeCurto)
      .replace(/^\[MRBS\]NVB_/i, '')
      .trim();
    const apelido = `[MRBS]NVB_${baseNome}`.slice(0, 32);
    try {
      await membro.setNickname(apelido);
      c.apelidoAplicado = apelido;
      c.apelidoAplicadoEm = agora;
    } catch (e) {
      avisos.push('Não consegui alterar o apelido no servidor público. Confira se o bot tem a permissão Gerenciar apelidos e se o cargo do bot está acima do cargo do candidato.');
      c.apelidoAplicado = null;
      c.apelidoErro = e.message;
    }

    const dmAprovacao = await enviarDMCandidato(c.userId, textoAprovacao(campos, nomeCurto));
    if (!dmAprovacao.ok) {
      avisos.push('Não consegui enviar a DM de aprovação: ' + dmAprovacao.error);
      c.dmAprovacao = { enviada: false, erro: dmAprovacao.error, em: agora };
    } else {
      c.dmAprovacao = { enviada: true, em: agora };
    }
    c.status = 'aprovada';
  } else {
    const texto = textoComMembro(campos.mensagemRecusa, nomeCurto,
      'Obrigado por se candidatar. Infelizmente, desta vez sua candidatura não foi aprovada.');
    const dmRecusa = await enviarDMCandidato(c.userId, texto);
    if (!dmRecusa.ok) {
      avisos.push('Não consegui enviar a DM de recusa: ' + dmRecusa.error);
      c.dmRecusa = { enviada: false, erro: dmRecusa.error, em: agora };
    } else {
      c.dmRecusa = { enviada: true, em: agora };
    }
    c.status = 'recusada';
  }
  c.historico = [...(c.historico || []), { quando: agora, acao: c.status, por: porId }];
  c.decididaEm = agora;
  try { await postarResultadoCanal(targetGuild, sourceGuild, c, porId); } catch (e) { console.error('Resultado no canal:', e.message); }
  return avisos;
}

// Monta a ficha no canal configurado no servidor da STAFF.
async function postarFichaNoCanal(sourceGuildId, c) {
  const sourceGuild = client.guilds.cache.get(sourceGuildId);
  if (!sourceGuild) return;
  const campos = configDaFuncao(sourceGuildId, 'recrutamento').campos || {};
  const targetGuild = servidorDestinoRecrutamento(sourceGuildId);
  if (!targetGuild || !campos.canalId) return;
  const canal = await targetGuild.channels.fetch(campos.canalId).catch(() => null);
  if (!canal) return;
  const embed = new EmbedBuilder()
    .setColor(0x22c55e)
    .setTitle(`Nova candidatura: ${c.usuario}`)
    .addFields(
      { name: 'Idade', value: c.idade.slice(0, 1024), inline: true },
      { name: 'Roblox', value: c.roblox.slice(0, 1024), inline: true },
      { name: 'Nome no Discord', value: c.nomeDiscord.slice(0, 1024), inline: true },
      { name: 'Candidato', value: `<@${c.userId}>`, inline: true },
      { name: 'Servidor de origem', value: sourceGuild.name.slice(0, 1024), inline: true },
      { name: 'Experiência', value: c.experiencia.slice(0, 1024) },
      { name: 'Já participou de clã/comunidade?', value: c.jaParticipou.slice(0, 1024) },
      { name: 'Horário disponível', value: c.horario.slice(0, 1024) },
      { name: 'Motivo de entrar', value: c.motivo.slice(0, 1024) },
    )
    .setFooter({ text: 'Status: pendente' });
  const botoes = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`recrutamento:aprovar:${sourceGuildId}:${c.id}`).setLabel('Aprovar').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`recrutamento:recusar:${sourceGuildId}:${c.id}`).setLabel('Recusar').setStyle(ButtonStyle.Danger),
  );
  const msg = await canal.send({ embeds: [embed], components: [botoes] });
  c.canalDestinoId = canal.id;
  c.mensagemId = msg.id;
}

// Depois de decidir, tira os botões da ficha no servidor da STAFF.
async function atualizarMensagemCanal(guild, c) {
  if (!c.canalDestinoId || !c.mensagemId) return;
  try {
    const canal = guild.channels.cache.get(c.canalDestinoId);
    if (!canal) return;
    const msg = await canal.messages.fetch(c.mensagemId);
    const rotulo = c.status === 'aprovada' ? 'aprovada' : 'recusada';
    const embed = EmbedBuilder.from(msg.embeds[0]).setFooter({ text: `Status: ${rotulo}` });
    await msg.edit({ embeds: [embed], components: [] });
  } catch (e) {
    console.error('Atualizar ficha no canal:', e.message);
  }
}

// Clique nos botões da ficha no servidor da STAFF.
async function tratarBotaoRecrutamento(i) {
  const partes = i.customId.split(':');
  const acao = partes[1];
  const sourceGuildId = partes[2];
  const cid = partes.slice(3).join(':');
  await i.deferUpdate();
  const responder = content => i.followUp({ content, flags: EFEMERA }).catch(() => null);
  const targetGuild = i.guild;
  const sourceGuild = client.guilds.cache.get(sourceGuildId);
  if (!sourceGuild) return responder('Servidor público da candidatura não encontrado.');
  const camposTarget = configDaFuncao(sourceGuild.id, 'recrutamento').campos || {};
  const membroClicou = await targetGuild.members.fetch(i.user.id).catch(() => null);
  if (!membroClicou) return responder('Não consegui confirmar a sua permissão.');
  const cargos = camposTarget.cargosAvaliamIds || [];
  const permitido = membroClicou.permissions.has(PermissionFlagsBits.Administrator)
    || membroClicou.permissions.has(PermissionFlagsBits.ManageGuild)
    || cargos.some(id => membroClicou.roles.cache.has(id));
  if (!permitido) return responder('Você não tem permissão para avaliar candidaturas.');

  const lista = lerCandidaturas(sourceGuild.id);
  const c = lista.find(x => x.id === cid);
  if (!c) return responder('Candidatura não encontrada.');
  if (c.status !== 'pendente') return responder('Esta candidatura já foi decidida.');
  try {
    const avisos = await executarDecisao(targetGuild, sourceGuild, c, acao === 'aprovar' ? 'aprovar' : 'recusar', i.user.id);
    salvarCandidaturas(sourceGuild.id, lista);
    await atualizarMensagemCanal(targetGuild, c);
    const texto = c.status === 'aprovada' ? 'Candidatura aprovada.' : 'Candidatura recusada.';
    await responder(avisos.length ? `${texto} Avisos: ${avisos.join(' ')}` : texto);
  } catch (e) {
    await responder(e.message);
  }
}

// ---------- candidatura direto no Discord (botão + modal) ----------
const CANDIDATURA_BOTAO = 'recrutamento:candidatar';
const CANDIDATURA_MODAL = 'recrutamento:modal';

// Admin publica o botão no canal atual.
async function publicarPainelRecrutamento(i) {
  const membro = await i.guild.members.fetch(i.user.id).catch(() => null);
  const admin = membro && (membro.permissions.has(PermissionFlagsBits.Administrator) || membro.permissions.has(PermissionFlagsBits.ManageGuild));
  if (!admin) return i.reply({ content: 'Só administradores podem publicar o botão de candidatura.', flags: EFEMERA });
  if (!configDaFuncao(i.guild.id, 'recrutamento').ativa) {
    return i.reply({ content: 'Ative o Recrutamento no painel antes de publicar o painel.', flags: EFEMERA });
  }
  const embed = new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle('🩸 RECRUTAMENTO — NVB')
    .setDescription(
      '🦇 **Faça parte da nossa linhagem!**\n\n' +
      'Quer entrar para a **Nytheris Vampyre Bloodline**? Clique no botão abaixo e preencha sua candidatura.\n\n' +
      '**📋 REQUISITOS**\n' +
      '• Ter **15 anos ou mais**\n' +
      '• Responder todas as perguntas\n' +
      '• Respeitar as regras da NVB\n' +
      '• Ter disponibilidade para participar da comunidade\n\n' +
      '📝 Clique em **Fazer Recrutamento** para começar sua candidatura.'
    )
    .setFooter({ text: 'NVB • Nytheris Vampyre Bloodline' });
  const linha = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(CANDIDATURA_BOTAO).setLabel('📝 Fazer Recrutamento').setStyle(ButtonStyle.Primary),
  );
  await i.channel.send({ embeds: [embed], components: [linha] });
  return i.reply({ content: 'Painel de recrutamento publicado neste canal.', flags: EFEMERA });
}

// Clique no botão: abre o formulário. Máximo de 5 campos por modal.
function abrirModalCandidatura(i) {
  if (!configDaFuncao(i.guild.id, 'recrutamento').ativa) {
    return i.reply({ content: 'O recrutamento está fechado no momento.', flags: EFEMERA });
  }
  const campo = (id, rotulo, { paragrafo = false, obrigatorio = false, max, dica = '' }) =>
    new ActionRowBuilder().addComponents(
      new TextInputBuilder()
        .setCustomId(id)
        .setLabel(rotulo)
        .setStyle(paragrafo ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setRequired(obrigatorio)
        .setMaxLength(max)
        .setPlaceholder(dica.slice(0, 100)),
    );
  const modal = new ModalBuilder()
    .setCustomId(CANDIDATURA_MODAL)
    .setTitle('Candidatura')
    .addComponents(
      campo('idade', 'Idade', { obrigatorio: true, max: 3, dica: 'Ex.: 17' }),
      campo('roblox', 'Nick no Roblox', { obrigatorio: true, max: 20, dica: 'Ex.: Mari_Build' }),
      campo('motivo', 'Motivo de entrar', { paragrafo: true, obrigatorio: true, max: 500 }),
      campo('experiencia', 'Experiência (opcional)', { paragrafo: true, max: 500 }),
      campo('jaParticipou', 'Já participou de clã/comunidade? (opcional)', { max: 300 }),
    );
  return i.showModal(modal);
}

// Envio do formulário: cria a candidatura diretamente no Discord.
async function tratarModalCandidatura(i) {
  await i.deferReply({ flags: EFEMERA });
  const responder = texto => i.editReply({ content: texto }).catch(() => null);
  const gid = i.guild.id;
  if (!configDaFuncao(gid, 'recrutamento').ativa) return responder('O recrutamento está fechado no momento.');

  const ler = id => (i.fields.getTextInputValue(id) || '').trim();
  const dados = {
    idade: ler('idade'),
    roblox: ler('roblox'),
    motivo: ler('motivo'),
    experiencia: ler('experiencia') || 'Não informado',
    jaParticipou: ler('jaParticipou') || 'Não informado',
    horario: 'Não informado',
  };
  if (!dados.motivo) return responder('Preencha o motivo de entrar.');
  if (!/^\d{1,3}$/.test(dados.idade)) return responder('Idade inválida. Use só números.');
  if (Number(dados.idade) < 15) return responder('O recrutamento da NVB é destinado a membros com 15 anos ou mais.');
  if (!/^[A-Za-z0-9_]{3,20}$/.test(dados.roblox)) {
    return responder('Nick no Roblox inválido. Use de 3 a 20 letras, números ou underline.');
  }

  const lista = lerCandidaturas(gid);
  if (lista.some(c => c.userId === i.user.id && c.status === 'pendente')) {
    return responder('Você já tem uma candidatura pendente.');
  }
  const nome = i.user.globalName || i.user.username;
  const c = {
    id: crypto.randomUUID(),
    userId: i.user.id,
    usuario: nome,
    nomeDiscord: nome.slice(0, 40),
    ...dados,
    origem: 'discord',
    status: 'pendente',
    criadaEm: new Date().toISOString(),
    historico: [{ quando: new Date().toISOString(), acao: 'enviada' }],
  };
  lista.push(c);
  salvarCandidaturas(gid, lista);

  const dmConfirmacao = await enviarDMCandidato(
    c.userId,
    '📋 Sua ficha de recrutamento foi recebida com sucesso!\n\n' +
    'Ela foi enviada para a equipe responsável e está aguardando análise.\n' +
    'Você receberá uma mensagem quando houver uma decisão.'
  );
  c.dmConfirmacao = dmConfirmacao.ok
    ? { enviada: true, em: new Date().toISOString() }
    : { enviada: false, erro: dmConfirmacao.error, em: new Date().toISOString() };
  salvarCandidaturas(gid, lista);

  postarFichaNoCanal(gid, c).then(() => salvarCandidaturas(gid, lista)).catch(e => console.error('Ficha no canal:', e.message));
  return responder('✅ Candidatura enviada! A equipe vai analisar e você receberá uma mensagem por DM com a decisão.');
}

app.get('/api/guilds/:id/recrutamento/permissao', async (req, res) => {
  const s = sessaoAtual(req);
  const guild = client.guilds.cache.get(req.params.id);
  if (!s || !guild) return res.json({ ok: false });
  res.json({ ok: await podeAvaliar(s, guild), publico: lerConfig()._recrutamentoPublico === guild.id });
});

app.get('/api/guilds/:id/recrutamento/candidaturas', async (req, res) => {
  const a = await autorizarRecrutamento(req, res);
  if (!a) return;
  const q = String(req.query.q || '').toLowerCase();
  const status = String(req.query.status || 'todos');
  const lista = lerCandidaturas(a.guild.id)
    .filter(c => status === 'todos' || c.status === status)
    .filter(c => !q || [c.usuario, c.nomeDiscord, c.roblox].some(v => String(v || '').toLowerCase().includes(q)))
    .map(({ historico, ...resto }) => resto)
    .sort((x, y) => (x.criadaEm < y.criadaEm ? 1 : -1));
  res.json({ candidaturas: lista });
});

app.get('/api/guilds/:id/recrutamento/candidaturas/:cid', async (req, res) => {
  const a = await autorizarRecrutamento(req, res);
  if (!a) return;
  const c = lerCandidaturas(a.guild.id).find(x => x.id === req.params.cid);
  if (!c) return res.status(404).json({ error: 'Candidatura não encontrada.' });
  res.json({ candidatura: c });
});

app.post('/api/guilds/:id/recrutamento/candidaturas/:cid/decisao', async (req, res) => {
  const a = await autorizarRecrutamento(req, res);
  if (!a) return;
  const acao = req.body?.acao;
  if (!['aprovar', 'recusar'].includes(acao)) return res.status(400).json({ error: 'Ação inválida.' });
  const lista = lerCandidaturas(a.guild.id);
  const c = lista.find(x => x.id === req.params.cid);
  if (!c) return res.status(404).json({ error: 'Candidatura não encontrada.' });
  if (c.status !== 'pendente') return res.status(409).json({ error: 'Esta candidatura já foi decidida.' });
  try {
    const avisos = await executarDecisao(a.guild, c, acao, a.s.user.id);
    salvarCandidaturas(a.guild.id, lista);
    await atualizarMensagemCanal(a.guild, c);
    const dm = acao === 'aprovar' ? (c.dmAprovacao || {}) : (c.dmRecusa || {});
    const dmStatus = dm.enviada
      ? { enviada: true, mensagem: 'DM enviada com sucesso.' }
      : { enviada: false, mensagem: 'DM não enviada: ' + (dm.erro || 'motivo não informado.') };
    res.json({ ok: true, status: c.status, avisos, dm: dmStatus });
  } catch (e) {
    res.status(409).json({ error: e.message });
  }
});

// Painel: lista e apagar (só administradores do servidor)
app.get('/api/guilds/:id/aniversarios', (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const lista = lerAniversarios(guild.id).slice().sort((x, y) => (x.mes - y.mes) || (x.dia - y.dia));
  res.json({ aniversarios: lista });
});
app.delete('/api/guilds/:id/aniversarios/:uid', (req, res) => {
  const guild = autorizar(req, res);
  if (!guild) return;
  const lista = lerAniversarios(guild.id);
  const nova = lista.filter(a => a.userId !== req.params.uid);
  if (nova.length === lista.length) return res.status(404).json({ error: 'Cadastro não encontrado.' });
  salvarAniversarios(guild.id, nova);
  res.json({ ok: true });
});


app.get('/api/guilds/:id/autocargos', (req, res) => {
  const g = autorizar(req, res);
  if (!g) return;
  res.json({ paineis: lerPaineis(g.id) });
});

app.post('/api/guilds/:id/autocargos', (req, res) => {
  const g = autorizar(req, res);
  if (!g) return;
  const { erros, valor } = validarPainel(req.body || {});
  if (erros.length) return res.status(400).json({ error: erros.join(' ') });
  const lista = lerPaineis(g.id);
  const id = String(req.body.id || '');
  const existente = id ? lista.find(p => p.id === id) : null;
  const painel = {
    id: existente?.id || crypto.randomUUID(),
    ...valor,
    mensagemId: existente?.mensagemId || null,
    canalPublicadoId: existente?.canalPublicadoId || null,
  };
  const avisos = [];
  const me = g.members.me;
  for (const o of painel.opcoes) {
    const r = g.roles.cache.get(o.cargoId);
    if (!r) avisos.push(`O cargo da opção "${o.nome}" não existe mais.`);
    else if (me && r.position >= me.roles.highest.position) avisos.push(`O bot precisa estar acima do cargo "${r.name}" na lista de cargos.`);
  }
  const idx = lista.findIndex(p => p.id === painel.id);
  if (idx >= 0) lista[idx] = painel; else lista.push(painel);
  salvarPaineis(g.id, lista);
  res.json({ ok: true, painel, avisos });
});

app.post('/api/guilds/:id/autocargos/:pid/publicar', async (req, res) => {
  const g = autorizar(req, res);
  if (!g) return;
  const lista = lerPaineis(g.id);
  const p = lista.find(x => x.id === req.params.pid);
  if (!p) return res.status(404).json({ error: 'Painel não encontrado.' });
  if (!p.opcoes.some(o => o.ativa)) return res.status(400).json({ error: 'Ative pelo menos uma opção antes de publicar.' });
  const canal = await g.channels.fetch(p.canalId).catch(() => null);
  if (!canal || !canal.isTextBased()) return res.status(400).json({ error: 'O bot não encontrou o canal. Confira o ID e as permissões dele nesse canal.' });
  try {
    const payload = montarPainelDiscord(p);
    let msg = null;
    if (p.mensagemId && p.canalPublicadoId === canal.id) msg = await canal.messages.fetch(p.mensagemId).catch(() => null);
    const novo = !msg;
    if (msg) await msg.edit(payload);
    else msg = await canal.send(payload);
    p.mensagemId = msg.id;
    p.canalPublicadoId = canal.id;
    salvarPaineis(g.id, lista);
    res.json({ ok: true, mensagem: novo ? 'Painel publicado no canal.' : 'Painel atualizado no canal.' });
  } catch (e) {
    res.status(400).json({ error: 'Não consegui publicar: ' + e.message });
  }
});

app.delete('/api/guilds/:id/autocargos/:pid', async (req, res) => {
  const g = autorizar(req, res);
  if (!g) return;
  const lista = lerPaineis(g.id);
  const p = lista.find(x => x.id === req.params.pid);
  if (!p) return res.status(404).json({ error: 'Painel não encontrado.' });
  if (p.mensagemId && p.canalPublicadoId) {
    const canal = await g.channels.fetch(p.canalPublicadoId).catch(() => null);
    if (canal) await canal.messages.delete(p.mensagemId).catch(() => {});
  }
  salvarPaineis(g.id, lista.filter(x => x.id !== p.id));
  res.json({ ok: true });
});



app.post('/api/guilds/:id/games/preparar', async (req, res) => {
  const g = autorizar(req, res);
  if (!g) return;
  try {
    const r = await prepararGames(g);
    const cfg = lerConfig();
    cfg[g.id] = cfg[g.id] || {};
    const anterior = cfg[g.id].games || { ativa: false, campos: {} };
    cfg[g.id].games = {
      ativa: anterior.ativa,
      campos: {
        ...anterior.campos,
        categoriaId: r.categoriaId,
        canalXadrezId: r.canais.xadrez,
        canalDamaId: r.canais.dama,
        canalCacaId: r.canais.caca,
        canalMatematicaId: r.canais.matematica,
        canalResultadosId: r.canais.resultados,
      },
    };
    salvarConfig(cfg);
    res.json({ ok: true, criados: r.criados });
  } catch (e) {
    res.status(400).json({ error: 'Não consegui criar os canais: ' + e.message + '. Confira se o bot tem a permissão Gerenciar canais.' });
  }
});

app.get('/api/guilds/:id/ranking', (req, res) => {
  const g = autorizar(req, res);
  if (!g) return;
  res.json({ ranking: lerRanking(g.id) });
});

async function mostrarRanking(i) {
  const r = lerRanking(i.guild.id);
  const lista = Object.entries(r).sort((a, b) => b[1].pontos - a[1].pontos).slice(0, 10);
  if (!lista.length) return i.reply({ content: 'Ainda não há partidas registradas neste servidor.' });
  const medalhas = ['🥇', '🥈', '🥉'];
  const linhas = lista.map(([, u], idx) => `${medalhas[idx] || `${idx + 1}.`} ${u.nome} — ${u.pontos} pts (V ${u.vitorias} · D ${u.derrotas} · E ${u.empates})`);
  const embed = new EmbedBuilder().setColor(0x22c55e).setTitle('🏆 RANKING GERAL').setDescription(linhas.join('\n'));
  return i.reply({ embeds: [embed] });
}

// Quem escuta a porta é o site (server.js); aqui só entregamos o painel e o cliente do Discord.
// ---------- ponte com o site novo (usada pelo server.js) ----------
// O site novo grava as telas em "records" e chama estas funções; o bot continua lendo o config.json de sempre.
const ponteSite = {
  pronto() { return client.isReady(); },

  // Tickets para a página /tickets (o login é verificado pelo server.js).
  async tickets(guildId, metodo, ticketId, campos) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return { status: 409, corpo: { error: 'O bot ainda não está neste servidor.' } };
    const atuais = ticketsDaGuild(guildId).filter(t => t.id !== 'legacy');
    if (metodo === 'GET') return { status: 200, corpo: { tickets: ticketsDaGuild(guildId) } };
    const ativa = configDaFuncao(guildId, 'ticket').ativa;
    try {
      if (metodo === 'POST') {
        const c = normalizaTicketConfig(campos);
        if (!c.canalPainelId) throw new Error('Escolha o canal do painel.');
        const ticket = { id: idTicketNovo(), ...c };
        ticket.painelMsgId = await publicarPainelTicket(guild, ticket, ticket.id);
        salvarTicketsGuild(guildId, [...atuais, ticket], true);
        return { status: 200, corpo: { ok: true } };
      }
      const ticket = atuais.find(t => t.id === ticketId);
      if (!ticket) return { status: 404, corpo: { error: 'Ticket não encontrado.' } };
      const canal = guild.channels.cache.get(ticket.canalPainelId);
      if (ticket.painelMsgId && canal?.isTextBased()) {
        const msg = await canal.messages.fetch(ticket.painelMsgId).catch(() => null);
        if (msg) await msg.delete().catch(() => {});
      }
      salvarTicketsGuild(guildId, atuais.filter(t => t.id !== ticketId), ativa);
      return { status: 200, corpo: { ok: true } };
    } catch (e) {
      console.error('[tickets]', e);
      return { status: 400, corpo: { error: 'Não consegui: ' + e.message } };
    }
  },

  // Canais de texto e cargos reais do servidor, direto do Discord.
  recursos(guildId) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return null;
    const canais = [...guild.channels.cache.values()]
      .filter(c => [0, 5].includes(c.type))
      .sort((a, b) => a.rawPosition - b.rawPosition)
      .map(c => ({ id: c.id, nome: c.name }));
    const topo = guild.members.me?.roles?.highest?.position ?? 0;
    const cargos = [...guild.roles.cache.values()]
      .filter(r => r.id !== guild.id && !r.managed)
      .sort((a, b) => b.position - a.position)
      .map(r => ({ id: r.id, nome: r.name, atribuivel: r.position < topo }));
    return { canais, cargos };
  },

  cartao(guildId, tipo) {
    const t = tipoValido(tipo);
    const c = configDaFuncao(guildId, BV_TIPOS[t].chave);
    const campos = { ...(c.campos || {}) };
    const temFoto = !!campos.fotoArquivo;
    delete campos.fotoArquivo;
    return { tipo: t, ativa: !!c.ativa, campos, temFoto };
  },

  salvarCartao(guildId, entrada, tipo) {
    const t = tipoValido(tipo); const T = BV_TIPOS[t];
    const v = validarCampos('boasvindas', entrada);
    if (!v.ok) return { ok: false, erro: v.erro };
    const cfg = lerConfig();
    cfg[guildId] = cfg[guildId] || {};
    const atual = cfg[guildId][T.chave] || { ativa: false, campos: {} };
    const campos = { ...(atual.campos || {}) };
    for (const [k, val] of Object.entries(entrada || {})) if (val === '' || val === null) delete campos[k]; // vazio = padrão
    Object.assign(campos, v.valor);
    if (v.valor.fotoDados) {
      const m = v.valor.fotoDados.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 2 * 1024 * 1024) return { ok: false, erro: 'A foto passa de 2 MB.' };
      const pasta = path.join(DATA_DIR, 'cartoes');
      fs.mkdirSync(pasta, { recursive: true });
      const arquivo = path.join(pasta, `${guildId}-${t}-foto.${m[1] === 'png' ? 'png' : 'jpg'}`);
      fs.writeFileSync(arquivo, buf);
      campos.fotoArquivo = arquivo;
    } else if (v.valor.removerFoto) {
      if (atual.campos?.fotoArquivo) fs.rmSync(atual.campos.fotoArquivo, { force: true });
      delete campos.fotoArquivo;
    }
    delete campos.dataTexto;
    delete campos.fotoDados;
    delete campos.removerFoto;
    if (campos.embed === undefined) campos.embed = true;
    if (T.dm) { delete campos.canalId; delete campos.cargoId; }
    if (t !== 'entrada') delete campos.cargoId;
    // Canal escolhido (ou DM) e não desligado manualmente: o envio passa a valer.
    const precisaCanal = !T.dm;
    const ativa = !campos.desligado && (precisaCanal ? !!campos.canalId : true);
    cfg[guildId][T.chave] = { ativa, campos };
    try { salvarConfig(cfg); } catch { return { ok: false, erro: 'Não consegui salvar.' }; }
    return { ok: true, ativa, canalId: campos.canalId || '' };
  },

  // Junta o que está na tela com o que já estava salvo e prepara a foto.
  _camposDoCartao(guildId, v, t) {
    const salvo = configDaFuncao(guildId, BV_TIPOS[t].chave).campos || {};
    const c = { ...salvo, ...v.valor, tipo: t };
    if (v.valor.removerFoto) delete c.fotoArquivo;
    if (v.valor.fotoDados) {
      const m = v.valor.fotoDados.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      c.fotoBuffer = Buffer.from(m[2], 'base64');
    }
    return { c, salvo };
  },

  // Envia um cartão de teste (canal, ou DM para quem clicou) com o que está na tela, salvo ou não.
  async enviarTeste(guildId, userId, entrada, tipo) {
    const t = tipoValido(tipo); const T = BV_TIPOS[t];
    const v = validarCampos('boasvindas', entrada);
    if (!v.ok) return { ok: false, erro: v.erro };
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return { ok: false, erro: 'O bot não está neste servidor.' };
    const { c } = ponteSite._camposDoCartao(guildId, v, t);
    if (c.fotoBuffer && c.fotoBuffer.length > 2 * 1024 * 1024) return { ok: false, erro: 'A foto passa de 2 MB.' };
    let membro;
    try { membro = await guild.members.fetch(userId); } catch { return { ok: false, erro: 'Não achei você neste servidor.' }; }
    try {
      if (T.dm) {
        await enviarCartaoMembro(membro, t, 'dm', c, '🧪 Teste: ');
        return { ok: true, canal: 'sua DM', dm: true };
      }
      if (!c.canalId) return { ok: false, erro: 'Escolha o canal para enviar o cartão.' };
      const canal = guild.channels.cache.get(c.canalId) || await guild.channels.fetch(c.canalId).catch(() => null);
      if (!canal || !canal.isTextBased()) return { ok: false, erro: 'Canal inválido ou o bot não enxerga esse canal.' };
      const eu = guild.members.me || await guild.members.fetchMe().catch(() => null);
      const perms = eu ? canal.permissionsFor(eu) : null;
      if (perms && !perms.has(['ViewChannel', 'SendMessages', 'AttachFiles'])) {
        return { ok: false, erro: `O bot precisa das permissões Ver canal, Enviar mensagens e Anexar arquivos em #${canal.name}.` };
      }
      await enviarCartaoMembro(membro, t, canal, c, '🧪 Teste: ');
      return { ok: true, canal: canal.name };
    } catch (e) {
      console.error('Teste de cartão:', e.message);
      if (T.dm) return { ok: false, erro: 'Não consegui mandar a DM: ' + e.message + '. Ative mensagens privadas de membros do servidor nas suas configurações de privacidade.' };
      return { ok: false, erro: 'Não consegui enviar: ' + e.message };
    }
  },

  async preview(guildId, userId, entrada, tipo) {
    const t = tipoValido(tipo);
    const v = validarCampos('boasvindas', entrada);
    if (!v.ok) return { ok: false, erro: v.erro };
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return { ok: false, erro: 'O bot não está neste servidor.' };
    const membro = await guild.members.fetch(userId);
    const salvo = configDaFuncao(guildId, BV_TIPOS[t].chave).campos || {};
    const c = { ...v.valor, tipo: t };
    if (!v.valor.removerFoto && salvo.fotoArquivo) c.fotoArquivo = salvo.fotoArquivo;
    if (v.valor.fotoDados) {
      const m = v.valor.fotoDados.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      c.fotoBuffer = Buffer.from(m[2], 'base64');
      if (c.fotoBuffer.length > 2 * 1024 * 1024) return { ok: false, erro: 'A foto passa de 2 MB.' };
    }
    const png = await gerarCartaoBoasVindas(membro, c);
    return { ok: true, imagem: 'data:image/png;base64,' + png.toString('base64') };
  },

  // Converte o que foi salvo na tela nova (Funções > Boas-vindas) na configuração real do bot.
  aplicarConfigSite(guildId, valor) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild || !valor || typeof valor !== 'object') return false;
    const estados = valor.estados || {};
    const configs = valor.configs || {};
    const G = 'Boas-vindas::';
    const ligado = nome => estados[G + nome] ?? true; // na tela nova, o padrão é ativado
    const texto = (...vs) => { for (const x of vs) if (typeof x === 'string' && x.trim()) return x.trim(); return ''; };
    const canalPorNome = n => {
      const nome = String(n || '').replace(/^#/, '').trim().toLowerCase();
      return nome ? (guild.channels.cache.find(c => [0, 5].includes(c.type) && c.name.toLowerCase() === nome)?.id || '') : '';
    };
    const cargoPorNome = n => {
      const nome = String(n || '').trim().toLowerCase();
      return nome ? (guild.roles.cache.find(r => r.id !== guild.id && !r.managed && r.name.toLowerCase() === nome)?.id || '') : '';
    };
    const cfg = lerConfig();
    cfg[guildId] = cfg[guildId] || {};
    const ler = chave => cfg[guildId][chave] || { ativa: false, campos: {} };

    // Mensagem de boas-vindas (+ cartão, DM e cargo automático)
    const mb = configs[G + 'Mensagem de boas-vindas'] || {};
    const pc = configs[G + 'Personalização do cartão'] || {};
    const dmc = configs[G + 'DM de boas-vindas'] || {};
    const cac = configs[G + 'Cargo automático'] || {};
    const bv = ler('boasvindas');
    const c1 = { ...(bv.campos || {}) };
    const canal = canalPorNome(texto(mb.canalBoasVindas, mb.canalBoasVindasEscolha, mb.canal));
    if (canal) c1.canalId = canal;
    const msg = texto(mb.mensagemBoasVindas, mb.mensagem);
    if (msg) c1.mensagem = msg.slice(0, LIMITE_TEXTO);
    const tit = texto(pc.tituloCartao, mb.tituloCartao);
    if (tit) c1.tituloCartao = tit.slice(0, 256);
    const desc = texto(pc.descricaoCartao, mb.descricaoCartao);
    if (desc) c1.textoCartao = desc.slice(0, LIMITE_TEXTO);
    if (estados[G + 'DM de boas-vindas'] !== undefined) c1.dm = !!estados[G + 'DM de boas-vindas'];
    const dm = texto(dmc.mensagemDM);
    if (dm) c1.mensagemDm = dm.slice(0, LIMITE_TEXTO);
    if (estados[G + 'Cargo automático'] === false) delete c1.cargoId;
    else {
      const r = cargoPorNome(texto(cac.cargo, mb.cargoAutomatico));
      if (r) c1.cargoId = r;
    }
    if (c1.embed === undefined) c1.embed = true;
    cfg[guildId].boasvindas = { ativa: !!ligado('Mensagem de boas-vindas') && !!c1.canalId, campos: c1 };

    // Mensagem de saída
    const sc = configs[G + 'Mensagem de saída'] || {};
    const sd = ler('saida');
    const c2 = { ...(sd.campos || {}) };
    const canalS = canalPorNome(texto(sc.canalDespedidaEscolha));
    if (canalS) c2.canalId = canalS;
    const ms = texto(sc.mensagemDespedida);
    if (ms) c2.mensagem = ms.slice(0, LIMITE_TEXTO);
    cfg[guildId].saida = { ativa: !!ligado('Mensagem de saída') && !!c2.canalId, campos: c2 };

    salvarConfig(cfg);
    return true;
  },
};

module.exports = { app, client, estadoBot, ponteSite, nvbRecrutamento };

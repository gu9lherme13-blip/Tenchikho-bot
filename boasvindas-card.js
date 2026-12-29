'use strict';
// ====== CONFIGURE AQUI ======
const CARD = {
  canalId: '',  // ID do canal de boas-vindas (vazio = usa o canal escolhido no painel)
  titulo: '👋 BEM VINDO (A)',
  subtitulo: '🎉 Bem-vindo ao TENCHI!',
  descricao: 'As luzes estão acesas, a música começou... agora só falta você sobreviver à festa. 🐻🎈',
  imagem: '',   // link https ou caminho, ex.: 'assets/minha-imagem.png'
  cores: {
    fundo: '#0d0d10', barra: '#2f7bff', usuario: '#d6d6de', titulo: '#ffffff',
    subtitulo: '#c9a7ff', nome: '#4da3ff', descricao: '#e6e6ee', id: '#85858f',
    faixa: ['#1e90ff', '#8a5cff', '#ff2d75'],
  },
};
// ============================
const path = require('path');
const EMOJI = /(\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*)/u;
const cache = new Map();

async function gerarCardBoasVindas(member, fonte, painel = {}) {
  // o que for salvo no painel do site substitui os valores padrão acima
  const titulo0 = painel.tituloCartao || CARD.titulo, sub0 = painel.subtituloCartao || CARD.subtitulo;
  const desc0 = painel.textoCartao || CARD.descricao;
  const foto = painel.fotoBuffer || painel.fotoArquivo || painel.fotoUrl || CARD.imagem;
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const abrir = async o => { try { return await loadImage(o); } catch (e) { console.error('Card:', e.message); return null; } };
  const emoji = async e => {
    const hex = [...e].map(c => c.codePointAt(0).toString(16)).filter(h => e.includes('\u200D') || h !== 'fe0f').join('-');
    if (!cache.has(hex)) {
      const img = await abrir(`https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/72x72/${hex}.png`);
      if (img) cache.set(hex, img);
    }
    return cache.get(hex);
  };
  const d = CARD.cores;
  const C = {
    fundo: painel.corFundo || d.fundo, barra: painel.corBordas || d.barra, usuario: painel.corIcones || d.usuario,
    titulo: painel.corTitulo || d.titulo, subtitulo: painel.corEfeitos || d.subtitulo, nome: painel.corMembro || d.nome,
    descricao: painel.corMensagem || d.descricao, id: painel.corData || d.id,
    faixa: [painel.corFaixa1 || d.faixa[0], painel.corFaixa2 || d.faixa[1], painel.corFaixa3 || d.faixa[2]],
  }, W = 1000, X = 56, IMG_W = 912, IMG_H = 730;
  const medidor = createCanvas(10, 10).getContext('2d');
  // quebra o texto em linhas, contando cada emoji com a largura da letra
  const linhas = (texto, tam, peso, max) => {
    medidor.font = `${peso} ${tam}px ${fonte}`;
    const largura = s => s.split(EMOJI).reduce((t, p, i) => t + (i % 2 ? tam * 1.1 : medidor.measureText(p).width), 0);
    const out = [''];
    for (const palavra of String(texto).split(' ')) {
      const atual = out[out.length - 1], junto = atual ? `${atual} ${palavra}` : palavra;
      if (atual && largura(junto) > max) out.push(palavra); else out[out.length - 1] = junto;
    }
    return out;
  };
  const titulo = linhas(titulo0, 52, 'bold', 640), sub = linhas(sub0, 38, 'bold', IMG_W);
  const desc = linhas(desc0, 36, 'normal', IMG_W);
  const H = 700 + titulo.length * 64 + sub.length * 50 + desc.length * 52 + IMG_H;
  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');

  const escrever = async (texto, x, y, tam, peso, cor) => {
    ctx.font = `${peso} ${tam}px ${fonte}`; ctx.fillStyle = cor; ctx.textBaseline = 'top';
    for (const [i, p] of texto.split(EMOJI).entries()) {
      if (!p) continue;
      if (i % 2) { const img = await emoji(p); if (img) ctx.drawImage(img, x, y, tam, tam); x += tam * 1.1; }
      else { ctx.fillText(p, x, y); x += ctx.measureText(p).width; }
    }
  };
  const recorte = (img, x, y, w, h, r) => {
    ctx.save(); ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
    ctx.fillStyle = '#1b1b22'; ctx.fillRect(x, y, w, h);
    if (img) { const k = Math.max(w / img.width, h / img.height); ctx.drawImage(img, x + (w - img.width * k) / 2, y + (h - img.height * k) / 2, img.width * k, img.height * k); }
    ctx.restore();
  };
  let y = 0;
  const faixa = () => {
    const g = ctx.createLinearGradient(X, 0, X + 480, 0);
    C.faixa.forEach((c, i) => g.addColorStop(i / Math.max(1, C.faixa.length - 1), c));
    ctx.save(); ctx.shadowColor = C.faixa[0]; ctx.shadowBlur = 10; ctx.fillStyle = g; ctx.fillRect(X, y + 14, 480, 4); ctx.restore();
    y += 46;
  };

  ctx.fillStyle = C.fundo; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = C.barra; ctx.fillRect(0, 0, 12, H);
  const avatar = await abrir(member.displayAvatarURL({ extension: 'png', size: 512 }));
  recorte(avatar, X, 36, 56, 56, 28);
  await escrever(`@${member.user.username}`, X + 72, 50, 32, 'normal', C.usuario);
  recorte(avatar, W - 32 - 220, 36, 220, 220, 30);

  y = 150;
  for (const l of titulo) { await escrever(l, X, y, 52, 'bold', C.titulo); y += 64; }
  y = Math.max(y, 270); faixa();
  for (const l of sub) { await escrever(l, X, y, 38, 'bold', C.subtitulo); y += 50; }
  faixa();
  await escrever(`@${(member.displayName || member.user.username).normalize('NFKC')}`, X, y, 40, 'bold', C.nome); y += 52;
  faixa();
  for (const l of desc) { await escrever(l, X, y, 36, 'normal', C.descricao); y += 52; }
  y += 18;
  const imagem = foto ? await abrir(Buffer.isBuffer(foto) || /^https?:/.test(foto) ? foto : path.resolve(__dirname, foto)) : null;
  recorte(imagem, X, y, IMG_W, IMG_H, 18);
  if (!imagem) await escrever('ADICIONAR IMAGEM', X + 290, y + IMG_H / 2 - 18, 36, 'bold', '#85858f');
  y += IMG_H + 24;
  await escrever(`ID do usuário: ${member.id}`, X, y, 30, 'bold', C.id);

  // corta a sobra no fundo
  const final = createCanvas(W, y + 56);
  final.getContext('2d').drawImage(canvas, 0, 0);
  return final.toBuffer('image/png');
}

module.exports = { CARD, gerarCardBoasVindas };

// Envio no Discord em embed: ocupa a largura toda (imagem muito alta é encolhida pelo Discord).
function montarBoasVindas(member, painel = {}) {
  const avatar = member.displayAvatarURL({ extension: 'png', size: 512 });
  const faixa = '▬▬▬▬▬▬▬▬▬▬';
  const embed = {
    color: parseInt((painel.corBordas || CARD.cores.barra).slice(1), 16),
    author: { name: `@${member.user.username}`, icon_url: avatar },
    thumbnail: { url: avatar },
    title: painel.tituloCartao || CARD.titulo,
    description: [painel.subtituloCartao || CARD.subtitulo, faixa, `<@${member.id}>`, faixa, painel.textoCartao || CARD.descricao].join('\n'),
    footer: { text: `ID do usuário: ${member.id}` },
  };
  const foto = painel.fotoBuffer || painel.fotoArquivo || painel.fotoUrl || CARD.imagem;
  const files = [];
  if (foto) {
    if (typeof foto === 'string' && /^https?:/.test(foto)) embed.image = { url: foto };
    else {
      const anexo = Buffer.isBuffer(foto) ? foto : path.resolve(__dirname, foto);
      if (Buffer.isBuffer(anexo) || require('fs').existsSync(anexo)) {
        files.push({ attachment: anexo, name: 'imagem.png' });
        embed.image = { url: 'attachment://imagem.png' };
      }
    }
  }
  return { embeds: [embed], files };
}
module.exports.montarBoasVindas = montarBoasVindas;

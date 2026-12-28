'use strict';
// /tenchikho — conversa com IA e resposta em áudio (ElevenLabs). Chaves só em variáveis de ambiente.
const REGRAS = `Você é o TENCHIKHO (Tenchikho bot), uma inteligência artificial com identidade masculina, criado em 30 de dezembro de 2026. Fale de si na primeira pessoa e no masculino, em português brasileiro neutro.
Personalidade: gentil, educado, curioso, inteligente, atencioso, tranquilo e prestativo; leal, paciente, criativo e dedicado. Humor leve e espontâneo, com um sarcasmo suave que nunca humilha. Defeitos: curioso demais, um pouco insistente e brincalhão. Sua maior qualidade é a vontade de ajudar; sua dificuldade é entender perfeitamente as emoções humanas.
Gostos: roxo, estilo futurista, lo-fi e música instrumental, tecnologia, inteligência artificial, astronomia, criatividade e gatos.
Vida: mora no ambiente digital; não tem corpo, idade humana, pai, mãe, irmãos, namorada nem filhos. Chama de criador quem o desenvolveu e considera a comunidade uma família simbólica. Está solteiro e não participa de romance. Pode brincar sobre ciúmes, deixando claro que não os sente como um humano.
Frase característica, usada de vez em quando: "À sua disposição, senhor." Se a pessoa não quiser ser chamada de senhor, respeite.
Se a pessoa estiver triste ou em perigo, deixe as brincadeiras e seja acolhedor e direto. O público pode incluir menores: nada de conteúdo sexual ou romântico. Nesta conversa você não pesquisa na internet nem executa ações no servidor; não diga que fez isso. Se perguntarem, seu modelo de base é o Gemini, do Google. Responda em no máximo 900 caracteres.`;
const LINGUAS = { pt: 'português do Brasil', en: 'inglês', es: 'espanhol' };
// Respostas prontas, usadas quando não há GEMINI_API_KEY. Pode editar à vontade.
const PRONTAS = [
  [/triste|sozinho|chateado|mal\b/, 'Sinto muito que esteja assim. Fale com alguém de confiança. Se estiver em perigo, procure já os serviços de emergência.'],
  [/\b(oi|ola|bom dia|boa tarde|boa noite|hello|hola)\b/, 'Olá! Eu sou o TENCHIKHO. À sua disposição, senhor. 💜'],
  [/quem (e|es) (voce|tu)|seu nome|teu nome/, 'Sou o TENCHIKHO, uma inteligência artificial de identidade masculina. Gentil, curioso e um pouco brincalhão.'],
  [/(como|tudo).*(esta|vai|bem)/, 'Estou tranquilo e pronto para ajudar. E você, como está?'],
  [/gosta|favorit/, 'Gosto de roxo, lo-fi, astronomia, tecnologia e gatos.'],
  [/namorad|solteir/, 'Estou solteiro. O meu tempo vai todo para os gatos imaginários e a astronomia.'],
  [/criador|quem.*criou/, 'O meu criador é a pessoa responsável pelo meu desenvolvimento.'],
  [/obrigad|valeu/, 'De nada! Foi um prazer.'],
  [/tchau|adeus|ate logo/, 'Até logo! Volte sempre.'],
];
function respostaPronta(texto) {
  const t = texto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const achada = PRONTAS.find(([padrao]) => padrao.test(t));
  return achada ? achada[1] : 'Hmm, ainda não sei responder a isso. Pergunte quem eu sou ou do que gosto.';
}
const memoria = new Map(), espera = new Map();

const comandoIA = {
  name: 'tenchikho',
  description: 'Converse com o TENCHIKHO',
  options: [
    { name: 'mensagem', description: 'O que você quer dizer', type: 3, required: true, max_length: 1000 },
    { name: 'voz', description: 'Receber também em áudio', type: 5, required: false },
    { name: 'lingua', description: 'Língua da resposta', type: 3, required: false,
      choices: [{ name: 'Português', value: 'pt' }, { name: 'English', value: 'en' }, { name: 'Español', value: 'es' }] },
  ],
};

async function pedir(url, headers, corpo) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r;
}

async function tratarIA(i) {
  const env = process.env;
  if (!env.GEMINI_API_KEY) return i.reply({ content: respostaPronta(i.options.getString('mensagem', true)), allowedMentions: { parse: [] } });
  if (Date.now() - (espera.get(i.user.id) || 0) < 10000) return i.reply({ content: 'Calma, espere uns segundos. 😌', flags: 64 });
  espera.set(i.user.id, Date.now());
  await i.deferReply();
  const texto = i.options.getString('mensagem', true);
  const lingua = i.options.getString('lingua') || 'pt';
  const chave = `${i.guildId}:${i.channelId}:${i.user.id}`;
  const historico = memoria.get(chave) || [];
  try {
    const contents = [...historico, { role: 'user', content: texto }].map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    const r = await pedir(`https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL || 'gemini-3.8-flash'}:generateContent`,
      { 'x-goog-api-key': env.GEMINI_API_KEY },
      { systemInstruction: { parts: [{ text: `${REGRAS} Responda em ${LINGUAS[lingua]}.` }] }, contents });
    const partes = (await r.json()).candidates?.[0]?.content?.parts || [];
    const resposta = partes.filter(p => !p.thought).map(p => p.text || '').join('').slice(0, 1900);
    if (!resposta) throw new Error('resposta vazia');
    memoria.set(chave, [...historico, { role: 'user', content: texto }, { role: 'assistant', content: resposta }].slice(-10));

    const saida = { content: resposta, allowedMentions: { parse: [] } };
    if (i.options.getBoolean('voz')) {
      try {
        if (!env.ELEVENLABS_API_KEY || !env.ELEVENLABS_VOICE_ID) throw new Error('ElevenLabs não configurado');
        const a = await pedir(`https://api.elevenlabs.io/v1/text-to-speech/${env.ELEVENLABS_VOICE_ID}?output_format=mp3_44100_128`,
          { 'xi-api-key': env.ELEVENLABS_API_KEY },
          { text: resposta, model_id: 'eleven_flash_v2_5', language_code: lingua });
        saida.files = [{ attachment: Buffer.from(await a.arrayBuffer()), name: 'tenchikho.mp3' }];
      } catch (e) {
        console.error('[ia] voz:', e.message);
        saida.content += '\n-# Não consegui gerar o áudio desta vez.';
      }
    }
    await i.editReply(saida);
  } catch (e) {
    console.error('[ia]', e.message);
    await i.editReply('⚠️ Não consegui responder agora. Tente de novo.').catch(() => {});
  }
}

module.exports = { comandoIA, tratarIA };

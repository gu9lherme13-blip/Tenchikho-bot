# TENCHIKHO — site com login Discord e servidores reais

Mesmo visual de antes, agora com:

- **Entrar no Painel de Controle**: login OAuth2 do Discord (escopos `identify guilds`), feito no backend.
- **Conta conectada**: foto, nome, @usuário/ID e se você é administrador (cards do menu e página Servidores).
- **Servidores**: lista real da sua conta (nome, ícone, membros, online), com os que você administra e onde o bot já está.
- **Servidor selecionado**: canais, cargos, dono e data de entrada do bot vêm da API do Discord.
- **Convidar o bot Discord**: continua separado do login (`/invite`) e funciona sem entrar.
- **Configurações por servidor**: salvas no backend, separadas por servidor.
- **Foto do bot**: o logo e todas as imagens do bot no site vêm do perfil real do bot no Discord (precisa do `DISCORD_BOT_TOKEN`). Para trocar, mude a foto do bot no Discord Developer Portal (Bot → Icon); o site atualiza em até 10 minutos. Sem o token, aparece um "T" roxo no lugar.

## Arquivos

| Arquivo | Para quê |
|---|---|
| `server.js` | Servidor (OAuth2, sessão, API de servidores, convite, salvamento) |
| `index.html` | O site |
| `package.json` | Configuração do Node (sem dependências, `npm install` não baixa nada) |

Os três ficam na mesma pasta. Precisa de Node 20 ou mais novo.

## 1. Discord Developer Portal

Acesse https://discord.com/developers/applications e abra o seu app.

1. **OAuth2 → Redirects → Add Redirect**: `https://SEU-SITE.onrender.com/auth/discord/callback`. Tem que ser igual a `DISCORD_REDIRECT_URI`. Para testar no computador, adicione também `http://localhost:3000/auth/discord/callback`.
2. **OAuth2 → Client Secret → Reset Secret**, e copie.
3. **Bot → Reset Token**, e copie. Não precisa ligar nenhum *Privileged Gateway Intent* para o site.

## 2. Render (Web Service)

- Build Command: `npm install`
- Start Command: `npm start`
- Em **Environment**, cadastre:

| Variável | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `DISCORD_CLIENT_ID` | Application ID do app |
| `DISCORD_CLIENT_SECRET` | Client Secret |
| `DISCORD_BOT_TOKEN` | Token do bot |
| `DISCORD_REDIRECT_URI` | `https://SEU-SITE.onrender.com/auth/discord/callback` |
| `SESSION_SECRET` | texto longo e aleatório (40+ caracteres) |

Para gerar o `SESSION_SECRET`:

```
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Opcionais:

- `BOT_INVITE_PERMISSIONS`: permissões pedidas no convite (padrão `1100349566038`).
- `DATA_DIR`: pasta onde ficam as configurações salvas (padrão `./data`).

### Conferir se está tudo certo

Abra `https://SEU-SITE.onrender.com/health`. Ele mostra `oauthConfigured` e, se faltar algo, a lista exata em `missing`.

### Atenção: disco do Render

O disco do plano grátis é apagado a cada deploy ou reinício, e as configurações salvas se perdem. Para mantê-las, crie um **Render Disk** e coloque a pasta dele em `DATA_DIR` (ex.: `/var/data`).

## 3. Como funciona (segurança)

- O `state` do OAuth2 é aleatório, fica em cookie criptografado de 10 minutos e é validado no retorno.
- A sessão é um cookie `HttpOnly`, `SameSite=Lax` (e `Secure` em produção), criptografado com AES-256-GCM usando o `SESSION_SECRET`. Os tokens do Discord nunca vão para o navegador.
- O token do usuário é renovado sozinho. No logout ele é revogado no Discord.
- Client Secret e Bot Token existem só nas variáveis de ambiente do servidor.
- O salvamento exige login e confere no Discord se você ainda administra o servidor.
- Só o `index.html` é servido pela web. `server.js` e a pasta de dados não ficam acessíveis.
- Só dá para selecionar e configurar servidores em que você é dono, administrador ou tem *Gerenciar Servidor*.

## 4. Rotas

| Rota | O que faz |
|---|---|
| `GET /auth/discord` | Inicia o login no Discord |
| `GET /auth/discord/callback` | Retorno do Discord (valida o state e cria a sessão) |
| `GET /api/me` | Conta conectada e lista de servidores |
| `GET /api/guilds/:id` | Detalhes do servidor (canais, cargos, dono, entrada do bot) |
| `POST /api/guilds/select` | Seleciona o servidor a configurar |
| `POST /api/logout` | Desconecta e revoga o token |
| `GET /invite` | Convite do bot (não exige login). Aceita `?guild_id=` |
| `POST /actions` | Salva e lê configurações, separadas por servidor |
| `GET /health` | Mostra a configuração e o que falta |

## 5. Mensagens de erro do login

Se algo falhar, o site mostra um aviso no topo:

- **Autorização cancelada**: você clicou em cancelar no Discord.
- **Link expirado ou aberto em outra aba**: o state não bateu. Tente entrar de novo.
- **Discord recusou a autorização**: confira `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` e `DISCORD_REDIRECT_URI`.
- **Login não configurado**: aparece junto com a lista de variáveis que faltam.
- **Cookies bloqueados**: ative os cookies no navegador.

## 6. O que ainda é exemplo

Os números do painel de atividade (comandos hoje, ranking, tickets, fila de música) continuam de demonstração, porque só o bot rodando consegue fornecer esses dados reais.

Conta, servidores, ícones, membros, canais, cargos, dono e data de entrada do bot são reais.

## 7. Pagamentos (links de assinatura)

Os botões **Assinar** dos planos abrem o link de pagamento que você cadastrar. O dinheiro cai na conta do serviço de pagamento (ex.: Mercado Pago) e você transfere para o seu banco.

1. Crie a conta no Mercado Pago e confirme seu cadastro.
2. No app ou site, na seção **Planos de Assinaturas**, crie um plano para cada linha da tabela. Nos mensais, ative o teste grátis de 7 dias.
3. Copie o link de cada plano e cadastre em **Environment** no Render, com estes nomes:

| Variável | Plano | Valor sugerido |
|---|---|---|
| `PAY_LINK_PREMIUM_MONTHLY` | Premium mensal | R$ 7,90/mês |
| `PAY_LINK_PREMIUM_YEARLY` | Premium anual | R$ 75,84/ano |
| `PAY_LINK_ULTIMATE_MONTHLY` | Ultimate mensal | R$ 14,90/mês |
| `PAY_LINK_ULTIMATE_YEARLY` | Ultimate anual | R$ 143,04/ano |
| `PAY_LINK_INFINITY_MONTHLY` | Infinity mensal | R$ 24,90/mês |
| `PAY_LINK_INFINITY_YEARLY` | Infinity anual | R$ 239,04/ano |

Regras:

- Só links que começam com `https://` são aceitos. Qualquer outro valor é ignorado.
- Variável vazia ou ausente: sem link (e sem Pix, seção 8), o botão daquele plano mostra **Em breve** e fica desativado.
- Os links são públicos, não são segredo. Nunca coloque senha ou token do Mercado Pago aqui.
- Esta etapa **não libera o plano sozinha**: depois do pagamento, você confere no Mercado Pago e libera o plano do cliente manualmente. A liberação automática exige uma integração a mais.

## 8. Pagar com Pix (direto na sua conta, sem cartão)

Com estas variáveis, o botão **Assinar** de cada plano pago abre a janela **Pagar com Pix**: valor do plano, QR Code e Pix Copia e Cola prontos, sem taxa de serviço. O dinheiro cai direto na sua conta (ex.: Nubank).

| Variável | O que colocar |
|---|---|
| `PIX_KEY` | Sua chave Pix. Use uma **chave aleatória** criada só para isso (não use o CPF: ele fica público no site) |
| `PIX_NAME` | O nome do recebedor, como aparece na sua conta (até 25 letras) |
| `PIX_CITY` | Sua cidade (opcional, até 15 letras; padrão `BRASIL`) |
| `PIX_SUPPORT_URL` | Link `https://` para onde o cliente envia o comprovante, por exemplo o convite do seu servidor de suporte (opcional) |

Como funciona:

- Os valores são definidos no servidor (Premium R$ 7,90 / R$ 75,84, Ultimate R$ 14,90 / R$ 143,04, Infinity R$ 24,90 / R$ 239,04). O cliente não consegue alterar o valor.
- Se um plano tiver `PAY_LINK_*` (seção 7), o botão abre esse link. Sem o link, abre o Pix.
- O plano **Grátis** não usa Pix.
- Esta etapa **não confirma o pagamento sozinha**: você confere no app do banco e libera o plano do cliente manualmente.
- O Pix não renova sozinho. No período seguinte, o cliente paga de novo.
- O teste grátis de 7 dias, nesse modo, você concede manualmente.
- Cobrar com frequência em conta de pessoa física pode ter implicações (conta, impostos). Confirme com seu banco ou um contador.

## 9. Enquanto o pagamento não está ativo ("Em breve")

Sem nenhuma forma de pagamento configurada (nem `PAY_LINK_*` nem `PIX_KEY`), os botões **Assinar** dos planos Premium, Ultimate e Infinity mostram **Em breve** e ficam desativados. O plano Grátis continua normal ("Começar grátis"). Preços e benefícios continuam visíveis.

Para ativar depois, basta cadastrar as variáveis das seções 7 ou 8 no Render. Não precisa trocar nenhum arquivo.

## 10. Tenchikho News (portal em `/news`)

Portal de notícias, eventos, comentários e chat público, integrado ao site. Os dados ficam no mesmo `DATA_DIR` do site (`news.json` e a pasta `news-uploads/`), então **seguem a mesma regra da seção de dados: use um Disco Persistente no Render** para não perder publicações e comentários em novos deploys.

**Como o site chega lá:** menu → **Eventos** → card **TENCHIKHO NEWS** → página de apresentação → botão **Entrar no Tenchikho News** (`/news`).

**Endereços:** `/news` (feed), `/news/noticias`, `/news/atualizacoes`, `/news/anuncios`, `/news/eventos`, `/news/chat`, `/news/sobre`, `/news/p/<slug>` (cada publicação), `/news/admin` (painel) e `/news/sitemap.xml`.

**Variáveis de ambiente (nenhum segredo vai no código):**

| Variável | Para quê |
|---|---|
| `NEWS_ADMIN_IDS` | **Obrigatória para o painel.** ID(s) de usuário do Discord do TENCHIKHO, separados por vírgula. Só essas contas entram em `/news/admin` (precisa do login Discord já configurado) |
| `NEWS_DISCORD_CHANNEL_ID` | Opcional. Canal onde o bot avisa novas publicações e eventos (usa o `DISCORD_BOT_TOKEN` que já existe) |
| `SITE_URL` | Opcional. Endereço do site para os links de compartilhamento (padrão: o domínio do `DISCORD_REDIRECT_URI`) |

Como pegar seu ID: Discord → Configurações → Avançado → Modo desenvolvedor, depois clique com o botão direito no seu perfil → Copiar ID do usuário.

**Permissões:** só existem **TENCHIKHO** (publica, edita, exclui, modera, administra) e **Visitantes** (leem, reagem, comentam, respondem, participam do chat). Toda permissão é conferida no servidor. Visitantes são identificados por um cookie assinado (ou pela conta Discord, se estiverem logados). Não há contas novas.

**Segurança:** conteúdo de visitantes é exibido sempre como texto (sem HTML), com bloqueio de scripts, limite de frequência, limite de links, anti-duplicado, denúncias, silenciar/banir, proteção contra CSRF (cabeçalho próprio + checagem de origem), upload validado pela assinatura do arquivo (PNG/JPG/GIF/WEBP até 4 MB) e CSP restritiva nas páginas.

**Rodar localmente:** `DATA_DIR=./data SESSION_SECRET=qualquercoisa-bem-longa NEWS_ADMIN_IDS=SEU_ID node server.js` e abra `http://localhost:3000/news`. Para entrar no painel é preciso o login Discord configurado (seção de login). **Testes:** `npm run test:news`.

**Sem dados de exemplo:** o portal começa vazio e mostra avisos honestos ("Nenhuma publicação ainda"). Tudo que aparece foi criado por você no painel.

## 11. Status real do bot

A página **Status & Novidades** do site mostra só dados reais. O bot envia um sinal de vida para o site e o site exibe online/offline, ping, tempo ativo e a contagem de servidores (vinda do próprio Discord). Sem sinal do bot, a página mostra "Aguardando o primeiro sinal do bot" e "Indisponível": nunca números inventados.

**Variável:** `BOT_API_KEY` (24+ caracteres, a mesma no site e no bot). Guia e exemplo em `docs/BOT_API.md`.

## 12. Bot do Discord dentro do site (um serviço só)

O bot roda **no mesmo serviço do site**: o `server.js` carrega o `bot.js`, que conecta ao Discord e o painel antigo do bot (`/bot/`) foi removido: tudo é configurado pelo site (Funções), e o cartão de boas-vindas neon fica em **`/cartao`** (menu → *Cartão de boas-vindas*). Com isso, manter o site acordado (UptimeRobot em `/health`) também mantém o bot online, e só um serviço gasta horas grátis do Render.

* **Variáveis:** o bot reaproveita as do site: `DISCORD_BOT_TOKEN` (token do bot), `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` e `DISCORD_REDIRECT_URI`. Opcionais: `BOT_PUBLIC_URL` (padrão: `SEU-SITE/bot`) e `BOT_DESLIGADO=1` (desliga o bot neste serviço).
* **Discord Developer Portal:** (1) *Bot → Privileged Gateway Intents*: ligue **Server Members Intent**; (2) *OAuth2 → Redirects*: adicione `https://www.tenchikho.site/bot/auth/callback`.
* **Diagnóstico:** `/health` mostra `botNoSite` (`online`, `erro`) e `/bot/health` detalha. Se o bot falhar ao carregar ou ao conectar, o **site continua no ar** e o motivo aparece nesses endereços; o bot tenta reconectar sozinho.
* **Importante:** só uma cópia do bot pode rodar com o mesmo token. Apague o serviço antigo `Tenchikho-bot` no Render depois de confirmar que este funciona.
* As configurações do bot ficam em `DATA_DIR/config.json` (no plano grátis zeram a cada novo deploy; só um disco persistente evita isso).

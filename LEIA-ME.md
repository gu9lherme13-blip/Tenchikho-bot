# Tenchikho Bot — como ligar (Render, plano grátis)

Este projeto é **só o bot** (e o painel dele). Ele roda num serviço do Render **separado do site**.

## 1. Discord Developer Portal (discord.com/developers → seu app)
- **Bot → Privileged Gateway Intents:** ligue **Server Members Intent** e salve.
- **Bot → Reset Token** (ou copie o atual): guarde o token, ele vai para o Render.
- **OAuth2 → Redirects:** adicione `https://NOME-DO-SEU-BOT.onrender.com/auth/callback` (o endereço você só sabe no passo 3; volte aqui depois).

## 2. GitHub
Crie um repositório novo (ex.: `Tenchikho-bot`) → **Add file → Upload files** → selecione **todos** os arquivos desta pasta (index.js, interacoes.js, entretenimento.js, package.json, index.html, recrutamento.html, hero.jpg, LEIA-ME.md) → **Commit changes**.

## 3. Render
**New + → Web Service** → conecte o repositório do bot →
- Name: `tenchikho-bot` · Region: a mesma do site · Runtime: Node · Instance: Free
- Build Command: `npm install` · Start Command: `npm start`
- **Environment** (Add Environment Variable):
  - `DISCORD_TOKEN` = token do passo 1
  - `CLIENT_ID` = ID da aplicação (General Information → Application ID)
  - `DISCORD_CLIENT_SECRET` = Client Secret (OAuth2)
  - `PUBLIC_URL` = o endereço do serviço (aparece no topo, tipo `https://tenchikho-bot.onrender.com`; crie o serviço, copie o endereço, cadastre aqui e faça **Manual Deploy → Deploy latest commit**)
  - (opcional) `DATA_DIR` — só funciona com disco persistente (plano pago)

## 4. Conferir
Abra `PUBLIC_URL/health`:
- `"bot": true` → online no Discord ✅
- `"faltando": [...]` → falta variável no Render
- `"erro": "Used disallowed intents"` → falta o Server Members Intent
- `"erro": "An invalid token..."` → token errado (copie de novo, sem espaços)

## 5. UptimeRobot
Novo monitor **HTTP(s)** → URL `PUBLIC_URL/health` (do **bot**) → intervalo 5 min.

## Atenção às horas grátis do Render
O plano grátis dá ~750 horas por mês para **todos** os serviços juntos. Um serviço ligado o mês inteiro usa ~744. Por isso: monitore **só o bot** no UptimeRobot (o site pode dormir quando ninguém usa) e **não** preencha `SITE_URL` (o bot ficaria chamando o site a cada 45 s e o manteria acordado). Se quiser os dois sempre no ar, o Render cobra a partir de ~US$ 7/mês por serviço.

> Dados do painel (configurações) ficam em arquivo no próprio serviço; no plano grátis eles **zeram** a cada novo deploy/reinício. Para manter, é preciso disco persistente (pago).

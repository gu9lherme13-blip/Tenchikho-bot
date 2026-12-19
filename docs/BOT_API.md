# Sinal de vida do bot (página Status do site)

* Endereço: `POST https://SEU-SITE/api/bot/v1/heartbeat`
* Cabeçalho: `Authorization: Bearer <BOT_API_KEY>` (variável do servidor, 24+ caracteres, a mesma no bot). Nunca coloque essa chave no navegador nem no GitHub.
* Corpo (JSON): `{ "version": "2.5.1", "ping": 42, "uptimeSeconds": 3600 }`
* Envie a cada 30–60 segundos. Se passarem ~2,5 minutos sem sinal, o site mostra "Sem sinal do bot".

```js
// discord.js, Node 18+
setInterval(() => fetch(process.env.SITE_URL + '/api/bot/v1/heartbeat', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + process.env.BOT_API_KEY, 'Content-Type': 'application/json' },
  body: JSON.stringify({ version: '2.5.1', ping: client.ws.ping, uptimeSeconds: Math.floor(process.uptime()) })
}).catch(console.error), 45_000);
```

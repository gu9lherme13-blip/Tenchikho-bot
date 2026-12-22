# NVB — Sistema de recrutamento (Tenchikho)

## Como funciona
1. **Servidor principal**: painel com botão "Fazer inscrição" → formulário (2 etapas) → canal privado `recrutamento-<roblox>-<número>` com a ficha e os botões ASSUMIR, DESASSUMIR, REESCREVER, ENVIAR FICHA, EXCLUIR (+ OBSERVAÇÕES / MOTIVO).
2. **Servidor da central**: ao ENVIAR FICHA, a ficha vai para o canal de fichas com APROVAR, RECUSAR, CONSULTAR FICHA (+ DEVOLVER P/ CORREÇÃO, o procedimento autorizado para liberar uma ficha já enviada).
3. **Aprovada** → registro oficial publicado no canal de registros do servidor principal. **Recusada** → fica só na central/site.
4. **Site**: `https://tenchikho.site/nvb-recrutamento` (também aparece no menu como "NVB Recrutamento" para quem tem acesso).

Usuário e ID do Discord da ficha vêm automaticamente do Discord (o Discord limita formulários a 5 campos, por isso a inscrição tem 2 etapas). Nome do recrutador e do administrador também vêm do Discord.

## Configuração (uma vez)
1. Convide o bot para os **dois** servidores. Permissões: Gerenciar canais, Ver canais, Enviar mensagens, Anexar arquivos, Incorporar links, Gerenciar mensagens, Ler histórico. Intent "Server Members" ligada (já usada pelo bot).
2. Entre no site com o Discord → **NVB Recrutamento** → **Configuração** (só administradores veem). Escolha:
   - Servidor principal e servidor da central;
   - Categoria dos atendimentos (opcional), canal de registros oficiais (principal), canal de fichas (central);
   - Cargos de recrutadores e da administração (principal) e cargos que aprovam/recusam (central).
   Também dá para colar os IDs diretamente pela API; tudo é validado (servidor, canal e cargo precisam existir).
3. Na mesma tela, escolha o canal e clique **Publicar painel de inscrição** (ou use `/nvbrecrutamento` no canal desejado, como administrador).
4. Opcional: `NVB_ADMIN_IDS=id1,id2` no ambiente dá acesso de administrador do gerenciamento a esses usuários (além de quem tem cargo de aprovador/administração ou permissão Administrador).

## Dados
`DATA_DIR/nvb-recrutamento.json` (+ `.bak`). Gravação atômica; bot e site usam o mesmo módulo e o mesmo arquivo. Se o bot ficar offline, o que não foi publicado (ficha na central, registro oficial) é reenviado sozinho ao voltar e a cada 5 minutos.

## Teste
`npm run test:nvb` (simula Discord e site: fluxo completo, permissões, duplicidades, filtros, CSV, reinício e recuperação).

# Confiabilidade

## WebSocket Deriv

- Canal público (ticks) e canal de trading (OTP) são independentes; queda de um não deve derrubar o outro. Ver [DERIV_OAUTH_MIGRATION.md](DERIV_OAUTH_MIGRATION.md).
- OTP expira: reconexão do canal de trading exige novo OTP (testes em `derivServiceOtpAuth.test.ts`, diagnóstico em `derivTokenDiagnostics.ts`).
- Queda só do canal público: o `DerivService` guarda as assinaturas de ticks e as refaz em cada reconexão, até a Deriv confirmar, inclusive as que caíram antes da primeira resposta. Pedido igual ainda sem resposta não é repetido: o módulo que reassina no `market.open` e a reconexão dividem o mesmo (`derivMarketReconnect.test.ts`).
- Laboratório W/L: tick perdido com ele ligado (queda do canal, computador suspenso) é percebido pelo intervalo entre dois ticks (`MAX_TICK_GAP_S`), sem depender do evento de reconexão; o `LabRuntime` busca a lacuna da volatilidade e segura os ticks dela até a resposta (D56 do [plano](exec-plans/active/2026-11-28-laboratorio-padroes-wl.md), `labRuntime.test.ts`).
- Pedido já enviado pelo canal público é rejeitado na queda (`Disconnected`) ou depois de 20 s sem resposta (`Timeout`): quem chama precisa tratar a rejeição. A reassinatura não depende disso. O canal é de todos os módulos: quem escuta `deriv.history` confere se o pedido é seu.
- Troca de conta (`switchAccount`) em tempo real sem recarregar a página (Differ/Ultra 2).

## Bots no browser

- **Safety timeout de 30s** destrava o engine quando a resposta do contrato se perde (Ultra 2).
- **Trava de trade único**: evita compras concorrentes antes da liquidação.
- **Conta por aba**: cada aba fica na conta da sua primeira conexão (`pageAccount` no `DerivService`) e só muda por troca pedida nela; `active_token` e `deriv_accounts` são de todas as abas. Para ler a conta use `getStorageDerivAccount()` ou `getToken()`, e para gravar `saveAccount()` (que mantém os tokens gravados e não recria uma sessão encerrada), nunca o `localStorage` direto. Se a conta da aba some (outro login Deriv), ela não conecta em outra e pede para recarregar. Compra só sai se o socket for da conta da tela.
- **Persistência tolerante a falha**: `persistBotOperation` nunca lança. A operação fica em `localStorage` (`op_pending:<id>`, sem o token) até o servidor confirmar, e é reenviada ao abrir a área logada ou quando a rede volta (`flushPendingOperations`), só com o login do mesmo usuário. O dono é o usuário com que a página abriu (`setPageOwner`, no layout) ou, no laboratório, o gravado com a ordem; a data do relatório é a da liquidação (`settledAt`), não a do reenvio.
- **Combo (Over+Under)**: falha de uma perna degrada para perna única (*demotion*) com PnL unificado.
- Estado de config em `localStorage`; o que não existir ou for inválido cai em default.
- **Trava de REAL entre módulos**: clássico (Ultra 2) e Laboratório W/L (`/laboratorio-wl`) não operam real ao mesmo tempo. Quem decide é a Web Locks API (`services/realLease.ts`, ligada em `hooks/realLeases.ts`): o laboratório pede a trava `exclusive` e o clássico, `shared` (duas abas do clássico convivem). O navegador concede de forma atômica e solta quando a aba morre; não expira por tempo. O laboratório confere a posse em cada ordem. O `tradingLock` (`localStorage`, validade de 15 s) só informa quem está operando e trava o botão do clássico. Sem Web Locks (página fora de HTTPS ou `localhost`) o REAL do laboratório não liga e o clássico segue só com o `tradingLock`.
- **Conta da ordem REAL do laboratório**: `DerivService.getTradingAccountId()` diz a conta do socket de trading aberto. A ordem só sai se ela for a conta da tela e a confirmada no REAL; trocar de conta desliga o REAL, e canal fora do ar só segura as ordens.
- **REAL do Laboratório W/L na página própria** (`patternLab/realExecutor.ts`): uma ordem por vez, casamento pelo `contract_id`, timeout de 30 s com espera do resultado tardio por até 10 min (sem nova ordem nesse meio-tempo) e gravação com a conta da compra. A ordem entra num diário (`patternLab/realJournal.ts`, banco IndexedDB `bb2_lab_real`) antes da compra e só sai liquidada ou desmentida pela Deriv; sem esse banco não há compra. Ao abrir a página, assumir a posse do REAL, trocar de conta, reconectar ou esgotar o prazo tardio, as ordens em aberto são conferidas por `proposal_open_contract` e `profit_table` (10 s por consulta, nova tentativa a cada 15 s) e a porta do REAL espera. Compra sem rastro na Deriv é descartada depois de 2 min; ordem que a Deriv responde sem esclarecer, depois de 24 h; falta de resposta e contrato confirmado aberto nunca descartam. Compra sem id só é procurada no extrato depois de 30 s. Há uma linha por conta × contrato, gravada uma vez só, mesmo com duas abas (`BroadcastChannel` avisa as outras).

## BotTrader (servidor)

- `CopyTradingManager` (singleton) → `CopyTradingService` por usuário → `WsListener` (demo) + `TradeExecutor` (real).
- Guard `onTrade` impede dois trades reais simultâneos.
- `quantityLoss=N`: espera N losses consecutivos na demo; entra na real e só volta à demo após um win.
- Martingale: `stake(level) = initialValue × (1 + stakeMultiple)^level`; `maxMartingale` com `reset` ou `stop`.
- Estado em memória do processo: reinício do servidor encerra os bots (ver dívida técnica).

## Lacunas conhecidas

Rate limiter em memória (instância única) e estado do BotTrader em memória: não escalam horizontalmente.

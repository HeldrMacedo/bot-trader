# Confiabilidade

## WebSocket Deriv

- Canal público (ticks) e canal de trading (OTP) são independentes; queda de um não deve derrubar o outro. Ver [DERIV_OAUTH_MIGRATION.md](DERIV_OAUTH_MIGRATION.md).
- OTP expira: reconexão do canal de trading exige novo OTP (testes em `derivServiceOtpAuth.test.ts`, diagnóstico em `derivTokenDiagnostics.ts`).
- Troca de conta (`switchAccount`) em tempo real sem recarregar a página (Differ/Ultra 2).

## Bots no browser

- **Safety timeout de 30s** destrava o engine quando a resposta do contrato se perde (Ultra 2).
- **Trava de trade único**: evita compras concorrentes antes da liquidação.
- **Persistência tolerante a falha**: `persistBotOperation` nunca lança; falha de DB só gera log.
- **Combo (Over+Under)**: falha de uma perna degrada para perna única (*demotion*) com PnL unificado.
- Estado de config em `localStorage`; o que não existir ou for inválido cai em default.
- **Trava de REAL entre módulos** (`services/tradingLock.ts`): clássico (Ultra 2) e Laboratório W/L (`/laboratorio-wl`) não operam real ao mesmo tempo. Vive no `localStorage` com validade de 15 s renovada a cada 5 s, então vale entre abas e solta sozinha se a aba fechar. Storage negado conta como livre.
- **REAL do Laboratório W/L na página própria** (`patternLab/realExecutor.ts`): uma ordem por vez, casamento pelo `contract_id`, timeout de 30 s com espera do resultado tardio por até 10 min (sem nova ordem nesse meio-tempo) e gravação com a conta da compra.

## BotTrader (servidor)

- `CopyTradingManager` (singleton) → `CopyTradingService` por usuário → `WsListener` (demo) + `TradeExecutor` (real).
- Guard `onTrade` impede dois trades reais simultâneos.
- `quantityLoss=N`: espera N losses consecutivos na demo; entra na real e só volta à demo após um win.
- Martingale: `stake(level) = initialValue × (1 + stakeMultiple)^level`; `maxMartingale` com `reset` ou `stop`.
- Estado em memória do processo: reinício do servidor encerra os bots (ver dívida técnica).

## Lacunas conhecidas

Rate limiter em memória (instância única) e estado do BotTrader em memória: não escalam horizontalmente.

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

## BotTrader (servidor)

- `CopyTradingManager` (singleton) → `CopyTradingService` por usuário → `WsListener` (demo) + `TradeExecutor` (real).
- Guard `onTrade` impede dois trades reais simultâneos.
- `quantityLoss=N`: espera N losses consecutivos na demo; entra na real e só volta à demo após um win.
- Martingale: `stake(level) = initialValue × (1 + stakeMultiple)^level`; `maxMartingale` com `reset` ou `stop`.
- Estado em memória do processo: reinício do servidor encerra os bots (ver dívida técnica).

## IA híbrida (servidor, `src/server/ai/`)

- **Timeout do Jev no pre-trade:** `jevTimeoutMs` do usuário (200–1000 ms, padrão 400), sem retry. O cliente aborta em `jevTimeoutMs + 300 ms` e usa o fallback local.
- **Sempre 200:** `POST /api/ai/jev/pre-trade` devolve decisão ou fallback tipado; 4xx só para corpo inválido ou sessão inexistente. A IA nunca trava a compra.
- **Fallback:** `fallbackPolicy` (`fallback_local` aprova, `skip_entry` veta) com `reason`: `circuit_open`, `session_cap`, `rate_limited`, `timeout`, `upstream`, `bad_request`, `no_credits`, `invalid_key`, `byok_unavailable`, `system_key_missing`, `internal_error`. `disabled` (Jev/gate desligados) sempre aprova.
- **Circuit breaker por sessão:** `maxConsecutiveApiErrors` falhas seguidas abrem o breaker; resposta traz `circuitOpen` e o cliente encerra com `reason: 'circuit'`. Sucesso zera.
- **Rate limit:** usuário 3 req/s com rajada 5; bucket global `JEV_GLOBAL_RPS` só para créditos do sistema (BYOK não consome). Tetos por sessão: `maxJevCallsPerSession`/`maxLlmCallsPerSession` (a reserva conta mesmo se a chamada falhar).
- **Cobrança:** débito só após sucesso do Jev; débito falho (`no_credits` ou exceção) **descarta** a inferência e responde fallback.
- **Sessão:** sem heartbeat por 10 min encerra com `timeout`; `AiDecisionLog` só em conta real.
- **Estado em memória do processo** (sessões, breaker, rate limit, decisões pendentes com TTL 10 min): hipótese de processo único; reinício perde breaker e pendentes (ver dívida #8 e #16).

## Lacunas conhecidas

Rate limiter em memória (instância única) e estado do BotTrader em memória: não escalam horizontalmente.

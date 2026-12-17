# Arquitetura

Next.js 16 (App Router, webpack) + React 19 + TypeScript. Backend = API Routes do Next + Prisma/MySQL. Corretora = Deriv via WebSocket.

## Mapa de domínios

| Domínio | Onde | Papel |
|---------|------|-------|
| Bear Bot Ultra 2 | `(withSidebar)/bear-bot-ultra-2/`, `services/BearBot2Engine.ts`, `bearbot2.score.ts`, `bearbot2.types.ts`, `hooks/useBearBot2.ts` | Bot multi-mercado (Over/Under/Differ/Combo, Loss Virtual, score cross-market) |
| Laboratório de Padrões W/L (módulo próprio) | `services/patternLab/*`, `hooks/useBearPatternLab.ts`, `laboratorio-wl/` (rota própria `/laboratorio-wl` com `hooks/useLabMarketFeed.ts` e REAL próprio em `hooks/useLabRealExecution.ts` + `patternLab/realExecutor.ts`, trava entre módulos em `services/realLease.ts` (Web Locks, via `hooks/realLeases.ts`) com o aviso de quem opera em `services/tradingLock.ts`, seguradas no Ultra 2 por `hooks/useClassicTradingLock.ts`; ver [plano do módulo próprio](exec-plans/active/2026-12-10-modulo-proprio-laboratorio.md)) | Módulo isolado atrás de `labOn` (desligado = não faz nada): fitas W/L, métricas, saúde do RNG, papel com saldo próprio, controle, menor custo, descoberta (Benjamini-Hochberg, Worker) validação fora da amostra (SPRT), automático e execução real própria (stake, gale e stops do laboratório). Não importa nada do bot clássico (guarda em `architectureGuard.test.ts`). Doc: [doc_laboratorio_wl/README.md](doc_laboratorio_wl/README.md). Plano: [exec-plans/active](exec-plans/active/2026-11-28-laboratorio-padroes-wl.md) |
| Modo de análise por dígitos (dentro do laboratório) | `services/digitLab/*`, `laboratorio-wl/components/digits/` | Camada pura: varre sequências de 3 dígitos × contratos no histórico do laboratório, com o gale do laboratório e três períodos (Descoberta, Seleção, Validação). Lê o engine só por injeção (`getDigits`, `getTickSeq`, `getHistorySize`, `getPayout`); na página roda num Web Worker. O `PatternLabEngine` indica as sequências consistentes ao livro e expõe `LabView.digits`. Plano: [dígitos com entradas](exec-plans/active/2026-12-11-digitos-com-entradas.md) |
| Bear Bot Differ | `(withSidebar)/bear-bot-differ/`, `services/BearDifferEngine.ts`, `BearDifferMath.ts`, `beardiffer.types.ts`, `hooks/useBearDiffer.ts` | Bot Differ com ranking de lógicas, pre-trade gate, 8 abas analíticas |
| Bear Bot Ultra v1 | `(withSidebar)/bear-bot-ultra/` | Versão 1 (componente único) |
| BotTrader | `(withSidebar)/bottrader/`, `services/copyTrading*.ts`, `wsListener.ts`, `tradeExecutor.ts`, `signalProcessor.ts`, `models/BotConfig.ts`, API `start`/`stop`/`status` | Copy Trader demo→real, roda no servidor |
| Operações | `(withSidebar)/operations,history,reports`, `services/operation*.{ts,js}`, `botOperationPersistence.ts`, API `operation`, `markup-statistics` | Persistência e relatórios de operações reais |
| Conta/Acesso | `login/`, `register`, `profile/`, `users/`, `lib/auth.js`, `lib/rateLimiter.js`, `middleware.ts`, API `login`, `logout`, `register`, `check-token`, `forgot-password`, `reset-password`, `profile`, `modules`, `user-modules` | Autenticação JWT, módulos por usuário |
| Deriv | `services/DerivService.tsx`, `derivConfig.ts`, `derivTokenDiagnostics.ts`, API `deriv-auth`, `deriv-otp` | OAuth PKCE, OTP, canais WebSocket |

## Camadas (dentro de cada bot)

```
types  →  math/score (puro)  →  Engine (puro, sem React/window)  →  hook (ponte Deriv + estado React)  →  UI (componentes/abas)
```

Dependências permitidas apontam **para a esquerda**:

- `types`/`math`/`score`: não importam nada de React, Deriv ou Next.
- `Engine`: importa só `types`, `math`, `score`; recebe I/O por injeção (callbacks). `BearDifferEngine`, `BearBot2Engine` e `PatternLabEngine` cumprem isso. No laboratório, só `persistence.ts` e `tickStore.ts` falam com armazenamento do navegador (adaptadores).
- `hook`: ponto que fala com `DerivService.getInstance()`, `localStorage` de conta e `persistBotOperation` (`useBearBot2`, `useBearDiffer`; no Ultra v1 o próprio componente).
- `UI`: consome só o hook e tipos. Não importa Engine para executar lógica (testes de UI podem importar para tipagem).
- Engines de um bot não importam engines de outro. Código comum sobe para `services/` com nome neutro.

`src/__tests__/architectureGuard.test.ts` verifica as regras da camada pura (engines, `*Math`, `*.score`, `*.types`, `patternLab/`, `digitLab/`) e o isolamento entre engines; a regra da UI segue convenção.

## Deriv (resumo)

`DerivService` é singleton com dois canais:

1. **Público** `wss://api.derivws.com/trading/v1/options/ws/public` — `ticks`, `ticks_history`, sem auth.
2. **Trading** `.../ws/demo|real?otp=...` — `buy`, `proposal`, `balance`; OTP obtido via REST (`/api/deriv-otp`).

Detalhes em [DERIV_OAUTH_MIGRATION.md](DERIV_OAUTH_MIGRATION.md). Não usar `ws.derivws.com/websockets/v3` (retorna `InvalidSymbol` em sintéticos).

## Precisão de dígitos por símbolo

`R_100`: 2 · `R_25`, `R_10`: 3 · `RDBEAR`, `RDBULL`: 4 · `JD*`, `1HZ*`: 2 · padrão: 4.

## Autenticação

Dupla camada: `src/middleware.ts` (Edge, `jose`, cookie HttpOnly `auth_token`) e `(withSidebar)/layout.js` (cliente, `getUser()`). Rotas API usam `jsonwebtoken` (Node). Ver [AUTH_ROUTES.md](AUTH_ROUTES.md).

## Persistência

Prisma: `User`, `SharedRule` (sem uso no código, ver dívida), `Operation`, `Module`, `UserModule`. Hooks dos bots gravam operação **real** liquidada via `persistBotOperation` (fire-and-forget, nunca lança). Estado de config/UI dos bots vive em `localStorage` (cliente).

## Testes

`src/__tests__/` (vitest, env `node` por padrão; UI com `// @vitest-environment jsdom`). Testes de serviço em `src/app/services/__tests__/`. Detalhes em [QUALITY_SCORE.md](QUALITY_SCORE.md).

## Removido (não existe mais no código)

`bot-strategy`, `trade-mind-pro` (modo avançado, `AdvancedRulesEngine`, integração Gemini), `bot-analitico`, `advanced-bot`, `LegacyBridge` e `public/legacy/` (scripts JS legados), `Monitoring.ts` (probabilidade de 5 períodos), documento de regras da comunidade. `src/__tests__/architectureGuard.test.ts` falha se algum arquivo de `src/` voltar a citar a rota de um deles, mesmo em comentário.

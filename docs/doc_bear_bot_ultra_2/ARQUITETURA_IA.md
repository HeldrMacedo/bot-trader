# Arquitetura — IA Híbrida (Jev + LLM) no Bear Bot Ultra 2

Documento de arquitetura da funcionalidade descrita em [ESPECIFICACAO_IA.md](ESPECIFICACAO_IA.md).
Plano de execução (fases e tarefas TDD): [../exec-plans/active/2026-11-22-bear-bot-ia-hibrida.md](../exec-plans/active/2026-11-22-bear-bot-ia-hibrida.md).

Estado: **Fase 1 (Shadow) implementada**; Fases 2–4 planejadas. Contratos das rotas entregues em §7.6. Decisões tomadas em sessão de grilling em 2026-11-22 (registradas no log de decisões do plano).

Onde este documento diverge da especificação, **este documento prevalece** — as divergências estão listadas na seção 13.

---

## 1. Objetivo e invariantes

Adicionar uma camada de IA opcional ao `bear-bot-ultra-2` sem degradar a velocidade nem a segurança do motor determinístico.

Invariantes (não negociáveis, cobertos por teste):

1. **O motor é a autoridade final.** `BearBot2Engine` continua síncrono e puro: não faz `await`, não chama rede, não importa React. Stop Win/Stop Loss, stake, martingale e travas de risco nunca são decididos pela IA.
2. **Modo Normal é idêntico ao atual.** Com `mode = 'normal'`, nenhuma chamada externa acontece e o comportamento do motor é bit a bit o mesmo (teste de regressão compara trades com e sem o módulo de IA carregado).
3. **Falha da IA nunca trava o bot.** Timeout, erro HTTP, falta de crédito, rate limit ou circuit breaker resultam em fallback determinístico configurado pelo usuário.
4. **Segredos nunca chegam ao cliente.** Chaves do sistema e chaves BYOK ficam só no servidor; o cliente vê apenas `last4`.
5. **O servidor é a autoridade de cobrança e limites.** Saldo, tetos por sessão, rate limit e circuit breaker são aplicados no proxy; o estado do cliente é só cache de exibição.
6. **Modo Ativo é conquistado, não presumido.** Só é liberado por usuário quando a Shadow demonstra valor estatístico (seção 9).

---

## 2. Visão em camadas

```
 Navegador (React)                                   Servidor Next.js (VPS, processo único)              Externo
 ┌──────────────────────────────────────────┐       ┌───────────────────────────────────────────┐
 │ bearBotUltra2.tsx                        │       │ /api/ai/*  (route handlers)               │
 │  └─ AiConfigTab (aba nova)               │       │   ├─ requireAiUser (JWT + Module)         │
 │ useBearBot2 ── ponte ──┐                 │       │   ├─ AiSessionRegistry (memória + DB)     │
 │ useBearBotAi (novo) ───┼── fetch ────────┼──────▶│   ├─ RateLimiter (usuário + global)       │       ┌────────────────────┐
 │   aiClient.ts          │                 │       │   ├─ CircuitBreaker (por sessão)          │──────▶│ TypeSafe Jev       │
 │                        ▼                 │       │   ├─ resolveAiCredentials (BYOK/créditos) │       │ /v1/systemone      │
 │ BearBot2Engine (Camada 0, síncrono)      │       │   ├─ CreditService (ledger atômico)       │       └────────────────────┘
 │   onAutoTrade → [gate] → executeTrade    │       │   ├─ JevClient ◀─ TypeSafeJevClient       │       ┌────────────────────┐
 │   beginAiGate / resolveAiGate (Fase 2)   │       │   └─ LlmProvider ◀─ GeminiLlmProvider     │──────▶│ Gemini REST        │
 └──────────────────────────────────────────┘       │ Prisma/MySQL                              │       │ generateContent    │
                                                    └───────────────────────────────────────────┘       └────────────────────┘
```

- **Camada 0 — `BearBot2Engine`**: inalterada em responsabilidade. Ganha apenas pontos de extensão síncronos (seção 5).
- **Camada 1 — Jev (System One)**: decisões tipadas de baixa latência. Sempre via proxy do servidor.
- **Camada 2 — LLM (Gemini)**: relatórios, explicação, calibração e text-to-config. Assíncrona, fora do caminho de compra.

Regras de dependência (complementam [../ARCHITECTURE.md](../ARCHITECTURE.md)):

| Camada | Pode importar | Não pode importar |
|--------|---------------|-------------------|
| `services/ai/shared/*` (tipos, zod, `buildJevState`, avaliadores puros) | nada de runtime além de `zod` | React, `window`, Prisma, `fetch` |
| `BearBot2Engine` | `services/ai/shared/*` (tipos) | `aiClient`, rede, React |
| `hooks/useBearBotAi.ts` | `aiClient`, engine, shared | Prisma, chaves |
| `app/api/ai/**` e `server/ai/**` | Prisma, adapters, shared | React, código de cliente |

---

## 3. Conhecimento sobre o Jev que molda o desenho

Fonte: documentação oficial em `https://docs.typesafe.ai` (lida em 2026-11-22).

- Endpoint único `POST https://api.typesafe.ai/v1/systemone`, auth `Authorization: Bearer <chave>`.
- Requisição: `{ model, state, questions }`. `state` é string, objeto ou array. `questions` é um mapa nome → pergunta; todas são avaliadas **em paralelo e isoladas** contra o mesmo `state` (fan-out quase sem custo de latência).
- Tipos usados aqui:
  - `noul` → `{ noul: 0..1 }` (probabilidade de "sim"; **sem** `confidence`). Limiares iniciais recomendados pela doc: `> 0.7` sim, `< 0.3` não, faixa do meio tratada como "incerto".
  - `choice` → `{ choice, probabilities, confidence }`; `criteria` é mapa opção → descrição (até 255).
  - `score` → `{ score, probabilities, legend, confidence }`; `criteria` é lista ordenada de níveis (até 10), nível 0 primeiro.
- Modelos: `jev-1.14.0` (atual) e `jev-1.13.0`. Aliases `jev-latest`/`jev-preview` **mudam sem aviso** — proibidos aqui.
- Preço: US$ 0,042 por milhão de tokens de entrada; saída gratuita. Uma chamada de ~350 tokens custa ~US$ 0,000015.
- Rate limit **por organização** (tokens/s e req/s). Erros: `400`/`422` (pedido inválido), `429` e `529` (retry com backoff).
- Limitações documentadas ("model jaggedness") que viram regras de projeto:
  1. **Não confiar em números/contagem** → todo número vira rótulo semântico em código (`buildJevState`).
  2. **Leitura literal** → instruções e critérios explícitos, com casos de fronteira.
  3. **State com ruído derruba acurácia** → enviar só os campos que cada pergunta usa.
  4. **Ordem das opções em `choice` enviesa** → testes de consistência com ordem permutada na Shadow.
  5. **Não gera texto** → explicações ficam com a LLM.
- Padrões adotados: *speculative fan-out*, *routing by probability* (limiar por ação), *companion noul* (pergunta "alguma opção se aplica?" ao lado de `choice`), *composite scoring* (combinação em código).

O SDK JS oficial (`@typesafe-ai/sdk`) **não** é usado: ele faz retry automático, o que estoura o orçamento de 400 ms do gate. Usamos `fetch` + `AbortController` num adapter próprio.

---

## 4. Modos de operação

| `mode` | Chamadas | Efeito no motor |
|--------|----------|-----------------|
| `normal` | nenhuma | nenhum |
| `shadow` | Jev e/ou LLM | nenhum; decisões registradas e exibidas como sugestão |
| `active` | Jev e/ou LLM | gate/radar/pós-loss podem vetar, pausar ou trocar ativo, dentro dos limites |

`active` só é selecionável quando `aiEligibility.activeUnlocked === true` (seção 9). Paper trading aceita os três modos e consome créditos igual; ver seção 8.4.

---

## 5. Integração com o motor (Camada 0)

O fluxo atual de entrada automática:

```
processTick → (sinal válido) → onAutoTrade(kind) → hook.executeTrade(kind) → engine.prepareTrade(kind, proposals) → buy | simulateTrade
```

### 5.1 Fase 1 — Shadow (não bloqueante)

O hook `useBearBotAi` assina `onAutoTrade` **em paralelo** ao fluxo existente. Ao receber `kind`:

1. Captura um snapshot síncrono via `engine.getAiSnapshot(kind)` (método novo, puro, só leitura).
2. Dispara `aiClient.preTrade(snapshot)` sem `await` no caminho da compra.
3. A compra segue exatamente como hoje.
4. Quando a resposta chega, grava a decisão (`AiDecisionLog` ou log local) junto com o `contractId` resultante, para cruzar depois com o resultado real.

O motor não muda de comportamento. O único código novo no motor é `getAiSnapshot` (sem efeitos colaterais, testado por igualdade de estado antes/depois).

### 5.2 Fase 2 — Ativo (gate bloqueante, motor continua síncrono)

Dois métodos síncronos novos no motor:

- `beginAiGate(kind): AiGateTicket | null` — chamado pelo hook em vez de `executeTrade` direto quando `mode === 'active'` e o gate está ligado. Liga `tradeLock` (impede disparo duplo), guarda `{ kind, sym, digit, tickIndex, entryScore }` e devolve o ticket.
- `resolveAiGate(ticket, decision): 'execute' | 'veto' | 'stale'` — chamado quando a resposta (ou o fallback) chega. **Revalida no tick atual**:
  - mesmo ativo em foco e mesmo dígito/barreira alvo;
  - no máximo **1 tick** decorrido desde `beginAiGate`;
  - sinal ainda válido (score ≥ `aiMinScore`, VL e sincronia como no disparo original);
  - stops ainda não atingidos.
  Se `execute`, o hook chama `executeTrade(kind)` normalmente (o `tradeLock` do gate é transferido para o `prepareTrade`). Se `veto` ou `stale`, libera o lock sem contar PnL, gale ou recuperação (mesma semântica de `abortPendingTrade`) e registra o motivo.

Um timer de segurança no hook (orçamento `jevTimeoutMs` + 100 ms) chama `resolveAiGate` com a decisão de fallback se a resposta não chegar. O safety timeout de 30 s existente continua valendo como última barreira.

Otimização condicionada a dados (só se a Shadow mostrar muitos `stale`): **pré-aquecimento** — chamar o Jev quando o score se aproxima de `aiMinScore` e manter a decisão em cache por 1–2 ticks.

### 5.3 Outros pontos de extensão síncronos

| Método novo | Uso | Fase |
|-------------|-----|------|
| `getAiSnapshot(kind)` | snapshot para gate | 1 |
| `getAiMarketSummaries()` | resumo por ativo para o radar | 2 |
| `applyAiMarketStatus(map)` | badges e (se autorizado) elegibilidade/líder | 2 |
| `applyAiPostLoss(verdict)` | cooldown, elevar VL, trocar ativo ou pausar | 2 |
| `getDigitCandidates()` / `applyAiDigitChoice(d \| 'hold')` | assistente de dígito | 2 |
| `applyCalibration(patch, bounds)` | pesos/`aiMinScore` com trava | 4 |

Todos recebem dados prontos e retornam de forma síncrona. Testes do motor não precisam de rede.

---

## 6. Construção do `state` do Jev

Função pura `buildJevState(snapshot, buckets)` em `services/ai/shared/jevState.ts`.

- Entrada: snapshot numérico do motor.
- Saída: objeto JSON só com **rótulos semânticos**, ex.:

```json
{
  "market": "Volatility 100 (1s)",
  "contract": "DIFFER contra o dígito 7",
  "opportunity": "alta",
  "virtual_loss": "gatilho atingido agora, 3 de 3 perdas virtuais",
  "recent_digits_pattern": "dígito 7 apareceu acima do esperado nos últimos 20 ticks",
  "cross_market_sync": "fraca",
  "recent_virtual_accuracy": "abaixo da média da sessão",
  "session_drawdown": "moderado",
  "consecutive_losses": "nenhuma",
  "candidate_entry": "simples"
}
```

- Faixas definidas em constantes (`JEV_BUCKETS`) com testes de fronteira.
- Orçamento: **≤ 350 tokens** de `state` + perguntas (teste com estimador simples de tokens).
- Perguntas são constantes versionadas (`JEV_QUESTIONS_V1`) — mudança de texto = nova versão registrada no log, porque altera a calibração.

Perguntas da Fase 1 (gate):

| Nome | Tipo | Uso no código |
|------|------|---------------|
| `approve_entry` | `noul` | `approve_entry >= minApprovalProbability` |
| `market_risk` | `score` (5 níveis) | soma das probabilidades dos níveis acima de `maxRiskScore` < 0.5 (não usar só o `score` médio — ver doc "routing by confidence") |
| `recommended_mode` | `choice` (`single`, `combo`, `skip`) | só lido se `allowComboRouting` |
| `any_mode_fits` | `noul` (companion) | se `< 0.3`, ignora `recommended_mode` |

---

## 7. Servidor: rotas e serviços

### 7.1 Estrutura de pastas

```
src/app/api/ai/
  session/start/route.ts        POST  cria AiSession, devolve sessionId + config efetiva
  session/heartbeat/route.ts    POST  mantém viva (encerra após 10 min sem heartbeat)
  session/end/route.ts          POST  encerra (motivo: stop_win | stop_loss | manual | timeout | circuit)
  settings/route.ts             GET/PUT  UserAiSettings (zod)
  eligibility/route.ts          GET   métricas da Shadow e veredito do modo Ativo
  jev/pre-trade/route.ts        POST  (Fase 1)
  jev/market-scan/route.ts      POST  (Fase 2)
  jev/post-loss/route.ts        POST  (Fase 2)
  jev/digit-assist/route.ts     POST  (Fase 2)
  decisions/route.ts            POST  grava resultado real/hipotético de uma decisão
  llm/session-report/route.ts   POST  (Fase 3)
  llm/explain/route.ts          POST  (Fase 3)
  llm/calibrate/route.ts        POST  (Fase 4)
  llm/text-to-config/route.ts   POST  (Fase 4)
  credentials/route.ts          GET/POST/DELETE  BYOK
  credentials/test/route.ts     POST
  credits/balance/route.ts      GET
  credits/checkout/route.ts     POST  (Fase 4)
  credits/webhook/route.ts      POST  (Fase 4, público, sem JWT)
  credits/payment-check/route.ts POST (Fase 4)
src/app/api/admin/ai/
  credits/grant/route.ts        POST  crédito manual (verifyAdminToken)
  eligibility/override/route.ts POST  forçar liberação do modo Ativo
  pricing/route.ts              GET/PUT  AiPricing
src/server/ai/
  requireAiUser.ts              JWT + Module 'bear-bot-ai'
  sessionRegistry.ts            estado quente por sessão (memória) + persistência
  rateLimiter.ts                token bucket por usuário e global
  circuitBreaker.ts
  resolveAiCredentials.ts
  creditService.ts              débito/crédito atômico em milicréditos
  crypto.ts                     AES-256-GCM
  jev/JevClient.ts              interface
  jev/TypeSafeJevClient.ts      fetch + AbortController
  jev/FakeJevClient.ts          determinístico, para testes e dev
  llm/LlmProvider.ts            interface
  llm/GeminiLlmProvider.ts      fetch REST
  llm/FakeLlmProvider.ts
src/app/services/ai/shared/
  aiConfig.schema.ts            zod de BearBot2AiConfig (+ tipos via z.infer)
  jevState.ts                   buildJevState, JEV_BUCKETS
  jevQuestions.ts               JEV_QUESTIONS_V1
  decisionRules.ts              regras puras: aprovar/vetar, risco, fallback
  eligibility.ts                teste binomial e saldo líquido (puro)
  calibrationBounds.ts          trava ±15%/ciclo e ±30% acumulado (puro)
src/app/services/aiClient.ts    cliente HTTP do navegador para /api/ai/*
src/app/hooks/useBearBotAi.ts   ponte motor ↔ aiClient
```

Novas rotas usam o singleton `src/lib/prisma.ts` (não `new PrismaClient()`) e leem o JWT do cookie/header como as rotas protegidas atuais ([../AUTH_ROUTES.md](../AUTH_ROUTES.md)). A rota de webhook é a única pública e deve ser adicionada à lista de exceções do `middleware.ts`.

### 7.2 Pipeline de uma chamada de inferência

```
requireAiUser → validar body (zod) → sessionRegistry.get(sessionId) (pertence ao usuário? ativa?)
  → circuitBreaker.isOpen? → fallback
  → limites da sessão (maxJevCalls / maxLlmCalls) → fallback
  → rateLimiter.userAllow + globalAllow → fallback ("rate_limited")
  → resolveAiCredentials → { apiKey, source } | erro ("no_credits" | "invalid_key")
  → [créditos] reserva: verifica saldo ≥ preço
  → chamada externa com AbortController(timeout da rota)
  → sucesso: débito atômico (só créditos) + contadores + log
  → falha: circuitBreaker.recordFailure, sem débito
  → resposta { decision, source, latencyMs, model, fallbackApplied?, reason? }
```

A resposta **sempre** é 200 com um corpo tipado contendo a decisão ou o fallback aplicado — o cliente nunca precisa interpretar erro HTTP para decidir comprar. Erros 4xx ficam para body inválido/sessão inexistente/não autorizado.

### 7.3 Timeouts

| Rota | Timeout externo | Retry |
|------|-----------------|-------|
| `jev/pre-trade` | `jevTimeoutMs` do usuário (200–1000, padrão 400) | nenhum |
| `jev/post-loss` | 500 ms | nenhum |
| `jev/digit-assist` | 400 ms | nenhum |
| `jev/market-scan` | 800 ms | 1, com backoff de 200 ms, só em 429/529/rede |
| `llm/explain` | 8 s | nenhum |
| `llm/calibrate`, `llm/text-to-config` | 10 s | nenhum |
| `llm/session-report` | 15 s | 1 |

### 7.4 Rate limit e circuit breaker (memória, processo único)

- **Por usuário:** token bucket de 3 req/s com rajada 5, somado aos tetos por sessão.
- **Global (só chave do sistema):** token bucket abaixo do limite da organização TypeSafe (valor em `JEV_GLOBAL_RPS`, configurado conforme o console; padrão conservador 20 req/s). BYOK não consome o bucket global.
- Estouro: pre-trade aplica `fallbackPolicy`; radar pula o ciclo; LLM devolve "tente mais tarde".
- **Circuit breaker por sessão:** `maxConsecutiveApiErrors` falhas seguidas (timeout, 5xx, 529) → sessão volta a `normal`, evento enviado ao cliente, registrado em `AiSession.endReason`/log. Sucesso zera o contador.
- Hipótese de processo único documentada; se houver mais de uma instância, migrar para Redis (dívida técnica já registrada para o rate limiter atual).

### 7.5 `resolveAiCredentials`

- `own_api_key`: busca `UserAiCredential` do provedor, descriptografa; sem chave → `invalid_key`. Sem débito.
- `system_credits`: usa `TYPESAFE_API_KEY` / `GEMINI_API_KEY`; exige `UserCreditBalance.balanceMilli ≥ preço` e conta não bloqueada.
- `AI_CREDENTIALS_KEY` ausente → BYOK desabilitado (fail closed): GET de credenciais retorna `byokAvailable: false`, POST retorna 503.

### 7.6 Contratos das rotas da Fase 1

Auth em todas: `requireAiUser` (JWT + Module `bear-bot-ai`; 401/403 próprios), exceto o grant admin. Erros de corpo comuns: 400 `invalid_json` | `invalid_body {issues}`.

| Método e caminho | Corpo | Resposta 200 | Erros |
|------------------|-------|--------------|-------|
| `GET /api/ai/settings` | — | `{ config, activeUnlocked }` | — |
| `PUT /api/ai/settings` | `BearBot2AiConfig` | `{ config, activeUnlocked }` | 400 `secrets_not_allowed` (chave em qualquer profundidade), 400 `invalid_config {issues}`, 403 `active_not_unlocked` |
| `GET /api/ai/credentials` | — | `{ byokAvailable, credentials: [{provider, hasKey, last4}] }` | — |
| `POST /api/ai/credentials` | `{ provider, apiKey }` | `{ provider, hasKey: true, last4 }` | 400, 503 `byok_unavailable` |
| `DELETE /api/ai/credentials?provider=` | — | `{ provider, hasKey: false, last4: null }` | 400 `invalid_provider` |
| `POST /api/ai/credentials/test` | `{ provider }` | typesafe: `{ ok: true, latencyMs }` ou `{ ok: false, error: invalid_key\|rate_limited\|timeout\|upstream }` | 404 `no_key`, 503 `byok_unavailable`, 501 gemini |
| `GET /api/ai/credits/balance[?sessionId=]` | — | `{ credits, balanceMilli (string), blocked, session?: {jevCalls, llmCalls, spentMilli} }` | — |
| `POST /api/admin/ai/credits/grant` | `{ userId, credits }` (1..1.000.000) | `{ userId, balanceMilli, credits }` | 401/403 (admin), 400 `invalid_amount`, 404 `user_not_found` |
| `POST /api/ai/session/start` | `{ mode: shadow\|active, isPaper }` | `{ sessionId, config }` | 403 `active_not_unlocked`, 503 `db_unavailable` |
| `POST /api/ai/session/heartbeat` | `{ sessionId }` | `{ ok: true }` (≥ 1 a cada 10 min) | 404 `session_not_found` |
| `POST /api/ai/session/end` | `{ sessionId, reason: stop_win\|stop_loss\|manual\|timeout\|circuit }` | `{ ok: true }` | 404 `session_not_found` |
| `POST /api/ai/jev/pre-trade` | `{ sessionId, snapshot: AiSnapshot }` (o cliente nunca envia `state`) | **sempre 200**: `{ decisionId, decision, source, latencyMs, model, fallbackApplied, reason?, circuitOpen? }` | 400, 404 `session_not_found` |
| `POST /api/ai/decisions` | `{ decisionId, contractId?, realOutcome?, hypotheticalOutcome?, stake?, payout? }` | `{ stored: boolean }` (`false` em paper) | 404 `decision_not_found` (desconhecida, expirada em 10 min, de outro usuário ou já gravada), 503 `db_unavailable` |

Notas do pre-trade:

- `reason` (só em fallback): `circuit_open`, `session_cap`, `rate_limited`, `timeout`, `upstream`, `bad_request`, `no_credits`, `invalid_key`, `byok_unavailable`, `system_key_missing`, `disabled`, `internal_error`. Veto por regra após chamada bem-sucedida não tem `reason` de topo (`decision.reason` = `low_approval` / `high_risk`).
- `disabled` (Jev ou gate desligados) sempre aprova, qualquer que seja `fallbackPolicy`.
- `circuitOpen: true`: o cliente encerra a sessão com `reason: 'circuit'` e volta a `normal`.
- Débito só após sucesso do Jev; se o débito falha (`no_credits` ou exceção), a inferência é **descartada** e a resposta é fallback (`no_credits` / `internal_error`).
- `decisionId` fica em memória (TTL 10 min, teto de 200 pendentes por usuário, 50.000 global); `/decisions` consome o registro uma vez. Em paper, `{ stored: false }` e nada é gravado.
- Modelo do Jev: `resolveJevModel()` aceita `JEV_MODEL` só se casar `jev-\d+.\d+.\d+`; senão `jev-1.14.0`. `AI_FAKE_JEV=1` (FakeJevClient) é ignorado quando `NODE_ENV=production`.
- `maxRiskScore` é 1..5; `riskAboveMax` = soma das probabilidades dos níveis `i >= maxRiskScore` (a API do Jev é indexada em 0).

---

## 8. Dados (Prisma)

### 8.1 Modelos novos

```prisma
model UserAiSettings {
  id        Int      @id @default(autoincrement())
  userId    Int      @unique
  config    Json     // BearBot2AiConfig validado por zod (sem segredos)
  version   Int      @default(1) // versão do schema do config
  activeUnlockedAt DateTime?     // liberação do modo Ativo
  activeUnlockedBy String?       // 'auto' | 'admin:<id>'
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  user      User     @relation(fields: [userId], references: [id])
}

model UserAiCredential {
  id         Int      @id @default(autoincrement())
  userId     Int
  provider   String   @db.VarChar(20) // 'typesafe' | 'gemini' | ...
  ciphertext String   @db.Text        // base64
  iv         String   @db.VarChar(32)
  authTag    String   @db.VarChar(32)
  keyVersion Int      @default(1)
  last4      String   @db.VarChar(4)
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt
  user       User     @relation(fields: [userId], references: [id])
  @@unique([userId, provider])
}

model UserCreditBalance {
  userId      Int      @id
  balanceMilli BigInt  @default(0)   // milicréditos; pode ficar negativo após estorno
  blocked     Boolean  @default(false)
  auditFlag   Boolean  @default(false)
  updatedAt   DateTime @updatedAt
  user        User     @relation(fields: [userId], references: [id])
}

model CreditLedger {
  id          Int      @id @default(autoincrement())
  userId      Int
  deltaMilli  BigInt              // + recarga/crédito manual, - consumo/estorno
  kind        String   @db.VarChar(20) // 'grant' | 'purchase' | 'usage' | 'refund' | 'adjust'
  reference   String?  @db.VarChar(64) // sessionId, orderNsu, adminId
  feature     String?  @db.VarChar(32) // 'jev_pre_trade', 'llm_report', ...
  balanceAfterMilli BigInt
  createdAt   DateTime @default(now())
  user        User     @relation(fields: [userId], references: [id])
  @@index([userId, createdAt])
}

model AiPricing {
  feature    String   @id @db.VarChar(32)
  priceMilli Int      // custo por chamada em milicréditos
  updatedAt  DateTime @updatedAt
}

model AiSession {
  id            String   @id @db.VarChar(36) // UUID
  userId        Int
  mode          String   @db.VarChar(10)
  accessSource  String   @db.VarChar(20)
  jevModel      String   @db.VarChar(20)
  isPaper       Boolean
  jevCalls      Int      @default(0)
  llmCalls      Int      @default(0)
  spentMilli    BigInt   @default(0)
  startedAt     DateTime @default(now())
  lastSeenAt    DateTime @default(now())
  endedAt       DateTime?
  endReason     String?  @db.VarChar(20)
  user          User     @relation(fields: [userId], references: [id])
  @@index([userId, startedAt])
}

model AiDecisionLog {
  id               Int      @id @default(autoincrement())
  userId           Int
  sessionId        String   @db.VarChar(36)
  kind             String   @db.VarChar(20) // 'pre_trade' | 'market_scan' | 'post_loss' | 'digit_assist'
  mode             String   @db.VarChar(10) // shadow | active
  questionsVersion String   @db.VarChar(10)
  model            String   @db.VarChar(20)
  stateSummary     Json     // state rotulado enviado
  answers          Json
  action           String   @db.VarChar(20) // 'approve' | 'veto' | 'stale' | 'fallback' | ...
  latencyMs        Int
  contractId       String?  @db.VarChar(32) // quando houve operação real
  realOutcome      String?  @db.VarChar(10) // 'won' | 'lost'
  hypotheticalOutcome String? @db.VarChar(10) // para vetos/stale
  stake            Float?
  payout           Float?
  createdAt        DateTime @default(now())
  user             User     @relation(fields: [userId], references: [id])
  @@index([userId, createdAt])
  @@index([sessionId])
}

// Fase 4
model CreditOrder {
  id             Int      @id @default(autoincrement())
  orderNsu       String   @unique @db.VarChar(64)
  userId         Int
  packageCredits Int
  priceCents     Int
  status         String   @db.VarChar(12) // PENDING | PAID | REFUNDED | CANCELED | FAILED
  invoiceSlug    String?  @db.VarChar(64)
  transactionNsu String?  @db.VarChar(64)
  captureMethod  String?  @db.VarChar(12)
  installments   Int?
  receiptUrl     String?  @db.VarChar(255)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  user           User     @relation(fields: [userId], references: [id])
}
```

### 8.2 Créditos em milicréditos

- 1 crédito = 1000 milicréditos. Todo cálculo em inteiros (`BigInt` no banco).
- Preços iniciais (`AiPricing`, editáveis pelo admin): `jev_pre_trade`, `jev_market_scan`, `jev_post_loss`, `jev_digit_assist` = 1000; `llm_explain` = 5000; `llm_report`, `llm_calibrate`, `llm_text_to_config` = 10000. Preço final por pacote em reais é decisão da Fase 4.
- Débito em transação Prisma: `UPDATE ... SET balanceMilli = balanceMilli - :p WHERE userId = :u AND balanceMilli >= :p AND blocked = false` + `CreditLedger` no mesmo `$transaction`. Zero linhas afetadas = sem saldo.
- Débito só após chamada externa bem-sucedida.
- Estorno (Fase 4) pode deixar saldo negativo: `blocked = true`, `auditFlag = true`, uso de IA bloqueado até regularização pelo admin.

### 8.3 Metadados em `Operation.audit.ai`

Para operações reais executadas com IA ativa ou shadow, `persistBotOperation` recebe um bloco opcional e grava em `audit.ai`:

```json
{ "mode": "shadow", "accessSource": "system_credits", "sessionId": "…", "jevModel": "jev-1.14.0",
  "approveEntry": 0.81, "riskAboveMax": 0.12, "action": "approve", "latencyMs": 212 }
```

Sem migração de coluna. Regra 6 do CLAUDE.md preservada: só conta real, nunca lança exceção.

Forma gravada (Task 1.13): `audit` era a lista de ticks da Deriv; com IA vira `{ ticks: [...], ai: {...} }` (além dos campos acima, `fallbackApplied` e `reason` quando houver). Sem IA, ou com `persistAiMetadata = false`, continua a lista. `toOperationData` aceita as duas formas e a tela de operações lê os ticks de ambas. O bloco `ai` só é gravado se a resposta do pre-trade chegou antes da liquidação.

### 8.4 Paper trading

- IA funciona igual (incluindo consumo de créditos), `AiSession.isPaper = true`.
- Decisões ficam em log local da sessão (memória do hook + export CSV), **não** em `AiDecisionLog` nem `Operation`.
- Contadores e débitos são registrados normalmente no servidor (o servidor não confia no cliente para cobrar).

---

## 9. Elegibilidade do modo Ativo

Função pura `evaluateEligibility(decisions)` em `services/ai/shared/eligibility.ts`, servida por `GET /api/ai/eligibility`.

Critérios (todos obrigatórios), sobre decisões `pre_trade` de conta real em `shadow` com resultado conhecido:

1. **Amostra:** ≥ 300 decisões.
2. **Acurácia de veto acima da taxa base:** entre as decisões que o Jev teria vetado, a proporção de losses reais deve superar a taxa de loss base do mesmo conjunto com teste binomial unilateral, p < 0,05.
3. **Saldo líquido positivo:** `Σ stake dos losses evitados − Σ lucro dos wins que seriam perdidos > 0`.

Override pelo admin grava `activeUnlockedBy = 'admin:<id>'`. A UI mostra o veredito e as métricas.
O mesmo mecanismo (com métricas de antes/depois das sugestões aplicadas) libera a calibração automática (Fase 4).

---

## 10. Camada LLM

- Interface:
  ```ts
  interface LlmProvider {
    generateStructured<T>(req: { system: string; input: unknown; schema: ZodType<T>; model: 'report' | 'fast'; timeoutMs: number; apiKey: string }): Promise<T>;
    generateText(req: { system: string; input: unknown; model: 'report' | 'fast'; timeoutMs: number; apiKey: string }): Promise<string>;
  }
  ```
- `GeminiLlmProvider`: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, header `x-goog-api-key`, `generationConfig.responseMimeType = "application/json"` e `responseSchema` gerado de `z.toJSONSchema(schema)`. Resposta validada com o mesmo zod; falha de validação = erro (conta para o circuit breaker, sem débito).
- Modelos: `GEMINI_MODEL_REPORT`, `GEMINI_MODEL_FAST` (env). Nenhum ID fixo no código.
- Sem SDK. Outros provedores entram como novos adapters, sem mudar rotas.
- **F7 explicação:** recebe o state rotulado + respostas do Jev + estado resumido do motor; instrução para não inventar fatos fora do payload; 2–3 frases em português; cache de 30 s por hash do payload.
- **F6 calibração:** saída JSON estrita validada; aplicada por `calibrationBounds` (±15% por ciclo, ±30% acumulado em relação aos pesos salvos pelo usuário); histórico e botão "reverter".
- **F8 text-to-config:** gera `BearBot2AiConfig` + patch de `BotConfig`; diff na UI; campos financeiros (stake, stop win, stop loss, martingale) destacados e com confirmação separada; valores fora dos limites da UI rejeitados.

A integração Gemini foi removida antes deste projeto; esta é a **reintrodução planejada** (registrada no tech-debt tracker e no log de decisões).

---

## 11. Segurança

- Chaves BYOK: AES-256-GCM, IV de 12 bytes aleatório por registro, `authTag` armazenado, chave mestre `AI_CREDENTIALS_KEY` (32 bytes base64), `keyVersion` para rotação (script na Fase 4).
- GET de credenciais nunca devolve a chave; só `hasKey` e `last4`. Logs nunca imprimem chaves nem payloads com chave.
- `TYPESAFE_API_KEY`, `GEMINI_API_KEY`, `INFINITEPAY_API_KEY` só no servidor; nunca `NEXT_PUBLIC_*`.
- Webhook InfinitePay: rota pública, valida que `order_nsu` existe e pertence a pedido `PENDING`; confirmação sempre cruzada com `payment_check` antes de creditar (não confiar só no corpo do webhook); idempotência por transação condicionada a `status = PENDING`.
- `state` do Jev não contém dados pessoais (só dados de mercado e da sessão).
- Atualizar [../SECURITY.md](../SECURITY.md) com as novas variáveis e regras na Fase 1.

Variáveis novas: `TYPESAFE_API_KEY`, `JEV_MODEL` (padrão `jev-1.14.0`), `JEV_GLOBAL_RPS`, `GEMINI_API_KEY`, `GEMINI_MODEL_REPORT`, `GEMINI_MODEL_FAST`, `AI_CREDENTIALS_KEY`, `INFINITEPAY_API_KEY`, `INFINITEPAY_HANDLE`, `APP_BASE_URL` (para `redirect_url`/webhook).

---

## 12. Interface

- Nova aba "Configuração da IA" em `bearBotUltra2.tsx`, com os 6 blocos da especificação. Componente `components/AiConfigTab.tsx`, estado via `useBearBotAi`.
- Aba visível só para usuários com o Module `bear-bot-ai`.
- Seletor de modo: `active` desabilitado com tooltip mostrando o progresso da elegibilidade enquanto `activeUnlocked = false`.
- Badges no `MarketGrid` (Fase 2), botão "Explicar decisão atual" no `IntelPanel` (Fase 3), modal de compra de créditos (Fase 4).
- Ação admin "Conceder créditos" e "Liberar modo Ativo" em `users/`.

**Entregue na Fase 1:** `AiConfigTab.tsx` com blocos 1, 2 (créditos ou BYOK da chave Jev/`typesafe`, que só mostra `••••last4`), 3 parcial (gate, confiança, risco, fallback, timeout, single/combo; radar, pós-loss e dígito aparecem desabilitados como "Fase 2"), 4 como aviso de Fase 3, 5 (circuit breaker e limites por sessão) e 6 (saldo, consumo da sessão e persistência de metadados). A aba aparece só com o Module `bear-bot-ai` (`page.tsx` → `useModuleAccess('bear-bot-ai')` → prop `hasAiModule`). `bearBotUltra2.tsx` busca settings uma vez e monta `useBearBotAi`. O `sessionBase` é o saldo da conta congelado quando o robô liga. O `IntelPanel` mostra a última decisão do Jev (aprovaria/vetaria, % de aprovação, % de risco acima do máximo, latência e o motivo do fallback). Em `users/`, `GrantCreditsModal.tsx` concede créditos. "Liberar modo Ativo" e o progresso da elegibilidade ficam para a Fase 2.

---

## 13. Divergências em relação à especificação

| Spec | Decisão | Motivo |
|------|---------|--------|
| `jev-1.13.0` | `jev-1.14.0` fixo, nunca alias | versão mais nova, multilíngue; limiares dependem da versão |
| Payload com últimos 15–20 dígitos e métricas numéricas | Só rótulos via `buildJevState` | Jev é fraco em números e contagem |
| Gate bloqueante desde a Fase 1 | Fase 1 só Shadow; bloqueio na Fase 2 com revalidação de 1 tick | não degradar compra rápida antes de medir latência |
| `market_risk <= riscoMaximo` pelo `score` médio | soma das probabilidades acima do limite | `score` médio esconde distribuições divididas |
| Provedores Gemini/OpenAI/Anthropic/DeepSeek | Só Gemini via REST na entrega; interface pronta para outros | escopo; reintrodução planejada |
| "1 crédito = 1 chamada Jev" fixo | Tabela `AiPricing` em milicréditos, valores iniciais da spec | preço ajustável sem deploy |
| Config "persistida junto às configurações do usuário" | `UserAiSettings` no banco; servidor é autoridade | limites não burláveis pelo cliente |
| Modo Ativo disponível de imediato | Liberado por critério estatístico ou admin | índices sintéticos são RNG; vantagem precisa ser provada |
| Fase 4 só checkout | Fase 4 também inclui F6 e F8 (F4 entra na Fase 2) | spec não posicionava F4/F8 |
| Estorno abate só créditos não usados | Ledger reflete estorno integral; saldo negativo bloqueia e marca auditoria | ledger fiel aos fatos |

# Plano — IA Híbrida (Jev + LLM) no Bear Bot Ultra 2

- Especificação: [../../doc_bear_bot_ultra_2/ESPECIFICACAO_IA.md](../../doc_bear_bot_ultra_2/ESPECIFICACAO_IA.md)
- Arquitetura (fonte da verdade técnica): [../../doc_bear_bot_ultra_2/ARQUITETURA_IA.md](../../doc_bear_bot_ultra_2/ARQUITETURA_IA.md)
- Criado: 2026-11-22 · Estado: **Fase 1 concluída** (Fases 2–4 não iniciadas)

## Objetivo

Entregar, em 4 fases independentes e mergeáveis, a camada de IA opcional do `bear-bot-ultra-2`: Jev (System One) para decisões de baixa latência, Gemini para análise, cobrança por créditos ou BYOK — sem alterar o comportamento do motor no Modo Normal.

## Regras de execução

- **TDD em toda tarefa:** escrever o teste, ver falhar (`npx vitest run <arquivo>`), implementar o mínimo, ver passar, refatorar. Cada tarefa abaixo lista o teste que vem primeiro.
- Nenhuma tarefa chama a rede real em teste: usar `FakeJevClient`, `FakeLlmProvider` e `fetch` mockado (`vi.stubGlobal('fetch', ...)`).
- Prisma mockado nos testes de rota, no padrão de `src/__tests__/operationRoute.test.js`.
- Ao fim de cada fase: `npm test` verde, `docs/` atualizado, item no log de progresso, `graphify update .`.
- Regressão permanente: `bearBot2AiNormalModeParity.test.ts` (Fase 1) roda em todas as fases.

---

## Fase 1 — Fundação, cobrança manual e Gate em Shadow

Saída: usuário com o Module `bear-bot-ai` configura a IA, escolhe BYOK ou créditos (concedidos pelo admin), roda o bot em Shadow e vê as decisões do Jev em cada entrada, gravadas para análise. Nada bloqueia compra.

### 1.1 Dependências e ambiente
- [x] Adicionar `zod` (`npm i zod`). Teste: `aiConfig.schema.test.ts` importa `z` (falha antes da instalação).
- [x] Documentar variáveis em `docs/SECURITY.md` e `.env.example` (sem valores): `TYPESAFE_API_KEY`, `JEV_MODEL`, `JEV_GLOBAL_RPS`, `GEMINI_API_KEY`, `GEMINI_MODEL_REPORT`, `GEMINI_MODEL_FAST`, `AI_CREDENTIALS_KEY`.

### 1.2 Schema de configuração (puro)
- [x] Teste `aiConfig.schema.test.ts`: padrões da spec (modo `normal`, gate ligado, `minApprovalProbability` 0.75, `maxRiskScore` 2, timeout 400, fallback `fallback_local`, circuit 3, tetos 500/20); rejeita `minApprovalProbability` fora de 0.50–0.95 e passo ≠ 0.05; rejeita `jevTimeoutMs` fora de 200–1000; rejeita `jevModelVersion` que comece com `jev-latest`/`jev-preview`; `parse({})` devolve config padrão completa.
- [x] Implementar `src/app/services/ai/shared/aiConfig.schema.ts` com `BearBot2AiConfigSchema` e `type BearBot2AiConfig = z.infer<...>`; reexportar tipos em `bearbot2.types.ts`.

### 1.3 `buildJevState` e perguntas (puro)
- [x] Teste `jevState.test.ts`: cada faixa de `JEV_BUCKETS` nas fronteiras (valor igual ao limite, ±epsilon); saída não contém nenhum número cru exceto contagens pequenas de VL ("3 de 3"); estimativa de tokens (state + `JEV_QUESTIONS_V1`) ≤ 350 para o pior caso; snapshot de paper e real geram o mesmo state.
- [x] Teste `jevQuestions.test.ts`: `JEV_QUESTIONS_V1` tem `approve_entry` (noul), `market_risk` (score, 5 níveis), `recommended_mode` (choice single/combo/skip), `any_mode_fits` (noul); objeto congelado; `QUESTIONS_VERSION = 'v1'`.
- [x] Implementar `jevState.ts` e `jevQuestions.ts`.

### 1.4 Regras de decisão (puro)
- [x] Teste `decisionRules.test.ts`:
  - aprova com `approve_entry ≥ min` e `P(risco > max) < 0.5`;
  - veta se qualquer condição falha;
  - `recommended_mode` ignorado se `allowComboRouting = false` ou `any_mode_fits < 0.3`;
  - fallback: `fallback_local` → `approve`, `skip_entry` → `veto`, ambos com `fallbackApplied = true` e `reason`.
- [x] Implementar `decisionRules.ts` (`decidePreTrade(answers, config)`, `fallbackDecision(config, reason)`).

### 1.5 Cliente Jev (servidor)
- [x] Teste `typeSafeJevClient.test.ts` (fetch mockado): envia `POST https://api.typesafe.ai/v1/systemone` com `Authorization: Bearer`, `model` da config, `state`, `questions`; aborta no timeout e lança `JevTimeoutError`; mapeia 429/529 para `JevRateLimitedError`, 400/422 para `JevBadRequestError`, outros para `JevUpstreamError`; **zero retry** quando `retries = 0`; com `retries = 1` refaz uma vez após backoff só em 429/529/rede; valida resposta (answers com os nomes pedidos) e rejeita formato inesperado.
- [x] Implementar `src/server/ai/jev/JevClient.ts`, `TypeSafeJevClient.ts`, `FakeJevClient.ts` (respostas determinísticas por seed, para dev e testes).

### 1.6 Criptografia BYOK
- [x] Teste `aiCrypto.test.ts`: round-trip; IV diferente a cada `encrypt`; `authTag` adulterado falha; sem `AI_CREDENTIALS_KEY` → `isByokAvailable() === false` e `encrypt` lança; `last4` correto.
- [x] Implementar `src/server/ai/crypto.ts` (Node `crypto`, AES-256-GCM, `keyVersion = 1`).

### 1.7 Schema Prisma
- [x] (migração e seed escritos à mão, **não verificados em MySQL real**: rodar `prisma migrate deploy` e `npm run db:seed:ai`; ver dívida #17) Adicionar modelos `UserAiSettings`, `UserAiCredential`, `UserCreditBalance`, `CreditLedger`, `AiPricing`, `AiSession`, `AiDecisionLog` (seção 8.1 da arquitetura) e relações em `User`. Migração `add_ai_hybrid_foundation`. Seed de `AiPricing` com preços iniciais e do Module `bear-bot-ai`.
- [x] Teste `prismaAiSchema.test.ts`: lê `prisma/schema.prisma` e garante que os modelos existem e que `balanceMilli`/`deltaMilli` são `BigInt` (guarda contra regressão para Float).

### 1.8 Serviço de créditos
- [x] Teste `creditService.test.ts` (Prisma mockado com `$transaction`): `grant` soma e cria ledger `grant` com `balanceAfterMilli`; `debit` só debita se saldo ≥ preço e conta não bloqueada (update condicional), cria ledger `usage` com `feature` e `reference = sessionId`; `debit` sem saldo retorna `{ ok: false, reason: 'no_credits' }` sem ledger; preço lido de `AiPricing`; todos os valores inteiros.
- [x] Implementar `src/server/ai/creditService.ts`.

### 1.9 Sessão, rate limit e circuit breaker
- [x] Teste `rateLimiter.ai.test.ts` (relógio injetado): bucket por usuário 3/s rajada 5; bucket global só para `system_credits`; reabastece com o tempo.
- [x] Teste `circuitBreaker.test.ts`: abre após N falhas consecutivas; sucesso zera; estado por `sessionId`.
- [x] Teste `sessionRegistry.test.ts`: `start` cria sessão (UUID) com modo/versão/isPaper; rejeita `mode = 'active'` se o usuário não está liberado; contadores respeitam `maxJevCallsPerSession`; sessão sem heartbeat por 10 min é encerrada com `endReason = 'timeout'`; sessão de outro usuário → não encontrada.
- [x] Implementar `rateLimiter.ts`, `circuitBreaker.ts`, `sessionRegistry.ts` em `src/server/ai/`.

### 1.10 `resolveAiCredentials` e `requireAiUser`
- [x] Teste `resolveAiCredentials.test.ts`: BYOK com chave → descriptografa, `chargeable = false`; BYOK sem chave → `invalid_key`; BYOK com `AI_CREDENTIALS_KEY` ausente → `byok_unavailable`; créditos com saldo → chave do sistema, `chargeable = true`; créditos sem saldo ou conta bloqueada → `no_credits`.
- [x] Teste `requireAiUser.test.ts`: sem JWT → 401; usuário sem Module `bear-bot-ai` → 403; com Module → `{ userId }`.
- [x] Implementar.

### 1.11 Rotas da Fase 1
- [x] Testes de rota (um arquivo por rota, Prisma e Jev falsos):
  - `GET/PUT /api/ai/settings`: valida com zod, rejeita `mode = 'active'` sem liberação, nunca aceita/retorna chaves.
  - `POST/GET/DELETE /api/ai/credentials` e `POST /api/ai/credentials/test`: GET devolve só `hasKey`/`last4`/`byokAvailable`; POST criptografa; test usa `FakeJevClient`/provider.
  - `GET /api/ai/credits/balance`: saldo em créditos (milli/1000) e consumo da sessão.
  - `POST /api/admin/ai/credits/grant`: exige admin; cria ledger `grant` com `reference = admin:<id>`.
  - `POST /api/ai/session/start|heartbeat|end`.
  - `POST /api/ai/jev/pre-trade`: pipeline completo (seção 7.2): sucesso debita e responde decisão; timeout responde fallback sem débito e incrementa breaker; breaker aberto responde fallback sem chamar Jev; teto da sessão atingido responde fallback `session_cap`; rate limit responde fallback `rate_limited`; resposta sempre 200 com corpo tipado.
  - `POST /api/ai/decisions`: grava `AiDecisionLog` só se a sessão não é paper; liga `contractId`/`realOutcome`/`hypotheticalOutcome`.
- [x] Implementar rotas. Webhook ainda não existe; nenhuma rota pública nova nesta fase.

### 1.12 Motor: snapshot (sem mudança de comportamento)
- [x] Teste `bearBot2AiSnapshot.test.ts`: `getAiSnapshot(kind)` retorna ativo, score, VL, sincronia, acurácia, drawdown, perdas consecutivas, candidato single/combo; estado do motor idêntico antes/depois (deep equal); não chama `notify`.
- [x] (paridade no nível do motor aqui; a versão com o hook montado ficou em 1.13: `bearBot2AiNormalModeParity.hook.test.tsx`) Teste `bearBot2AiNormalModeParity.test.ts`: sequência fixa de ticks com e sem `useBearBotAi` montado em `mode = 'normal'` produz a mesma lista de trades e zero chamadas a `fetch`.
- [x] Implementar `getAiSnapshot` em `BearBot2Engine.ts`.

### 1.13 Cliente e hook
- [x] Teste `aiClient.test.ts`: chama as rotas com credenciais do usuário; erro de rede vira decisão de fallback local (nunca lança para o hook).
- [x] Teste `useBearBotAi.shadow.test.tsx`: em `shadow`, ao `onAutoTrade` o hook chama `preTrade` **e** a compra acontece no mesmo tick sem esperar a resposta; ao liquidar, envia `decisions` com `contractId` e resultado; em paper, mantém log local e não chama `decisions`; em `normal`, não chama nada; `session/start` ao iniciar o bot e `session/end` em stop/Stop Win/Stop Loss.
- [x] Teste `bearBot2PersistOperation.test.ts` (estender): com metadados de IA, `audit.ai` é gravado; sem IA, `audit` inalterado.
- [x] Implementar `src/app/services/aiClient.ts`, `src/app/hooks/useBearBotAi.ts`, extensão opcional de `persistBotOperation`.

### 1.14 UI
- [ ] (parcial: o progresso numérico da elegibilidade vai para a Fase 2, junto da rota `eligibility`; o resto foi entregue) Teste `AiConfigTab.test.tsx`: aba só aparece com o Module; modo Normal recolhe blocos com o selo "IA Desativada — Operando 100% no motor local"; `active` desabilitado com progresso da elegibilidade; BYOK mostra `••••last4` e nunca a chave; saldo exibido; salvar chama `PUT /api/ai/settings`.
- [x] Teste `IntelPanel.aiShadow.test.tsx`: mostra última decisão do Jev (aprovaria/vetaria, probabilidade, latência).
- [x] Implementar `components/AiConfigTab.tsx` (blocos 1, 2, 3 parcial, 5, 6) e ação admin "Conceder créditos" em `users/`.

### 1.15 Fechamento da Fase 1
- [x] Atualizar `docs/doc_bear_bot_ultra_2/README.md` (seção IA curta com link para a arquitetura), `docs/ARCHITECTURE.md` (domínio `ai`), `docs/RELIABILITY.md` (timeouts, breaker, fallback), `docs/QUALITY_SCORE.md`.
- [x] `npm test` verde; log de progresso.

---

## Fase 2 — Gate Ativo, Radar, Pós-Loss e Assistente de Dígito

Pré-requisito para habilitar o Ativo em produção: dados da Shadow da Fase 1 (o código pode ser entregue antes; a liberação é por usuário).

### 2.1 Elegibilidade (puro + rota)
- [ ] Teste `eligibility.test.ts`: < 300 decisões → bloqueado com progresso; teste binomial unilateral (casos conhecidos: p calculado bate com tabela); saldo líquido = Σ stake de losses evitados − Σ lucro de wins perdidos; todos os critérios necessários.
- [ ] Teste de rota `GET /api/ai/eligibility` e `POST /api/admin/ai/eligibility/override`.
- [ ] Implementar `eligibility.ts`, rotas; ao cumprir critérios, grava `activeUnlockedAt`/`activeUnlockedBy = 'auto'`.

### 2.2 Motor: gate síncrono
- [ ] Teste `bearBot2AiGate.test.ts`:
  - `beginAiGate` liga `tradeLock` e devolve ticket; segunda chamada com gate pendente retorna `null`;
  - `resolveAiGate` com `approve` no mesmo tick → `execute`;
  - com 2 ticks decorridos → `stale`; com ativo/dígito trocado → `stale`; com sinal invalidado (score abaixo do mínimo) → `stale`; com stop atingido → `stale`;
  - `veto`/`stale` liberam o lock sem alterar PnL, `galeLevel`, recuperação ou VL;
  - `execute` seguido de `prepareTrade` não faz double-lock.
- [ ] Implementar `beginAiGate`/`resolveAiGate` em `BearBot2Engine.ts`.
- [ ] Teste `useBearBotAi.active.test.tsx`: em `active`, `onAutoTrade` → `beginAiGate` → `preTrade` → `resolveAiGate` → `executeTrade` só se `execute`; timer de segurança (`jevTimeoutMs + 100`) aplica fallback; veto registra `hypotheticalOutcome` no tick seguinte via `isWinCheck`.
- [ ] Implementar no hook. Métrica de `stale` exibida no `IntelPanel`.

### 2.3 Avaliação hipotética de vetos
- [ ] Teste `hypotheticalOutcome.test.ts`: para `differ`/`over`/`under`/`combo`, o resultado no tick seguinte usa `isWinCheck` com os mesmos parâmetros do ticket; não altera estado do motor.
- [ ] Implementar em `services/ai/shared/hypotheticalOutcome.ts`.

### 2.4 Radar periódico (F2)
- [ ] Teste `marketScanState.test.ts`: resumo por ativo rotulado; uma pergunta `score` (Favorável/Neutro/Hostil) por ativo + `best_market` (choice) + companion noul, num único request (fan-out).
- [ ] Teste de rota `jev/market-scan`: 1 retry só em 429/529/rede; rate limit faz pular o ciclo (`skipped: true`).
- [ ] Teste `bearBot2AiMarketStatus.test.ts`: `applyAiMarketStatus` com `highlight_only` só altera badges; `block_hostile` remove elegibilidade de hostis (nunca do ativo com operação aberta); `auto_switch_leader` troca líder só sem `tradeLock`.
- [ ] Teste do hook: timer no intervalo configurado, pausado com o bot parado, sem sobreposição de requisições.
- [ ] Implementar rota, métodos do motor, badges no `MarketGrid.tsx`.

### 2.5 Triagem pós-loss (F3)
- [ ] Teste de rota `jev/post-loss`: `choice` entre `normal_variance`, `regime_shift`, `sync_broken`, `halt_session` + companion noul; abaixo do limiar de probabilidade → `normal_variance`.
- [ ] Teste `bearBot2AiPostLoss.test.ts`: `applyAiPostLoss` — `regime_shift` com `cooldown` aplica cooldown configurado; `alert_only` só loga; `pause_session` para o bot; `sync_broken` sugere (shadow) ou troca (active) o ativo; `halt_session` pausa e notifica; disparado só após `postLossTriggerCount` losses consecutivos; não interfere no modo de recuperação existente quando `normal_variance`.
- [ ] Implementar.

### 2.6 Assistente de dígito (F4)
- [ ] Teste `bearBot2DigitCandidates.test.ts`: `getDigitCandidates` retorna ≥ 2 candidatos quando empatados/próximos (limite em constante) e vazio caso contrário.
- [ ] Teste de rota `jev/digit-assist` e `applyAiDigitChoice` (`hold` adia sem consumir VL).
- [ ] Teste de consistência de ordem: a Shadow registra a resposta com opções em ordem permutada a cada N chamadas (`orderProbe`), para medir viés de ordem.
- [ ] Implementar e integrar ao `DynamicDigitPanel.tsx`.

### 2.7 Fechamento da Fase 2
- [ ] UI do bloco 3 completo; docs atualizados; `npm test` verde.

---

## Fase 3 — Camada LLM: Relatório, Explicação e Métricas

### 3.1 Provider Gemini
- [ ] Teste `geminiLlmProvider.test.ts` (fetch mockado): URL `.../v1beta/models/{GEMINI_MODEL_*}:generateContent`, header `x-goog-api-key`, `responseMimeType = application/json` e `responseSchema` derivado do zod; resposta inválida para o schema lança `LlmSchemaError`; timeout por `AbortController`; modelo ausente no env → erro de configuração claro.
- [ ] Implementar `LlmProvider.ts`, `GeminiLlmProvider.ts`, `FakeLlmProvider.ts`.

### 3.2 Relatório de sessão (F5)
- [ ] Teste `sessionReportInput.test.ts`: métricas calculadas em código (win rate, payoff, drawdown, ranking por mercado, simples vs combo, faixas de `aiMinScore`, impacto do Jev) — a LLM só redige.
- [ ] Teste de rota `llm/session-report`: schema do relatório (resumo, ranking, comparativo, diagnóstico, exatamente 3 recomendações); débito `llm_report`; gatilhos `on_session_end`, `every_n_trades`, `both`, `manual`.
- [ ] Persistir relatório em `AiSession` (campo `report Json?` — migração) e exibir no painel com botão "Gerar Relatório IA".

### 3.3 Explicação no IntelPanel (F7)
- [ ] Teste de rota `llm/explain`: payload = state rotulado + respostas do Jev + estado resumido; prompt de sistema proíbe fatos fora do payload; saída 2–3 frases; cache de 30 s por hash (segunda chamada idêntica não chama provider nem debita).
- [ ] Teste do hook/IntelPanel: botão "Explicar decisão atual"; automático em veto/pós-loss quando `explainOnVetoOrLoss`.

### 3.4 Métricas de validação (seção 7 da spec)
- [ ] Teste `aiMetrics.test.ts` (puro): win rate por faixa de `approve_entry` (0.60–0.74, 0.75–0.89, ≥ 0.90); veto accuracy; latência média e % de timeout; comparativo Normal × Shadow × Ativo (ROI e drawdown máximo).
- [ ] Exibir em `history/` (estatísticas) e `IntelPanel`.

### 3.5 Fechamento da Fase 3
- [ ] Bloco 4 da UI (relatório e explicação); docs; `npm test` verde.

---

## Fase 4 — InfinitePay, Calibração e Text-to-Config

### 4.1 Checkout InfinitePay
- [ ] Prisma: `CreditOrder`. Env: `INFINITEPAY_API_KEY`, `INFINITEPAY_HANDLE`, `APP_BASE_URL`. Definir pacotes e preços em reais (decisão pendente — registrar no log).
- [ ] Teste de rota `credits/checkout`: cria `CreditOrder PENDING` com `orderNsu` UUID; chama `POST https://api.checkout.infinitepay.io/links` com `X-Api-Key`, `price` em centavos, `redirect_url` e `webhook`; devolve o link.
- [ ] Teste `creditOrderSettlement.test.ts` (rotina única usada por webhook e payment-check): `PENDING → PAID` credita uma vez; segunda chamada concorrente não credita de novo (update condicional `status = PENDING`); `refunded` lança ledger negativo integral, saldo pode ficar negativo, `blocked` e `auditFlag` ligados; `canceled`/`payment_failed` só mudam status.
- [ ] Teste de rota `credits/webhook`: pública; payload inválido → 400; `order_nsu` desconhecido → 400; confirma via `payment_check` antes de creditar; responde 200 rápido.
- [ ] Teste de rota `credits/payment-check`: com `paid = true` executa a mesma rotina.
- [ ] Adicionar webhook às rotas públicas do `middleware.ts` (teste de middleware).
- [ ] Modal de compra na UI (pacotes, retorno `?checkout=return`).

### 4.2 Calibrador de pesos (F6)
- [ ] Teste `calibrationBounds.test.ts`: limita cada peso a ±15% por ciclo e ±30% acumulado em relação aos pesos salvos pelo usuário; normaliza pesos que devem somar 1; `aiMinScore` dentro dos limites da UI.
- [ ] Teste de rota `llm/calibrate`: entrada com acertos/erros por fator (calculados em código); saída JSON estrita; modo `suggest` só devolve; `auto_bounded` só se liberado pelo critério de elegibilidade de calibração.
- [ ] Teste do motor `applyCalibration` + histórico + "reverter para os pesos anteriores".

### 4.3 Text-to-Config (F8)
- [ ] Teste de rota `llm/text-to-config`: saída validada por `BearBot2AiConfigSchema` + schema de patch de `BotConfig`; valores fora dos limites rejeitados com mensagem.
- [ ] Teste de UI: diff exibido; campos financeiros (stake, stop win, stop loss, martingale) destacados e com confirmação separada; nada aplicado sem confirmação.

### 4.4 Rotação da chave BYOK
- [ ] Teste `rotateAiCredentialsKey.test.ts`: script re-criptografa todos os registros de `keyVersion` N para N+1 com a nova chave, idempotente, sem expor texto puro em log.
- [ ] Implementar `scripts/rotate-ai-credentials-key.ts` e documentar em `SECURITY.md`.

### 4.5 Fechamento do projeto
- [ ] Docs finais, mover este plano para `completed/`, atualizar `QUALITY_SCORE.md`.

---

## Log de decisões

| Data | Decisão | Motivo |
|------|---------|--------|
| 2026-11-22 | Documento de arquitetura completo + plano das 4 fases com TDD | pedido do usuário |
| 2026-11-22 | Jev = TypeSafe System One; desenho adaptado à doc oficial | doc lida em docs.typesafe.ai |
| 2026-11-22 | Fase 1 só Shadow; Fase 2 gate bloqueante com revalidação de 1 tick; pré-aquecimento só se a Shadow mostrar muitos `stale`; motor sem `await` | preservar compra rápida (PropKeeper) |
| 2026-11-22 | `LlmProvider` com adapter único Gemini, via REST (`fetch`), sem SDK | reintrodução planejada do Gemini; zero dependência nova |
| 2026-11-22 | Fase 1: BYOK + ledger com crédito manual pelo admin; InfinitePay na Fase 4 | testar cobrança sem dinheiro real |
| 2026-11-22 | `UserAiSettings` no banco; servidor autoridade de limites | limites não burláveis no cliente |
| 2026-11-22 | VPS, processo único Node: rate limit/breaker em memória | ambiente informado pelo usuário |
| 2026-11-22 | IA vale no paper trading com consumo igual; log só local | validar Ativo sem risco; regra 6 do CLAUDE.md |
| 2026-11-22 | `state` só com rótulos (`buildJevState`), ≤ 350 tokens | Jev fraco em números |
| 2026-11-22 | Modelo fixo `jev-1.14.0`, aliases proibidos; troca = nova Shadow | limiares dependem da versão |
| 2026-11-22 | `TypeSafeJevClient` com `fetch` + `AbortController`; sem retry no gate/pós-loss; 1 retry no radar | SDK faz retry e estoura o orçamento |
| 2026-11-22 | Rate limit por usuário (3 req/s) + bucket global para a chave do sistema | limite TypeSafe é por organização |
| 2026-11-22 | `AiPricing` editável; valores iniciais da spec; milicréditos inteiros | preço ajustável; sem erro de ponto flutuante |
| 2026-11-22 | `Operation.audit.ai` + tabela `AiDecisionLog` (só conta real) | sem migração de colunas em `Operation` |
| 2026-11-22 | Resultado hipotético de vetos via `isWinCheck` no tick seguinte | sem chamada à Deriv |
| 2026-11-22 | Modo Ativo liberado por ≥ 300 decisões, binomial p < 0,05 e saldo líquido > 0, ou admin | índices sintéticos são RNG |
| 2026-11-22 | AES-256-GCM com `AI_CREDENTIALS_KEY` e `keyVersion`; sem chave = BYOK desligado; rotação na Fase 4 | fail closed |
| 2026-11-22 | Acesso via Module `bear-bot-ai` | reaproveita controle existente |
| 2026-11-22 | `zod` como dependência nova | um schema gera tipo, `responseSchema` e validação |
| 2026-11-22 | `AiSession` criada pelo servidor; encerra após 10 min sem heartbeat | autoridade de tetos e consumo |
| 2026-11-22 | Estorno: saldo negativo + bloqueio + auditoria | ledger fiel aos fatos |
| 2026-11-22 | Calibração automática exige o mesmo critério estatístico; ±15%/ciclo e ±30% acumulado; reverter | evitar deriva |
| 2026-11-22 | Text-to-config altera IA e `BotConfig`; campos financeiros com confirmação separada | segurança financeira |
| 2026-11-22 | F4 na Fase 2; F6 e F8 na Fase 4; F7 na Fase 3 | spec não posicionava |
| 2026-11-22 | F7 usa state rotulado + respostas do Jev, modelo rápido, cache 30 s | coerência e custo |
| 2026-11-22 | Plano em arquivo único `2026-11-22-bear-bot-ia-hibrida.md` (convenção de `active/`), não em pasta | convenção do repositório |
| 2026-11-22 | `maxRiskScore` é 1..5; `riskAboveMax` = soma das probabilidades dos níveis `i >= maxRiskScore` (API do Jev indexada em 0) | spec:145; corrigiu a brief da 1.4 |
| 2026-11-22 | Formato oficial do Jev: perguntas com `instructions`; `score.probabilities` é objeto por nível; resposta `{model, answers, usage}`; validação estrita de respostas | `jev-api-shape.md`; evita veto sempre/400 |
| 2026-11-22 | Sessão só inicia em `shadow` ou `active` (`normal` não precisa de sessão); na Fase 1 `active` roda como shadow | gate bloqueante é Fase 2 |
| 2026-11-22 | Cliente envia `AiSnapshot`; servidor monta o `state` e guarda a decisão pendente em memória (`decisionId`, TTL 10 min); `/decisions` grava, cliente não forja respostas | segurança e autoridade do servidor |
| 2026-11-22 | Débito falho após sucesso do Jev (sem saldo ou exceção) descarta a inferência e devolve fallback `no_credits`/`internal_error` | evitar inferência não paga (corrida de débito) |
| 2026-11-22 | Gate desligado (`jevEnabled`/`preTradeGateEnabled` false) sempre aprova (`reason: disabled`), qualquer `fallbackPolicy` | desligar não pode vetar |
| 2026-11-22 | Teto de 200 decisões pendentes por usuário (evicta as do próprio) e 50.000 global | um usuário não expulsa os outros |
| 2026-11-22 | `Operation.audit` vira `{ticks, ai}` quando há metadados de IA; sem IA continua a lista de ticks | sem migração; `toOperationData` aceita ambas |
| 2026-11-22 | `JEV_MODEL` só vale se casar `jev-N.N.N` (`resolveJevModel`); `AI_FAKE_JEV` ignorado em produção | modelo fixo; fake nunca em produção |
| 2026-11-22 | Reserva de teto por sessão conta mesmo se a chamada falhar; `addSpent` só no débito | teto não burlável por falhas |

## Log de progresso

| Data | Fase/Tarefa | Nota |
|------|-------------|------|
| 2026-11-22 | — | Plano e arquitetura escritos; spec renomeada para `ESPECIFICACAO_IA.md` |
| 2026-11-22 | 1.1–1.2 | `zod`, env vars documentadas, `aiConfig.schema` |
| 2026-11-22 | 1.3–1.4 | `buildJevState`/`jevQuestions`, `decisionRules` (mapeamento 1..5, objeto de probabilidades) |
| 2026-11-22 | 1.5–1.6 | `TypeSafeJevClient`/`FakeJevClient` no formato oficial; AES-256-GCM com `authTagLength` fixo |
| 2026-11-22 | 1.7–1.8 | Schema Prisma, migração, seed; `creditService` em milicréditos |
| 2026-11-22 | 1.9–1.10 | `rateLimiter`, `circuitBreaker`, `sessionRegistry` (reserva atômica); `resolveAiCredentials`, `requireAiUser` |
| 2026-11-22 | 1.11a/b | Rotas settings, credentials, balance, grant admin, session, pre-trade, decisions; correções de segurança (débito, eviction por usuário) |
| 2026-11-22 | 1.12 | `getAiSnapshot` no motor sem mudança de comportamento |
| 2026-11-22 | 1.13 | `aiClient`, `useBearBotAi` (Shadow não bloqueante), ponte no `useBearBot2`, `audit.ai` |
| 2026-11-22 | 1.14 | `AiConfigTab`, card Shadow no `IntelPanel`, ação admin "Conceder créditos" |
| 2026-11-22 | 1.15 | **Fase 1 concluída**: docs atualizados, dívida #12 paga, `npm test` verde. Pendente: migração/seed em MySQL real (dívida #17) |

## Pendências de decisão

- Preço em reais de cada pacote de créditos (Fase 4).
- Valor de `JEV_GLOBAL_RPS` conforme o limite real da organização no console TypeSafe.
- IDs de modelo Gemini para `GEMINI_MODEL_REPORT` e `GEMINI_MODEL_FAST`.

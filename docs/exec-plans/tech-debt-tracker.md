# Dívida técnica

Prioridade: **P0** agora · **P1** próximo ciclo · **P2** quando tocar na área. Itens pagos saem daqui (o git guarda).
Levantada em 2026-11-21 durante a reestruturação da documentação.

| # | P | Item | Evidência | Gatilho / como pagar |
|---|---|------|-----------|----------------------|
| 1 | P0 | **Tokens reais no histórico do git** (`localstorage.md`, `docs/localStorage.md`, removidos do working tree) | `git log -- localstorage.md docs/localStorage.md` | Revogar o JWT (`JWT_SECRET` novo invalida todos) e o token Deriv `activeToken`; se o repo sair da máquina, reescrever histórico (`git filter-repo`) |
| 2 | P1 | Script `lint` aponta para `bot-strategy/**` (módulo removido): lint não roda em nada | `package.json` linha `lint` | Apontar para `src/` e corrigir avisos; ou usar `eslint src` |
| 3 | P1 | Dependências sem uso: `@tensorflow/*`, `json-rules-engine`, `@deriv/deriv-api` (nenhum import em `src/`) + regras webpack/`transpilePackages` de TensorFlow em `next.config.mjs` | `grep` em `src/` | Remover pacotes e config; checar `npm run build` |
| 4 | P1 | `BearBot2Engine` acessa `window`/`localStorage` (17 ocorrências) | `grep -c` | Injetar storage/clock; subir acesso para `useBearBot2` |
| 5 | P1 | Sem verificação mecânica de camadas/dependências | — | Teste estrutural (ex.: vitest varrendo imports de `services/*Engine.ts` proibindo `react`, `next`, `window`) com mensagem de correção |
| 6 | P2 | `SharedRule` no schema sem uso no código (rota `/api/shared-rules` não existe; `sharedRules.test.ts` órfão foi removido); doc `COMMUNITY_RULES.md` removido | `prisma/schema.prisma` | Decidir: remover modelo (migração) ou reativar feature |
| 7 | P2 | `bear-bot-ultra/` v1 em um único componente | `bearBotUltra.tsx` | Extrair engine/hook ou aposentar a v1 |
| 8 | P2 | Rate limiter e estado do BotTrader em memória (a IA híbrida repete a hipótese de processo único: rate limit, circuit breaker e sessão em `src/server/ai/`) | `rateLimiter.js`, `copyTradingManager.ts`, [ARQUITETURA_IA.md](../doc_bear_bot_ultra_2/ARQUITETURA_IA.md) §7.4 | Redis/DB se houver >1 instância |
| 9 | P2 | Entradas comentadas de módulos extintos em `SideBar.tsx` (`/bot-analitico`, `/bot-strategy`) | `SideBar.tsx` ~linhas 116-122 | Apagar comentários |
| 10 | P2 | `prisma/migrations` com nomes `init_postgres` apesar de provider MySQL; `prisma/dev.db` versionado | `prisma/` | Revisar migrações; tirar `dev.db` do git se não for fixture |
| 11 | P2 | Docs `doc_bear_bot_*/README.md` extensos (300–620 linhas) | `wc -l` | Dividir por tópico, manter README curto com links |
| 13 | P2 | Agente recorrente para caça de doc obsoleto e atualização de `QUALITY_SCORE.md` | — | `/loop` ou rotina agendada rodando `docsHarness` + revisão |
| 14 | P2 | Integração Gemini foi removida e será **reintroduzida de forma planejada** (adapter `GeminiLlmProvider` via REST, sem SDK) pela IA híbrida; nova dependência `zod` | [plano IA híbrida](active/2026-11-22-bear-bot-ia-hibrida.md) | Ao entregar a Fase 3, tirar Gemini da lista "Removidos" do `CLAUDE.md`/`ARCHITECTURE.md` |
| 15 | P2 | `api/modules/route.ts` lê o token admin da query string (`?token=`) e instancia `new PrismaClient()` em vez do singleton `src/lib/prisma.ts` | `src/app/api/modules/route.ts` | Ler JWT de cookie/header; usar o singleton. As rotas novas da IA já seguem o padrão correto |
| 16 | P1 | IA: estado em memória do processo (sessões, breaker, rate limit, `pendingDecisions`); entradas do breaker de sessões expiradas por sweep nunca são limpas; `/decisions` pendentes perdidos no restart | `src/server/ai/` | Redis/DB se houver >1 instância; limpar breaker no sweep |
| 17 | P1 | IA: migração `add_ai_hybrid_foundation` e seed (`prisma/seed-ai.mjs`) **não verificados em MySQL real** | `prisma/migrations/` | Rodar `prisma migrate deploy` e `npm run db:seed:ai` num banco real antes de liberar |
| 18 | P2 | IA: `pendingDecisions` com `maxPerUser=1` tem bug latente (Set destacado); teto global de 50k em memória | `src/server/ai/pendingDecisions.ts` | Corrigir ao mexer no store; teste com cap 1 |
| 19 | P2 | IA: `FakeJevClient` sem guarda de modelo nem simulação de timeout | `src/server/ai/jev/FakeJevClient.ts` | Adicionar quando a Fase 2 precisar |
| 20 | P2 | IA: `PUT /api/ai/settings` com checagem+upsert não atômica; `POST /api/ai/credentials/test` sem rate limit; regex `/key/i` de segredos ampla | `src/app/api/ai/settings`, `credentials/test` | Transação/upsert condicional; aplicar rate limiter por usuário |
| 21 | P2 | IA: progresso numérico da elegibilidade do Ativo não exibido (rota é da Fase 2); `addSpent` sem checagem de dono/expiração; `persistCounters` não serializado | `AiConfigTab.tsx`, `sessionRegistry.ts` | Fase 2 (elegibilidade); revisar registry |

# Dívida técnica

Prioridade: **P0** agora · **P1** próximo ciclo · **P2** quando tocar na área. Itens pagos saem daqui (o git guarda).
Levantada em 2026-11-21 durante a reestruturação da documentação.

| # | P | Item | Evidência | Gatilho / como pagar |
|---|---|------|-----------|----------------------|
| 1 | P0 | **Tokens reais no histórico do git** (`localstorage.md`, `docs/localStorage.md`, removidos do working tree) | `git log -- localstorage.md docs/localStorage.md` | Revogar o JWT (`JWT_SECRET` novo invalida todos) e o token Deriv `activeToken`; se o repo sair da máquina, reescrever histórico (`git filter-repo`) |
| 3 | P1 | Dependências sem uso: `@tensorflow/*`, `json-rules-engine`, `@deriv/deriv-api` (nenhum import em `src/`) + regras webpack/`transpilePackages` de TensorFlow em `next.config.mjs` | `grep` em `src/` | Remover pacotes e config; checar `npm run build` |
| 6 | P2 | `SharedRule` no schema sem uso no código (rota `/api/shared-rules` não existe; `sharedRules.test.ts` órfão foi removido); doc `COMMUNITY_RULES.md` removido | `prisma/schema.prisma` | Decidir: remover modelo (migração) ou reativar feature |
| 7 | P2 | `bear-bot-ultra/` v1 em um único componente | `bearBotUltra.tsx` | Extrair engine/hook ou aposentar a v1 |
| 8 | P2 | Rate limiter e estado do BotTrader em memória | `rateLimiter.js`, `copyTradingManager.ts` | Redis/DB se houver >1 instância |
| 10 | P2 | `prisma/migrations` não reproduz o banco: SQL de PostgreSQL (`SERIAL`, `TIMESTAMP(3)`), `migration_lock.toml` diz `postgresql` com o schema em `mysql`, e faltam `Module`, `UserModule` e `SharedRule`. `prisma migrate deploy` falha; o banco real foi criado por outro caminho. `prisma/dev.db` (SQLite sem uso) saiu do git em 2026-11-30, mas segue no histórico com e-mails de usuário | `prisma/` | Com acesso ao MySQL de produção: apagar `migrations/`, gerar baseline com `prisma migrate diff --from-empty --to-schema-datamodel` e marcar como aplicada (`migrate resolve --applied`); histórico do `dev.db` junto com o item 1 |
| 11 | P2 | Docs `doc_bear_bot_*/README.md` extensos (300–620 linhas) | `wc -l` | Dividir por tópico, manter README curto com links |
| 13 | P2 | Agente recorrente para caça de doc obsoleto e atualização de `QUALITY_SCORE.md` | — | `/loop` ou rotina agendada rodando `docsHarness` + revisão |
| 41 | P2 | Laboratório: reprovação por estouro usa número absoluto (`approveMaxBusts`, padrão 2); em contratos de taxa intermediária (50%–65%) os estouros crescem com o tamanho da prova e o limite fixo reprova vantagens reais | `lifecycle.ts` (`v.busts <= cfg.approveMaxBusts`) | Quando forem operados contratos de taxa intermediária: limite por taxa (estouros ÷ ciclos) com mínimo de ciclos (D42 revisto, 2026-11-30) |

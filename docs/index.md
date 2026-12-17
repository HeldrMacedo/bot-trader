# Índice da documentação

Sistema de registro do projeto. Ponto de entrada para agentes: [../CLAUDE.md](../CLAUDE.md).
Regra: todo doc vivo em `docs/` precisa estar listado aqui (validado por `src/__tests__/docsHarness.test.ts`).

## Núcleo

| Doc | Conteúdo |
|-----|----------|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Mapa de domínios, camadas, dependências permitidas, módulos removidos |
| [GOLDEN_PRINCIPLES.md](GOLDEN_PRINCIPLES.md) | Regras mecânicas e opinativas do código |
| [QUALITY_SCORE.md](QUALITY_SCORE.md) | Nota de qualidade por domínio e lacunas |
| [RELIABILITY.md](RELIABILITY.md) | WebSocket, travas, timeouts, falhas toleradas |
| [SECURITY.md](SECURITY.md) | Segredos, autenticação, rate limit |

## Plataforma

| Doc | Conteúdo |
|-----|----------|
| [AUTH_ROUTES.md](AUTH_ROUTES.md) | JWT, middleware, rotas públicas/protegidas |
| [DERIV_OAUTH_MIGRATION.md](DERIV_OAUTH_MIGRATION.md) | OAuth PKCE, OTP, canais WebSocket da Deriv |
| `documentacao_deriv/` | Referência oficial da API Deriv (cópia; não editar à mão) |

## Bots

| Doc | Conteúdo |
|-----|----------|
| [BOTTRADER.md](BOTTRADER.md) | Copy Trader server-side |
| [doc_bear_bot_ultra/README.md](doc_bear_bot_ultra/README.md) | Bear Bot Ultra v1 |
| [doc_bear_bot_ultra/multi-mercado-execucao-manual.md](doc_bear_bot_ultra/multi-mercado-execucao-manual.md) | Multi-mercado com execução manual |
| [doc_bear_bot_ultra_2/README.md](doc_bear_bot_ultra_2/README.md) | Bear Bot Ultra 2 (referência técnica) |
| [doc_bear_bot_ultra_2/SCORE_E_SELECAO_DE_DIGITO.md](doc_bear_bot_ultra_2/SCORE_E_SELECAO_DE_DIGITO.md) | Ultra 2: Score de Oportunidade, radar e dígito automático |
| [doc_bear_bot_ultra_2/RISCO_E_EXECUCAO.md](doc_bear_bot_ultra_2/RISCO_E_EXECUCAO.md) | Ultra 2: Loss Virtual, capital, PropKeeper e travas |
| [doc_bear_bot_ultra_2/NOVA_TASK.md](doc_bear_bot_ultra_2/NOVA_TASK.md) | Spec antiga do Ranking de Padrões W/L (substituída) |
| [doc_bear_bot_ultra_2/PROPOSTA_FUNCIONALIDADES_IA.md](doc_bear_bot_ultra_2/PROPOSTA_FUNCIONALIDADES_IA.md) | Proposta de funcionalidades com IA (não implementada) |
| [doc_laboratorio_wl/README.md](doc_laboratorio_wl/README.md) | Laboratório de Padrões W/L (módulo próprio, `/laboratorio-wl`) |
| [doc_laboratorio_wl/GUIA_LABORATORIO_WL.md](doc_laboratorio_wl/GUIA_LABORATORIO_WL.md) | Guia de uso do Laboratório W/L (modos W/L e Dígitos) |
| [doc_laboratorio_wl/LABORATORIO_PADROES.md](doc_laboratorio_wl/LABORATORIO_PADROES.md) | Spec do cliente do Laboratório de Padrões W/L |
| [doc_laboratorio_wl/LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md](doc_laboratorio_wl/LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md) | Loss virtual e modo por dígitos do laboratório W/L |
| [doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md](doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md) | Spec: modo Dígitos com entradas nas 7 volatilidades (em revisão) |
| [doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md](doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md) | Revisão do laboratório W/L frente à spec (2026-12-14): achados R01–R18 |
| [doc_bear_bot_differ/README.md](doc_bear_bot_differ/README.md) | Bear Bot Differ (referência técnica) |
| [doc_bear_bot_differ/MATEMATICA.md](doc_bear_bot_differ/MATEMATICA.md) | Differ: funções estatísticas de `BearDifferMath.ts` |
| [doc_bear_bot_differ/MOTOR_E_LOGICAS.md](doc_bear_bot_differ/MOTOR_E_LOGICAS.md) | Differ: Motor 2.0, 17 lógicas e caminhos de entrada |
| [doc_bear_bot_differ/MANUAL_DO_USUARIO.md](doc_bear_bot_differ/MANUAL_DO_USUARIO.md) | Manual do usuário do Differ |

Docs ao lado do código: `src/app/(withSidebar)/bear-bot-ultra-2/` (`score_oportunidade.md`, `cronograma_de_ativacao_por_ticks.md`, `grafico_sincronia.md`, `review_report.md`) e `bottrader/` (`copy-trader-doc.md`, `MELHORIAS.md`).

## Planos e dívida

| Doc | Conteúdo |
|-----|----------|
| [exec-plans/active/README.md](exec-plans/active/README.md) | Planos ativos |
| [ordem-execucao.md](ordem-execucao.md) | Ordem das 21 tarefas dos planos de 2026-12-15 |
| [exec-plans/active/2026-11-28-laboratorio-padroes-wl.md](exec-plans/active/2026-11-28-laboratorio-padroes-wl.md) | Exec-plan do Laboratório de Padrões W/L |
| [exec-plans/active/2026-12-10-modulo-proprio-laboratorio.md](exec-plans/active/2026-12-10-modulo-proprio-laboratorio.md) | Exec-plan: laboratório W/L fora do Ultra 2, como módulo próprio |
| [exec-plans/completed/2026-12-10-loss-virtual-laboratorio-wl.md](exec-plans/completed/2026-12-10-loss-virtual-laboratorio-wl.md) | Exec-plan do loss virtual no laboratório W/L |
| [exec-plans/completed/2026-12-10-modo-digitos-laboratorio.md](exec-plans/completed/2026-12-10-modo-digitos-laboratorio.md) | Exec-plan do modo de análise por dígitos no laboratório |
| [exec-plans/active/2026-12-11-digitos-com-entradas.md](exec-plans/active/2026-12-11-digitos-com-entradas.md) | Exec-plan: modo Dígitos com entradas nas 7 volatilidades |
| [exec-plans/completed/2026-12-15-lab-execucao-real.md](exec-plans/completed/2026-12-15-lab-execucao-real.md) | Exec-plan: autorização de cada ordem REAL do laboratório (R01, R02, R04, R05, R08, R11) |
| [exec-plans/completed/2026-12-15-lab-persistencia-real.md](exec-plans/completed/2026-12-15-lab-persistencia-real.md) | Exec-plan: cada liquidação REAL contada uma vez (R03, R06, R09, R10) |
| [exec-plans/completed/2026-12-15-classico-combo-timeout.md](exec-plans/completed/2026-12-15-classico-combo-timeout.md) | Exec-plan: Combo do clássico com uma perna liquidada antes do timeout (R07) |
| [exec-plans/active/2026-12-15-lab-conformidade-homologacao.md](exec-plans/active/2026-12-15-lab-conformidade-homologacao.md) | Exec-plan: conformidade com a spec (R12–R18) e roteiro único de homologação |
| [exec-plans/completed/README.md](exec-plans/completed/README.md) | Planos e revisões concluídos |
| [exec-plans/tech-debt-tracker.md](exec-plans/tech-debt-tracker.md) | Dívida técnica priorizada |

Planos/specs gerados pelo fluxo superpowers ficam em `superpowers/specs/` e `superpowers/plans/` (nomeados por data).

## Manutenção

- Doc mudou de lugar ou foi removido: atualizar este índice e rodar `npm test`.
- Doc descreve algo que não existe mais: apagar (git guarda o histórico), não deixar "descontinuado".
- Nunca colar tokens, JWT ou dumps de `localStorage` em doc.

# Planos ativos

Um arquivo por plano: `AAAA-MM-DD-slug.md`. Cada plano tem **objetivo**, **passos** (checklist), **log de progresso** e **log de decisões**. Ao concluir, mover para [../completed/](../completed/README.md).
Mudança pequena não precisa de plano.

## Em andamento

**Próximo:** os planos da [revisão do laboratório](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md), agora só a homologação do plano de conformidade (Tarefa 8). Os de [execução REAL](../completed/2026-12-15-lab-execucao-real.md), [persistência](../completed/2026-12-15-lab-persistencia-real.md) e [Combo no timeout](../completed/2026-12-15-classico-combo-timeout.md) terminaram. Até o gate em conta virtual passar (plano de conformidade), o REAL do laboratório não deve ser usado com dinheiro.

| Plano | Estado |
|-------|--------|
| [Conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md) | Tarefas 1 a 7 (R12 a R18) concluídas em 2026-12-16 e revisadas três vezes; da Tarefa 8, o roteiro único dos gates manuais, foi feito o que não exige comprar contrato (2026-12-18); falta o que exige compra em conta virtual, os dias de modo Dígitos e o desempenho com a aba visível; decisões C1 e C2 confirmadas pelo cliente em 2026-12-18 |
| [Laboratório de Padrões W/L (Ultra 2)](2026-11-28-laboratorio-padroes-wl.md) | Fases 0–4 implementadas e conferidas tarefa por tarefa em 2026-12-17 (D56–D59); faltam só os gates com conta Deriv. A revisão de 2026-12-14 reabriu pontos dos itens 5.3, 5.4, 13, 15, 18 e 19 (planos de 2026-12-15); gates no plano de conformidade |
| [Modo Dígitos com entradas](2026-12-11-digitos-com-entradas.md) | Fases 1 e 2 implementadas (tarefas 1–10; [spec](../../doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md)); a revisão achou falhas no REAL (R02, R05) e na limpeza (R12), já corrigidas; faltam os dois gates e as respostas do cliente a DG1, DG2, DG5, DG6, DG8 e DG11 |
| [Laboratório W/L como módulo próprio](2026-12-10-modulo-proprio-laboratorio.md) | Fases 1–5 concluídas (rota `/laboratorio-wl` com REAL próprio e trava entre módulos; aba e ponte antigas removidas do Ultra 2; docs em `doc_laboratorio_wl/`); fases 2–4 feitas sobre as premissas de M1, M2, M3 e M5, ainda sem confirmação do cliente; M4 decidida. A revisão reabriu conta, stops, trava e liquidação (planos de 2026-12-15); gate no plano de conformidade |

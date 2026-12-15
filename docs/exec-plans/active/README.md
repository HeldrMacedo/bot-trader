# Planos ativos

Um arquivo por plano: `AAAA-MM-DD-slug.md`. Cada plano tem **objetivo**, **passos** (checklist), **log de progresso** e **log de decisões**. Ao concluir, mover para [../completed/](../completed/README.md).
Mudança pequena não precisa de plano.

## Em andamento

**Próximo:** os planos da [revisão do laboratório](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md), nesta ordem: execução REAL, persistência, conformidade. O do Combo é independente. Até os dois primeiros terminarem, o REAL do laboratório não deve ser usado com dinheiro.

| Plano | Estado |
|-------|--------|
| [Autorização de cada ordem REAL](2026-12-15-lab-execucao-real.md) | Não iniciado. R01, R02, R04, R05, R08 e R11 |
| [Cada liquidação REAL contada uma vez](2026-12-15-lab-persistencia-real.md) | Não iniciado; depende do anterior. R03, R06, R09, R10 e dívida 47 |
| [Combo com uma perna liquidada antes do timeout](2026-12-15-classico-combo-timeout.md) | Não iniciado; isolado no clássico. R07 |
| [Conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md) | Não iniciado; depende dos dois primeiros. R12 a R18 e o roteiro único dos gates manuais; decisões C1 e C2 em aberto com o cliente |
| [Laboratório de Padrões W/L (Ultra 2)](2026-11-28-laboratorio-padroes-wl.md) | Fases 0–4 implementadas. A revisão reabriu pontos dos itens 5.3, 5.4, 13, 15, 18 e 19 (planos de 2026-12-15); gates no plano de conformidade |
| [Loss virtual no laboratório W/L](2026-12-10-loss-virtual-laboratorio-wl.md) | Tarefas 1–6 implementadas, sem achado na revisão; falta o gate em papel (no plano de conformidade); LV1–LV7 em aberto com o cliente |
| [Modo de análise por dígitos no laboratório](2026-12-10-modo-digitos-laboratorio.md) | Substituído em parte pelo plano de 2026-12-11 (a tela deste plano não existe mais); abertas só DG1, DG2, DG5, DG6 e DG8 |
| [Modo Dígitos com entradas](2026-12-11-digitos-com-entradas.md) | Fases 1 e 2 implementadas (tarefas 1–10; [spec](../../doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md)); a revisão achou falhas no REAL (R02, R05) e na limpeza (R12); faltam os dois gates |
| [Laboratório W/L como módulo próprio](2026-12-10-modulo-proprio-laboratorio.md) | Fases 1–5 concluídas (rota `/laboratorio-wl` com REAL próprio e trava entre módulos; aba e ponte antigas removidas do Ultra 2; docs em `doc_laboratorio_wl/`); fases 2–4 feitas sobre as premissas de M1, M2, M3 e M5, ainda sem confirmação do cliente; M4 decidida. A revisão reabriu conta, stops, trava e liquidação (planos de 2026-12-15); gate no plano de conformidade |

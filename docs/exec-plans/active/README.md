# Planos ativos

Um arquivo por plano: `AAAA-MM-DD-slug.md`. Cada plano tem **objetivo**, **passos** (checklist), **log de progresso** e **log de decisões**. Ao concluir, mover para [../completed/](../completed/README.md).
Mudança pequena não precisa de plano.

## Em andamento

| Plano | Estado |
|-------|--------|
| [Laboratório de Padrões W/L (Ultra 2)](2026-11-28-laboratorio-padroes-wl.md) | Fases 0–4 implementadas; nenhuma pendência com o cliente; faltam os gates manuais (sessão demo de 1 h, papel 2 h, conferência visual) |
| [Loss virtual no laboratório W/L](2026-12-10-loss-virtual-laboratorio-wl.md) | Tarefas 1–6 implementadas; falta o gate manual em papel; decisões LV1–LV7 em aberto com o cliente |
| [Modo de análise por dígitos no laboratório](2026-12-10-modo-digitos-laboratorio.md) | Tarefas 1–6 implementadas; falta o gate manual; decisões DG1–DG10 em aberto com o cliente |
| [Laboratório W/L como módulo próprio](2026-12-10-modulo-proprio-laboratorio.md) | Fases 1–5 concluídas (rota `/laboratorio-wl` com REAL próprio e trava entre módulos; aba e ponte antigas removidas do Ultra 2; docs em `doc_laboratorio_wl/`); falta o gate em conta demo; M4 decidida (manter as correções do clássico); fases 2–4 esperam M1, M2, M3 e M5 |

## Pendências avulsas

- Differ: bloco "Testes antes de operar" — checkbox que habilita *Liberar real após (ops)* e *Com acerto simulado ≥ %*; no modo Manual o botão "Entrar no alvo recomendado" só libera ao atingir o critério. Verificar no código/testes (`bearDifferPreTradeGate*.test`) se já foi entregue; se sim, remover daqui. (Origem: antigo `TASKS.md`.)

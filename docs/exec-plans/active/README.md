# Planos ativos

Um arquivo por plano: `AAAA-MM-DD-slug.md`. Cada plano tem **objetivo**, **passos** (checklist), **log de progresso** e **log de decisões**. Ao concluir, mover para [../completed/](../completed/README.md).
Mudança pequena não precisa de plano.

## Em andamento

| Plano | Estado |
|-------|--------|
| [Laboratório de Padrões W/L (Ultra 2)](2026-11-28-laboratorio-padroes-wl.md) | Spec em [LABORATORIO_PADROES.md](../../doc_bear_bot_ultra_2/LABORATORIO_PADROES.md); decisões D1–D25 fechadas, 5 pendências com o cliente; execução não iniciada |

## Pendências avulsas

- Differ: bloco "Testes antes de operar" — checkbox que habilita *Liberar real após (ops)* e *Com acerto simulado ≥ %*; no modo Manual o botão "Entrar no alvo recomendado" só libera ao atingir o critério. Verificar no código/testes (`bearDifferPreTradeGate*.test`) se já foi entregue; se sim, remover daqui. (Origem: antigo `TASKS.md`.)

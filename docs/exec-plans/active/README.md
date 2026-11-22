# Planos ativos

Um arquivo por plano: `AAAA-MM-DD-slug.md`. Cada plano tem **objetivo**, **passos** (checklist), **log de progresso** e **log de decisões**. Ao concluir, mover para [../completed/](../completed/README.md).
Mudança pequena não precisa de plano.

## Em andamento

| Plano | Estado |
|-------|--------|
| [Ranking de Padrões W/L (Ultra 2)](../../superpowers/plans/2026-11-14-ranking-padroes-wl.md) | Spec em [NOVA_TASK.md](../../doc_bear_bot_ultra_2/NOVA_TASK.md); plano escrito, execução não iniciada |
| [IA Híbrida Jev + LLM (Ultra 2)](2026-11-22-bear-bot-ia-hibrida.md) | Arquitetura em [ARQUITETURA_IA.md](../../doc_bear_bot_ultra_2/ARQUITETURA_IA.md); 4 fases, execução não iniciada |

## Pendências avulsas

- Differ: bloco "Testes antes de operar" — checkbox que habilita *Liberar real após (ops)* e *Com acerto simulado ≥ %*; no modo Manual o botão "Entrar no alvo recomendado" só libera ao atingir o critério. Verificar no código/testes (`bearDifferPreTradeGate*.test`) se já foi entregue; se sim, remover daqui. (Origem: antigo `TASKS.md`.)

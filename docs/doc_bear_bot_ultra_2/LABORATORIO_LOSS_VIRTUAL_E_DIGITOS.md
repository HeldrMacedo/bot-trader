# Laboratório W/L — loss virtual e modo de análise por dígitos

Extensões do [Laboratório de Padrões W/L](README.md#laboratório-de-padrões-wl-em-desenvolvimento) entregues em 2026-12-10. Planos e decisões em aberto com o cliente:
- [loss virtual](../exec-plans/active/2026-12-10-loss-virtual-laboratorio-wl.md) (LV1–LV7);
- [modo por dígitos](../exec-plans/active/2026-12-10-modo-digitos-laboratorio.md) (DG1–DG10).

## Loss virtual por padrão (`patternLab/virtualLoss.ts`)

Antes de abrir um ciclo, o padrão precisa acumular N losses virtuais. Um loss virtual é uma formação do padrão sem entrada (porta fechada) cujo tick seguinte dá LOSS. As regras são as do Loss Virtual do clássico: consecutivo (win zera) ou acumulado (losses nas últimas `vlWindow` formações). O contador é por volatilidade × contrato × padrão, então R_100 e R_75 nunca se misturam. "Depois de entrar": **Voltar a analisar** zera o contador quando o ciclo abre; **Continuar operando** mantém a porta aberta até um estouro. O gale nunca é bloqueado. Vale no manual e no automático, em papel e REAL. A seção "Loss virtual" fica no painel Execução, o card mostra "Loss virtual X/N" e o CSV ganhou a coluna `loss_virtual`. Desligado (padrão), nada muda. Validação sombra, SPRT e ranking não são afetados. Os contadores não são gravados.

## Modo de análise por dígitos (`services/digitLab/`)

O seletor **W/L | Dígitos** no topo do laboratório troca só a tela; a coleta, a validação e o operador W/L continuam rodando. O modo testa as 1.000 sequências de 3 dígitos crus × contratos ativos no histórico do laboratório. Ciclo: entrada no tick seguinte à sequência; se perder, uma recuperação no tick depois (stake × `digitRecoveryMult`). Dois losses = loss duplo. Mostra:

- assertividade por ciclo, Wilson e lucro simulado ($1 de entrada, payout real ou fixo);
- consistência em três períodos cronológicos iguais (Descoberta, Seleção, Validação): a ordem é a da Seleção e a Validação, fora da amostra, é o resultado decisivo, com as etiquetas "consistente" e "caiu na validação";
- aviso de amostra: com 20 mil ticks, cada sequência tem perto de 20 ciclos.

Só analisa: não opera. Recalcula a cada `digitRecalcEvery` ticks ao vivo, na carga do histórico, no LIMPAR, quando o payout aparece ou some, e no botão "Analisar agora".

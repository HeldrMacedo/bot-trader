# Laboratório W/L — loss virtual e modo de análise por dígitos

Referência técnica das duas extensões do [Laboratório de Padrões W/L](README.md), entregues em 2026-12-10. Para o uso na tela, veja o [guia](GUIA_LABORATORIO_WL.md) (seções 4.4 e 5). Pendências em aberto:
- [loss virtual](../exec-plans/active/2026-12-10-loss-virtual-laboratorio-wl.md) (LV1–LV7) e gate manual em papel;
- [modo por dígitos](../exec-plans/active/2026-12-10-modo-digitos-laboratorio.md) (DG1–DG10) e gate manual.

## Loss virtual por padrão (`patternLab/virtualLoss.ts`)

Antes de abrir um ciclo, o padrão precisa acumular N losses virtuais. Só existe no **nível 0** do gale: com a porta fechada, a formação vira formação virtual, sem entrada. O tick seguinte decide: W conta como win virtual, L como loss virtual.

| Config | Padrão | Significado |
|--------|--------|-------------|
| `vlOn` | desligado | liga a regra. Desligado, nada muda |
| `vlMode` | `consec` | `consec`: loss soma e win zera. `accum`: conta os losses das últimas `vlWindow` formações |
| `vlQty` (N) | 3 | a porta abre com contagem ≥ N |
| `vlWindow` | 10 | janela do acumulado (nunca menor que N) |
| `vlAfter` | `analyze` | `analyze`: abrir o ciclo zera o contador (exige N de novo). `recover`: a porta fica aberta até um estouro |

- O contador é por volatilidade × contrato × padrão. R_100 e R_75 nunca se misturam.
- Mudar `vlOn`, `vlMode`, `vlQty` ou `vlWindow` zera todos os contadores. Mudar só `vlAfter` não.
- O gale nunca é bloqueado pela porta.
- Vale no manual e no automático, em papel e REAL. Não afeta a validação sombra, o SPRT nem o ranking.
- Os contadores não são gravados: recarregar a página zera. O card mostra `Loss virtual X/N`, e o CSV tem a coluna `loss_virtual`.

## Modo de análise por dígitos (`services/digitLab/`)

O seletor **W/L | Dígitos** no topo troca só a tela. A coleta, a validação e o operador W/L continuam rodando. **O modo não opera**: não envia ordem, não abre entrada no papel e não grava nada. É um filtro de ideias.

### Parâmetros

| Campo | Padrão | Faixa | Função |
|-------|--------|-------|--------|
| `digitMinCycles` | 10 | 1–1000 | ciclos mínimos no histórico inteiro para entrar no ranking |
| `digitRecalcEvery` | 200 | 50–5000 | recálculo a cada N ticks novos |
| `digitRecoveryMult` | 2,1 | 1–10 | stake da recuperação = $1 × este valor |
| `digitPayout` | `null` (real) | 0–5 | lucro líquido fixo por $1; na tela é digitado em % (95 = 0,95). `null`/0 usa o payout real de cada contrato |
| `z` | 1,96 | 1–3 | z do limite de Wilson (o mesmo do modo W/L) |

### Varredura de um ciclo (`scan.ts`)

Para cada contrato ativo (`activeContractKeys`: os habilitados e válidos, mais `differ:0..9` se "Differ: testar todos" estiver ligado) e cada sequência de 3 dígitos `000`–`999`:

1. A sequência fecha no tick `t` (os dígitos `t-2`, `t-1`, `t`).
2. **Entrada** de $1 no tick `t+1`: se o dígito de `t+1` ganha o contrato, é **win direto**.
3. Se perde, **recuperação** no tick `t+2` com stake `digitRecoveryMult`: se ganha, é **recuperado**; se perde, é **loss duplo**.
4. Sobreposição: enquanto um ciclo da mesma sequência × contrato está aberto (até `t+1` ou `t+2`), a sequência não abre outro ciclo naquele contrato. Outras sequências e outros contratos não são afetados.
5. Ciclo cujo tick de recuperação cairia depois do fim do trecho não conta.

Lucro simulado, por ciclo, com payout `p` por $1 e multiplicador `m`:

- win direto: `+p`
- recuperado: `m × p − 1`
- loss duplo: `−(1 + m)`

Com payout `null` o lucro fica `null` e a sequência não é ranqueada. Por sequência × contrato são guardados ciclos, win direto, recuperações, loss duplos, assertividade (`(direto + recuperado) ÷ ciclos`) e limite de Wilson.

### Três períodos e ranking (`periods.ts`)

- O histórico é cortado em três trechos cronológicos de mesmo tamanho: **Descoberta**, **Seleção** e **Validação** (o resto vai para o último). Cada trecho é varrido em separado; um ciclo não atravessa a fronteira.
- Entra no ranking quem tem `digitMinCycles` ciclos no histórico inteiro, lucro não nulo e **lucro > 0 na Descoberta**.
- A ordem é o **lucro na Seleção**.
- Etiquetas: **consistente** = lucro > 0 nos três períodos. **caiu na validação** = lucro > 0 na Seleção e < 0 na Validação.

### Tela (`digits/DigitModePanel.tsx`, `DigitLabAnalyzer.ts`)

- **Cards de destaque:** até 4 sequências com Validação > 0, com assertividade por ciclo, ciclos, limite de Wilson, lucro do histórico inteiro e lucro da Validação.
- **Tabela "Outros padrões lucrativos na amostra":** até 10 sequências com Seleção > 0 que não estão nos cards.
- **Consistência financeira:** barras de lucro dos três períodos para os 5 primeiros.
- **Aviso de amostra:** número de ticks e ciclos esperados por sequência (≈ ticks ÷ 1000).
- **Rodapé:** base da simulação (US$ 1, multiplicador e payout usado).
- Sem payout dos contratos aparece o motivo `Sem payout dos contratos: conecte a conta ou fixe um payout`.

### Quando recalcula

Cache por volatilidade. Recalcula quando:
- passaram `digitRecalcEvery` ticks desde o último cálculo;
- o histórico foi recarregado ou limpo (o tamanho muda mais do que o número de ticks ao vivo);
- o payout real apareceu ou sumiu (a oscilação normal da cotação não recalcula);
- mudou algum parâmetro acima ou os contratos ativos;
- o botão **Analisar agora** é usado (força o cálculo).

### Cuidado com a amostra

Cada sequência aparece cerca de uma vez a cada 1.000 ticks. Com 20.000 ticks, são uns 20 ciclos por sequência. Com 1.000 sequências × vários contratos, dezenas vão parecer lucrativas por sorte. O que vale é a Validação e a etiqueta **consistente**. Para provar uma ideia, cadastre-a como padrão manual com "validar" no modo W/L.

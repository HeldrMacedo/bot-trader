# Laboratório W/L — loss virtual e modo de análise por dígitos

Referência técnica das duas extensões do [Laboratório de Padrões W/L](README.md), entregues em 2026-12-10. Para o uso na tela, veja o [guia](GUIA_LABORATORIO_WL.md) (seções 4.4 e 5). Pendências em aberto:
- [loss virtual](../exec-plans/active/2026-12-10-loss-virtual-laboratorio-wl.md) (LV1–LV7) e gate manual em papel;
- [modo por dígitos](../exec-plans/active/2026-12-10-modo-digitos-laboratorio.md) (DG1–DG10) e gate manual;
- [dígitos com entradas](../exec-plans/active/2026-12-11-digitos-com-entradas.md) ([spec](SPEC_DIGITOS_COM_ENTRADAS.md)): fases 1 (papel) e 2 (REAL para sequência APROVADA) implementadas; faltam os gates manuais (papel e conta virtual da Deriv).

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

A análise roda nas 7 volatilidades, nos dois modos. O seletor **W/L | Dígitos** escolhe a família que opera (spec D5): a troca é recusada com ciclo de gale aberto. As sequências indicadas entram no livro de padrões com origem `digitos`, passam pela validação sombra e operam em papel e, no REAL, só quando APROVADAS com margem validada > 0, sem a confirmação que o W/L tem para padrão sem validação (fase 2; recusa: `Sequência de dígito no REAL só quando APROVADA com margem validada positiva.`). Especificação: [SPEC_DIGITOS_COM_ENTRADAS.md](SPEC_DIGITOS_COM_ENTRADAS.md).

### Parâmetros

| Campo | Padrão | Faixa | Função |
|-------|--------|-------|--------|
| `digitMinCycles` | 10 | 1–1000 | ciclos mínimos no histórico inteiro para entrar no ranking |
| `digitRecalcEvery` | 200 | 50–5000 | recálculo a cada N ticks novos |
| `digitMaxActive` | 40 | 1–400 | máximo de padrões de dígito ativos no livro (candidato, em prova, aprovado, em queda) |
| `digitPayout` | `null` (real) | 0–5 | lucro líquido fixo por $1; na tela é digitado em % (95 = 0,95). `null`/0 usa o payout real de cada contrato |
| `z` | 1,96 | 1–3 | z do limite de Wilson (o mesmo do modo W/L) |

O gale da simulação e das entradas é o do laboratório: `galeMult` e `maxGales`.

### Varredura com o gale (`scan.ts`)

Para cada contrato ativo (`activeContractKeys`: os habilitados e válidos, mais `differ:0..9` se "Differ: testar todos" estiver ligado) e cada sequência de 3 dígitos `000`–`999`:

1. A sequência forma no tick `i` (os dígitos `i-2`, `i-1`, `i`). A entrada sai nessa formação com stake `galeMult^nível` (base $1); o resultado é o dígito de `i+1`.
2. WIN fecha o ciclo. LOSS sobe um nível e espera a próxima formação da sequência. LOSS no nível `maxGales` é **estouro** e fecha o ciclo.
3. Depois do resultado, a sequência só dispara de novo com 3 ticks novos (formação em `i ≥ resultado + 3`), a mesma regra do operador.
4. Ciclo aberto no fim do trecho não conta.

Lucro do ciclo com payout `p`: `p × (stakes dos WIN) − (stakes dos LOSS)`. Com payout `null` o lucro fica `null` e a sequência não é ranqueada. Por sequência × contrato são guardados ciclos, entradas, wins, estouros, assertividade (`wins ÷ entradas`) e limite de Wilson sobre as entradas. Custo O(ticks × contratos).

### Três períodos e ranking (`periods.ts`)

- O histórico é cortado em três trechos cronológicos de mesmo tamanho: **Descoberta**, **Seleção** e **Validação** (o resto vai para o último). Cada trecho é varrido em separado; um ciclo não atravessa a fronteira.
- Entra no ranking quem tem `digitMinCycles` ciclos no histórico inteiro, lucro não nulo e **lucro > 0 na Descoberta**.
- A ordem é o **lucro na Seleção**.
- Etiquetas: **consistente** = lucro > 0 nos três períodos. **caiu na validação** = lucro > 0 na Seleção e < 0 na Validação.

### Indicação (`nominate.ts`) e entradas

- A cada recálculo de uma volatilidade, até 4 sequências **consistentes**, com `digitMinCycles` ciclos no histórico inteiro e fora do livro, entram como CANDIDATO (`PatternBook.addDigit`, corte = tick atual), na ordem do lucro na Seleção e dentro da cota `digitMaxActive`.
- Com payout fixo nada é indicado.
- Padrões de dígito não contam no `maxActivePatterns` da descoberta W/L, não aparecem nos Validados do card W/L e não entram na exportação JSON.
- A validação sombra e o operador do papel reconhecem a formação pela função `formsNow` (`patternLab/patternKind.ts`). Loss virtual, pausa por volatilidade, stops e automático valem igual ao W/L.

### Tela (`digits/DigitToolbar.tsx`, `digits/DigitPatternTable.tsx`)

- **Barra do modo:** ciclos mínimos, recálculo, payout fixo, cota de dígitos, **Analisar agora** (as 7 volatilidades) e o aviso de histórico curto (`neededTicks = digitMinCycles × 1300`).
- **Card de cada volatilidade:** tabela dos padrões de dígito do livro (ação, contrato, sequência, status, ciclos, lucro D/S/V, validação, loss virtual, resultado papel) ou o motivo de não haver nenhum.

### Quando recalcula

Cache por volatilidade. Recalcula quando:
- passaram `digitRecalcEvery` ticks desde o último cálculo;
- o histórico foi recarregado ou limpo (o tamanho muda mais do que o número de ticks ao vivo);
- o payout real apareceu ou sumiu (a oscilação normal da cotação não recalcula);
- mudou algum parâmetro acima ou os contratos ativos;
- o botão **Analisar agora** é usado (força o cálculo).

### Onde o cálculo roda (`digitRunner.ts`, `digit.worker.ts`)

Na página, o recálculo vai para um Web Worker (um para as 7 volatilidades): o tick só envia o job e o ranking e as indicações chegam depois. Cada volatilidade tem no máximo um job em andamento; enquanto ele não volta, "Analisar agora" não pede outro para ela. Resultado que chega depois de um LIMPAR ou de uma mudança de parâmetro é descartado, e o próximo tick pede de novo. Se o worker falhar (erro ou 60 s sem resposta), ele é desligado e o cálculo passa a rodar na thread principal (~138 ms por volatilidade com 20.000 ticks e 19 contratos). O engine recebe o runner por injeção (`LabDeps.digitCompute`); sem ele (testes) o cálculo é síncrono dentro do tick.

### Cuidado com a amostra

Cada sequência aparece cerca de uma vez a cada 1.000 ticks. Com 20.000 ticks, são uns 15 ciclos de gale por sequência. Com 1.000 sequências × vários contratos, dezenas vão parecer lucrativas por sorte. O ranking só indica candidatos; quem prova é a validação sombra (SPRT com ticks depois do corte), que leva horas ou dias para uma sequência de dígitos.

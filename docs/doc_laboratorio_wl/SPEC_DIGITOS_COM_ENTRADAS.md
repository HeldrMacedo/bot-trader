# Spec — modo Dígitos com entradas (Laboratório W/L)

Data: 2026-12-11. Estado: fases 1 e 2 implementadas ([plano](../exec-plans/active/2026-12-11-digitos-com-entradas.md)); gate em papel e gate na conta virtual da Deriv pendentes. A fase 2 foi implementada antes do gate em papel, a pedido do usuário (2026-12-12).
Plano de execução (a escrever): `docs/exec-plans/active/2026-12-11-digitos-com-entradas.md`.
Contexto do modo atual: [LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md](LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md) e [guia](GUIA_LABORATORIO_WL.md), seções 4 e 5.

## 1. Objetivo

Hoje o modo Dígitos só analisa: testa as 1.000 sequências de 3 dígitos (`000`–`999`) × contratos ativos de **uma** volatilidade e não abre entradas.

Depois desta mudança:

- a análise roda nas **7 volatilidades** (R_100, R_75, R_50, R_25, R_10, RDBEAR, RDBULL);
- as sequências que passam no critério viram **padrões do livro** e passam pela mesma validação fora da amostra (SPRT) do modo W/L;
- os cards por volatilidade mostram os padrões de dígito quando o modo Dígitos está ativo;
- padrões de dígito abrem entradas com o mesmo modelo do W/L: entrada no tick da formação, resultado no tick seguinte, stake seguindo o gale do laboratório.

Sucesso da fase 1: o modo Dígitos opera em papel, nas 7 volatilidades, sem nenhum padrão de dígito entrar sem validação, e o resultado pode ser comparado com o grupo de controle.

## 2. Premissas e limites conhecidos

- **Os índices sintéticos são gerados por RNG.** O próximo dígito não depende dos três anteriores; nenhuma sequência deve ter vantagem real. O recurso é um experimento, e a validação para frente é a proteção do dinheiro.
- **Frequência.** Uma sequência de 3 dígitos se forma cerca de uma vez a cada 1.000 ticks. Com 1–2 s por tick, isso é uma formação a cada 17–33 minutos por sequência e volatilidade.
- **Amostra.** Com 20.000 ticks (máximo de `historyMax`), cada sequência tem perto de 15 ciclos de gale no histórico inteiro. Com o padrão de 5.000, perto de 4.
- **Tempo de aprovação.** O SPRT precisa de dezenas de entradas: aprovar uma sequência leva de horas a dias. É consequência da sequência de 3 dígitos, não do desenho.
- **Ciclos longos.** Com o gale do W/L, um ciclo com 3 gales pode levar 4 formações (≈ 4.000 ticks). Nesse tempo o operador fica preso ao ciclo e nenhum outro padrão entra.
- **Aprovações falsas.** Com N candidatos sem vantagem real em validação, o número esperado de aprovações falsas é cerca de α × N (α = `sprtAlpha`). Por isso a indicação é restrita (seção 4.3).

## 3. Decisões

| # | Decisão |
|---|---------|
| D1 | Padrão de dígito só opera depois da **mesma validação sombra do W/L** (SPRT sobre ticks depois do ponto de corte). O ranking só indica candidatos. |
| D2 | O ciclo usa o **gale do W/L**: depois de um loss, a próxima entrada espera a sequência se formar de novo, até `maxGales`. O ranking simula o mesmo gale. `digitRecoveryMult` deixa de existir. |
| D3 | A janela analisada é o **histórico inteiro** guardado (`historyMax`). "Ciclos mínimos" é o filtro do ranking e define o histórico necessário mostrado na tela. "Recalcular a cada N" é a frequência do ranking e da indicação. |
| D4 | Indicação: sequência **consistente** (lucro > 0 nos três períodos), com pelo menos "Ciclos mínimos" ciclos completos no histórico inteiro, calculada com o **payout real**; até **4 por volatilidade**, pela ordem do lucro na Seleção. |
| D5 | **Um modo opera por vez.** O seletor W/L \| Dígitos escolhe qual família pode abrir entradas; a troca só vale sem ciclo aberto. Análise e validação das duas famílias rodam sempre. |
| D6 | **Loss virtual** vale para padrões de dígito com as mesmas regras do W/L (contador por volatilidade × contrato × sequência). |
| D7 | O painel `DigitModePanel` é **removido**; os períodos vão para o card da volatilidade. |
| D8 | **Fase 1 só papel.** Fase 2 libera o REAL para padrão de dígito APROVADO com margem validada > 0. O REAL usa a conta escolhida na página: conta virtual da Deriv → entrada na virtual; conta real → entrada na real. Não há ordem obrigatória entre elas. |

Decisões do plano de 2026-12-10 substituídas por este spec: **DG3** (recuperação no tick seguinte), **DG4** (`digitRecoveryMult`) e **DG7** (cards "interessantes" e tabela "outros").

## 4. Simulação e indicação

### 4.1 Simulação de uma sequência × contrato num trecho (`digitLab/scan.ts`)

1. A sequência `s` se forma no tick `t` quando os dígitos de `t-2`, `t-1` e `t` são `s`.
2. A entrada sai na formação `t`; o resultado é o dígito de `t+1` (W se ganha o contrato, L se perde).
3. Depois de um resultado (tick `t+1`), a sequência só pode disparar de novo depois de 3 ticks novos — a mesma regra do operador (`sinceEntry ≥ L`, L = 3).
4. Gale: stake do nível `k` = 1 × `galeMult^k`. W encerra o ciclo. L no nível `maxGales` é **estouro** e também encerra o ciclo. L abaixo disso sobe um nível e espera a próxima formação.
5. Ciclo ainda aberto no fim do trecho não conta.
6. Lucro de uma entrada: W = stake × payout; L = −stake. Lucro do ciclo = soma das entradas.
7. `galeMult` e `maxGales` são os da config do laboratório no momento do recálculo.

Guardado por sequência × contrato: `cycles` (completos), `entries`, `wins`, `busts`, `profit` (null sem payout), `accuracy` = wins ÷ entries e `wilson` (limite inferior de Wilson sobre as entradas, com o `z` do laboratório).

Custo: O(ticks × contratos) por trecho, como hoje.

### 4.2 Três períodos (`digitLab/periods.ts`)

Como hoje: o histórico é cortado em Descoberta, Seleção e Validação, de mesmo tamanho (a sobra vai para a última); cada período é simulado em separado; ciclo não atravessa fronteira. Com o gale, cada fronteira perde mais ou menos um ciclo por sequência.

### 4.3 Indicação (`digitLab/nominate.ts`, novo, puro)

Entrada: as linhas do ranking de uma volatilidade, o livro e a cota. Saída: as sequências a adicionar.

- Elegível: `cycles` do histórico inteiro ≥ `digitMinCycles`, lucro > 0 na Descoberta, na Seleção e na Validação, payout real (não fixo).
- Ordem: lucro na Seleção, decrescente. Indica no máximo 4 por volatilidade por recálculo.
- Sequência × contrato que já está no livro (em qualquer status, inclusive descartado) não é indicada de novo. É a regra do `PatternBook.ingest` para o W/L gerado: só volta depois de removida ou do LIMPAR.
- **Cota:** no máximo `digitMaxActive` (padrão 40, faixa 1–400) padrões de dígito em CANDIDATO, EM PROVA, APROVADO ou EM QUEDA. Com a cota cheia, nada entra e nada é removido para abrir espaço.
- **Payout fixo** (`digitPayout` ≠ null): o ranking é calculado e mostrado com o payout fixo, mas a indicação fica desligada.
- **Ponto de corte** do padrão indicado: o tick do recálculo. Só ticks posteriores contam na validação.

### 4.4 Quando recalcula

Por volatilidade, como o `DigitLabAnalyzer` atual: a cada `digitRecalcEvery` ticks dela, na carga do histórico, no LIMPAR, quando o payout real aparece ou some, quando muda um parâmetro (contratos ativos, `digitMinCycles`, `digitRecalcEvery`, `digitPayout`, `galeMult`, `maxGales`, `z`) e no botão "Analisar agora". O analisador passa do hook para o engine e cobre as 7 volatilidades, com recálculos independentes.

## 5. Operação

### 5.1 Formato do padrão (`patternLab/patternKind.ts`, novo, puro)

- Padrão W/L: `W`/`L`, de 4 a 8. Padrão de dígitos: exatamente 3 dígitos (`/^\d{3}$/`).
- `formsNow(pattern, wlTail, digitTail)`: diz se o padrão se formou no último tick, comparando com os W/L recentes (padrão W/L) ou com os dígitos recentes (padrão de dígitos).
- `patternFamily(pattern)`: `'wl'` ou `'digits'`.

### 5.2 Operador (`decision.ts`)

- `checkSel` aceita os dois formatos.
- Guarda também os últimos 8 dígitos do sym selecionado, preenchidos em `select` e `prime`.
- `tryOpen` usa `formsNow`. A regra de 3 (ou L) ticks novos, o gale, a liquidação, a loss virtual e o caminho do REAL não mudam.

### 5.3 Validação sombra (`validation.ts`)

- O estado por padrão guarda também os últimos dígitos pós-corte; `tryOpen` usa `formsNow`.
- O resto não muda: entrada Bernoulli de $1 com gale, SPRT, ponto de corte, descarte por falta de payout na liquidação e queda do estado com contrato desativado.

### 5.4 Engine (`PatternLabEngine`)

- **Troca de modo:** novo `requestAnalysisMode(mode)`. Com entrada aberta ou gale > 0 recusa com "Ciclo em andamento: termine o gale antes de trocar de modo." O seletor da tela usa esse método em vez de `updateConfig`.
- **Automático:** `autoCandidates` só inclui padrões da família do modo ativo.
- **Manual:** `selectManual` recusa padrão da outra família ("Padrão de dígito: troque para o modo Dígitos." / "Padrão W/L: troque para o modo W/L.").
- **REAL na fase 1 (substituído pela fase 2, implementada):** `requestMode('REAL')` é recusado com o modo Dígitos ativo, e `requestAnalysisMode('digits')` é recusado com o REAL ligado: "Padrões de dígito operam só em papel nesta versão." Na fase 2 as duas recusas saem e padrão de dígito opera no REAL só em APROVADO com margem validada > 0, no automático e no manual. A confirmação que hoje deixa o manual operar um padrão W/L sem validação **não vale** para padrão de dígito (D8).
- **Ciclo preso:** `abandonStaleCycle` sem mudança (padrão em gale fora do status aceito encerra o ciclo).
- **Sem mudança:** loss virtual (o id `sym|key|pattern` já serve), pausa por volatilidade, stops, grupo de controle, ledger e CSV, executor do REAL próprio, trava entre módulos.
- **Descoberta W/L:** não é afetada. `activeCount` e `makeRoom` do livro só consideram `origin === 'gerado'`; a cota de dígitos é contada à parte.

### 5.5 Livro e persistência (`lifecycle.ts`, `types.ts`, `contracts.ts`)

- `PatternOrigin` ganha `'digitos'`. O padrão de dígito entra por um método do livro análogo a `addManual`, com essa origem.
- A restauração mantém `'digitos'` (hoje qualquer origem que não seja `manual` vira `gerado`).
- `LabConfig`: sai `digitRecoveryMult`; entra `digitMaxActive` (40, faixa 1–400). Config salva com o campo antigo carrega sem erro e o ignora.
- `analysisMode` já é gravado.

## 6. Tela

Base: o layout atual de `VolatilityCard.tsx` e `PatternLabPanel.tsx`, incluindo as mudanças de layout do usuário ainda não commitadas (coluna Ação na frente, cards em duas colunas), que precisam ser commitadas antes da implementação.

- **Seletor W/L | Dígitos:** chama `requestAnalysisMode`; recusa aparece no lugar das mensagens de operação.
- **Topo dos cards no modo Dígitos:**
  - botão **Analisar agora** (força o recálculo das 7);
  - aviso de histórico curto quando o histórico for menor que o necessário para `digitMinCycles` (ex.: "R_100: 5.000 ticks; para 10 ciclos por sequência são precisos cerca de 13.000");
  - aviso "payout fixo: indicação desligada" com `digitPayout` ≠ null.
- **Card da volatilidade no modo Dígitos:** cabeçalho e linhas de contrato como hoje; tabela com os padrões de dígito do livro dessa volatilidade (CANDIDATO, EM PROVA, APROVADO, EM QUEDA), ordenados por status e lucro na Seleção. Colunas: Ação (Operar em papel / ● operando), Contrato, Sequência (● quando os 2 últimos dígitos batem com o começo dela), Status, Ciclos, Lucro D / S / V (do último ranking), Validação (entradas e assertividade pós-corte), Loss virtual X/N (se ligado), Resultado papel.
- **Card sem padrões de dígito:** uma frase com o motivo (histórico curto, nenhuma sequência consistente ou cota cheia).
- **Configurações:** sai "Multiplicador da recuperação"; ficam "Ciclos mínimos", "Recalcular a cada (ticks)" e "Payout fixo %"; entra "Máx. padrões de dígito no livro".
- **Removido:** `digits/DigitModePanel.tsx` e os testes só dele.
- **Log e CSV:** sem coluna nova; `587` se distingue de `WWL`.
- **Ajuda (`LAB_HINTS`):** Sequência, Lucro D/S/V e a cota.

## 7. Testes (TDD)

| Alvo | O que provar |
|------|--------------|
| `patternKind` | formação W/L e de dígitos; formatos inválidos recusados |
| `scan` | win no nível 0; loss e win na formação seguinte; estouro em `maxGales`; intervalo de 3 ticks; ciclo incompleto fora; lucro com `galeMult` |
| `nominate` | só consistentes com ciclos mínimos; payout fixo não indica; máximo 4; não reindica o que está no livro; cota |
| Validação | padrão de dígito só conta depois do corte; gale e SPRT aprovam com dígitos montados |
| Operador | `587` em papel: formação, entrada, liquidação; gale espera a nova formação; testes W/L atuais sem alteração |
| Engine | recusas (troca de modo com ciclo, família errada, REAL com Dígitos na fase 1); automático filtrado; origem `digitos` restaurada; config antiga com `digitRecoveryMult` carrega; loss virtual com sequência |
| Tela | linhas de dígito, botões e avisos no card; `DigitModePanel` ausente |
| Desempenho | recálculo de uma volatilidade com 20.000 ticks × 19 contratos dentro de um limite folgado (os testes de tempo atuais já oscilam com a máquina carregada) |

`architectureGuard.test.ts` continua passando sem mudança. `BearBot2Engine` não é tocado.

## 8. Fases e gates

- **Fase 1 — papel:** seções 4 a 6 com os testes da seção 7. Gate manual do usuário: alguns dias em papel com o modo Dígitos, comparando o resultado dos padrões de dígito com o grupo de controle.
- **Fase 2 — REAL:** saem as recusas da seção 5.4, com testes. Gate (teste de aceite, não regra do produto): uma sessão com a conta virtual da Deriv.
- **Documentação no mesmo PR:** guia (seções 4 e 5), `LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md`, README do módulo; no plano de 2026-12-10, marcar DG3, DG4 e DG7 como substituídas por este spec. O plano vai para `completed/` depois dos gates.

## 9. Fora do escopo

Sequências de 2 ou 4 dígitos; Web Worker para a análise de dígitos (o custo medido não pede); coluna nova no CSV; dois modos operando ao mesmo tempo.

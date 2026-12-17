# Loss virtual no Laboratório de Padrões W/L (Bear Bot Ultra 2) — Exec-plan

> **Para agentes:** usar superpowers:subagent-driven-development ou superpowers:executing-plans, uma tarefa por vez. Passos com checkbox (`- [x]`). **TDD sempre:** escrever o teste, ver o teste falhar, depois implementar.
> Antes de ler arquivos crus, rodar `graphify query "<pergunta>"` (regra do projeto).
> Pedido original: "laboratório WS"; no código e nas docs o módulo se chama **Laboratório de Padrões W/L** (`src/app/services/patternLab/`).

**Objetivo:** antes de entrar num padrão, o laboratório espera que esse padrão acumule N losses virtuais. A contagem segue as mesmas regras do Loss Virtual do bot clássico (consecutivo ou acumulado). Cada volatilidade tem o próprio contador.

**Estado:** concluído em 2026-12-17. As respostas do cliente a LV1–LV10 continuam em aberto: o código segue as premissas da tabela no fim.

> **2026-12-15:** a [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md) não achou defeito neste recurso. Dois ajustes de contexto: o laboratório saiu do Ultra 2 para `/laboratorio-wl`, e a ponte da Tarefa 5 (`labExecutionBridge.test.tsx`, gale do clássico) foi removida em 2026-12-11; a porta no REAL hoje é coberta por `labEngineVirtualLoss.test.ts`. O [plano de execução REAL](2026-12-15-lab-execucao-real.md) mantém "o gale nunca é bloqueado pela porta", mas um padrão que perde a aprovação no meio do gale passa a encerrar o ciclo.

---

## Regras do cliente (áudios de 2026-12-10)

Os áudios foram transcritos com whisper (modelo base). A transcrição tem erros, por isso a leitura abaixo ficou entre colchetes onde precisou de interpretação.

1. **`loss-virtual` (44 s):** "o [Loss Virtual] também precisa existir para o padrão… cria o padrão, aí tem o Loss Virtual… vamos tomar o Loss Virtual naquele padrão, aí coloca [voltar a analisar] ou o continuar operar… se o padrão repetir três vezes… eu quero que o padrão repita três vezes, ele entra".
   - O loss virtual é **por padrão**. O padrão tem de "perder" N vezes sem entrada (no exemplo, N = 3); só então o bot entra.
   - Existe uma escolha de ação: **voltar a analisar** ou **continuar operando**.
2. **`loss-virtual-independente` (19 s):** "o Loss virtual tem que ser contado independente… os da volatilidade [100] e os da volatilidade 75, cada um com os seus… contando separadamente".
   - O contador é **independente por volatilidade**: R_100 nunca soma com R_75.
3. **Resposta do desenvolvedor (2026-12-10):** o cliente decidiu usar **a mesma lógica do Loss Virtual do Bear Bot Ultra 2 clássico**, com os modos **consecutivo** e **acumulado**.

### Lógica do clássico que será reproduzida

Referência: `BearBot2Engine.vlOnDigitM` e `vlGateOpenM`, e a doc [RISCO_E_EXECUCAO.md §10–11](../../doc_bear_bot_ultra_2/RISCO_E_EXECUCAO.md).

- **`vlMode = 'consec'`:** cada loss soma 1 e cada win zera.
- **`vlMode = 'accum'`:** conta os losses nos últimos `vlWindow` eventos desde o último reset. A janela efetiva é `min(eventosDesdeReset, vlWindow)`.
- **Porta:** abre quando `count >= vlQty`.
- **Janela curta demais:** com `vlWindow < vlQty` a porta nunca abriria, então `vlWindow` é corrigido para `vlQty`.
- **Reset ao entrar:** ao disparar a entrada, o contador zera (`vlReset`). A recuperação (gale) passa pela porta sem checar (`isRecovery`).
- **Pós-loss do clássico** (`postLossMode`):
  - `analyze`: zera o Loss Virtual e exige que as condições se formem de novo;
  - `recover`: segue operando.
  - É desse par que vêm "voltar a analisar" e "continuar operando" dos áudios.

---

## Escopo

- Contar losses virtuais **por padrão travado**, com chave `sym × contrato × padrão`. O estado é separado por volatilidade e nada é compartilhado entre volatilidades.
- **Definição de um loss virtual:**
  - o padrão se forma, o operador não entra porque a porta está fechada, e o resultado do tick seguinte no contrato é LOSS;
  - se o resultado for WIN, conta como win virtual (no consecutivo, zera).
- **N configurável** (`vlQty`, padrão 3). Modo `consec`/`accum` e janela `vlWindow` (unidade: formações virtuais, ver LV2).
- **Ação ao entrar** (`vlAfter`):
  - **Voltar a analisar** (`analyze`, padrão): o contador do padrão zera quando o ciclo abre. O próximo ciclo exige N novos losses virtuais.
  - **Continuar operando** (`recover`): depois de atingir N, a porta do padrão fica aberta e o bot entra em toda formação. Isso dura até um **estouro de ciclo**; no estouro o contador zera e a análise recomeça.
- **A porta só vale para abrir ciclo** (gale nível 0). Entradas de gale (nível > 0) passam direto, como `isRecovery` no clássico.
- **Vale para manual e automático, em PAPEL e REAL.**
  - Manual: o padrão escolhido.
  - Automático: entre os padrões que dispararam (`triggered`), só os de porta aberta podem ser escolhidos. Os de porta fechada registram a formação virtual.
- **Tela:**
  - seção "Loss virtual" no `ExecPanel`: liga/desliga, modo, quantidade, janela e "Depois de entrar";
  - status "Aguardando loss virtual: X de N (R_75)";
  - contador do padrão travado no card da volatilidade.
- **Log e CSV:** a entrada leva o contador de loss virtual do momento em que abriu (`LabTradeMeta.vlCount`; coluna `loss_virtual`).

## Fora de escopo

- Validação sombra, SPRT, descoberta, ranking e grupo de controle. Eles medem o padrão em si e não mudam.
- O grupo de controle continua seguindo a frequência do papel operado (D41). Menos entradas operadas reduzem a taxa do controle naturalmente.
- Loss virtual por tick do contrato, ignorando o padrão, como no clássico. Ficou descartado porque o áudio pede "naquele padrão".
- Cooldown em segundos do `analyze` do clássico. O laboratório já tem a pausa por volatilidade (D49).
- Persistir os contadores entre sessões (ver LV3).
- Qualquer mudança no `BearBot2Engine` ou no Loss Virtual do clássico.

---

## Arquitetura

- **`src/app/services/patternLab/virtualLoss.ts`** (novo, puro, sem React e sem `window`): classe `VirtualLossTracker`.
  - `config(cfg)` recebe `vlOn`, `vlMode`, `vlQty`, `vlWindow` e `vlAfter`.
  - `isOpen(id)` diz se a porta está aberta; com `vlOn=false`, sempre `true`.
  - `recordVirtual(id, win)` registra o resultado de uma formação sem entrada.
  - `onCycleOpen(id)`: no `analyze`, zera.
  - `onCycleEnd(id, bust)`: no `recover`, zera só no estouro.
  - `progress(id)` devolve `{ count, need, seen }`.
  - `resetSym(sym)` e `resetAll()`.
  - Chave = `patternId(sym, key, pattern)`, a mesma do livro.
- **`decision.ts` (`PaperOperator`):**
  - `OperatorTickCtx` ganha `entryGate?(sel): boolean` e `onVirtual?(sel, win): void`.
  - No nível 0, padrão formado com porta fechada vira **formação virtual pendente**: não abre entrada, não toca saldo nem ledger.
  - No tick seguinte, o resultado sai por `onVirtual`.
  - O operador continua sem conhecer as regras do loss virtual.
- **`PatternLabEngine`:**
  - é dono do `VirtualLossTracker`;
  - passa `entryGate` e `onVirtual` no `operatorCtx`;
  - no `autoPick`, filtra os `triggered` por `isOpen`;
  - para os `triggered` de porta fechada, guarda a formação virtual e liquida no próximo tick do sym com `outcomeOf`;
  - chama `onCycleOpen` e `onCycleEnd` (em `afterCycle`, com `op.lastBust`);
  - zera o sym no LIMPAR por volatilidade e tudo no LIMPAR tudo e ao desligar o laboratório;
  - expõe `view.virtualLoss` com o progresso do padrão travado e dos candidatos do automático, por sym.
- **`types.ts` e `contracts.ts`:**
  - `LabConfig` ganha `vlOn` (padrão `false`), `vlMode: 'consec' | 'accum'` (`'consec'`), `vlQty` (3, faixa 1–20), `vlWindow` (10, faixa 1–200, nunca menor que `vlQty`) e `vlAfter: 'analyze' | 'recover'` (`'analyze'`);
  - `clampLabConfig` saneia esses campos;
  - `LabTradeMeta` ganha `vlCount: number | null`.
- **Hook (`useBearPatternLab`):** sem lógica nova; só repassa a config e a view.
- **UI:** `ExecPanel.tsx` (seção nova), `VolatilityCard.tsx` (contador), `LogTab`/`ledger.ts` (coluna do CSV).

**Garantia de compatibilidade:** com `vlOn=false`, o comportamento é idêntico ao atual. Os testes existentes do operador, do engine e da ponte do real têm de continuar verdes sem alteração.

---

## Passos

### Tarefa 1: `VirtualLossTracker` puro
- [x] Teste falhando em `src/__tests__/labVirtualLoss.test.ts`:
  - consecutivo: L, L, W, L, L, L abre com `vlQty` 3 só no sexto evento;
  - acumulado com `vlWindow` 5: 3 losses em 5 eventos abrem, mesmo intercalados com wins;
  - a janela anda: loss que sai da janela deixa de contar;
  - `vlWindow < vlQty` é corrigido para `vlQty`;
  - `vlOn=false` deixa a porta sempre aberta;
  - `analyze`: `onCycleOpen` zera;
  - `recover`: a porta continua aberta depois de um ciclo com win e zera no estouro;
  - independência: losses em `R_75|o1|WWL` não mudam `R_100|o1|WWL`;
  - `resetSym('R_75')` não toca `R_100`.
- [x] Ver falhar. Implementar `virtualLoss.ts`. Ver passar.
- [x] Commit `feat(pattern-lab): contador de loss virtual por padrão e volatilidade`.

### Tarefa 2: Config e saneamento
- [x] Teste falhando em `labPersistence.test.ts` / `labSettings.test.tsx`:
  - padrões novos;
  - storage corrompido (string, NaN, negativo) volta ao padrão;
  - `vlWindow` menor que `vlQty` sobe;
  - config antiga sem os campos carrega com `vlOn=false`.
- [x] Implementar em `types.ts` e `contracts.ts` (`clampLabConfig`).
- [x] Commit `feat(pattern-lab): config do loss virtual`.

### Tarefa 3: Porta no operador (manual)
- [x] Teste falhando em `labOperatorVirtualLoss.test.ts`:
  - com `entryGate` fechado, a formação não abre entrada nem mexe no saldo, e `onVirtual` recebe o W/L do tick seguinte;
  - com a porta aberta, a entrada abre normalmente;
  - gale nível > 0 entra com a porta fechada;
  - a formação virtual pendente não se sobrepõe à formação seguinte (D2);
  - `endCycle`, `resetCycle`, troca de seleção e troca de modo descartam a formação virtual pendente;
  - no REAL, a porta é consultada antes do `realGate` e da ponte.
- [x] Implementar em `decision.ts`.
- [x] Commit `feat(pattern-lab): operador respeita a porta do loss virtual`.

### Tarefa 4: Engine (manual e automático)
- [x] Teste falhando em `labEngineVirtualLoss.test.ts`:
  - manual: só entra depois de N losses virtuais do padrão travado; com `analyze` exige N de novo depois do ciclo;
  - automático: padrão disparado de porta fechada não é escolhido e registra a formação virtual; o de porta aberta é escolhido;
  - `recover`: entra a cada formação até um estouro e depois volta a contar;
  - independência: o padrão `WWL` em R_100 com porta aberta não abre a porta do mesmo padrão em R_75;
  - LIMPAR por volatilidade zera só aquele sym;
  - `vlOn=false` deixa tudo idêntico (rodar também a suíte `labEngine*` e `labOperator*`);
  - `LabTradeMeta.vlCount` gravado na entrada.
- [x] Implementar no `PatternLabEngine` e no `buildMeta`.
- [x] Commit `feat(pattern-lab): loss virtual no manual e no automático`.

### Tarefa 5: Ponte do REAL
- [x] Teste falhando em `labExecutionBridge.test.tsx` / `labEngineExec.test.ts`:
  - porta fechada não chama `RealBridge.fire` nem liga a trava externa do clássico;
  - D52: entrada de nível 0 liberada pela porta zera o gale do clássico antes da compra, como hoje;
  - resultado tardio (D54) não conta como loss virtual.
- [x] Ajustar se preciso.
- [x] Commit `test(pattern-lab): loss virtual na ponte do real`.

### Tarefa 6: Tela, log e CSV
- [x] Teste jsdom falhando:
  - a seção "Loss virtual" no `ExecPanel` grava cada campo no Enter/blur (padrão do `NumField`);
  - janela só aparece no acumulado;
  - status "Aguardando loss virtual: 2 de 3 (R_75)";
  - o contador aparece no card da volatilidade do padrão travado;
  - CSV com a coluna `loss_virtual`, também no modo Excel pt-BR.
- [x] Implementar `ExecPanel.tsx`, `VolatilityCard.tsx`, `ledger.ts` e `labHints.ts` (dica: "Espera N losses virtuais do padrão antes de entrar. Cada volatilidade conta os seus.").
- [x] Commit `feat(pattern-lab): tela do loss virtual`.

### Tarefa 7: Docs e fechamento
- [x] Atualizar a seção do laboratório no README do Ultra 2 e a linha do laboratório em `QUALITY_SCORE.md`.
- [x] Rodar `npm test` e `npm run lint`, depois `graphify update .`.
- [x] Gate em papel: sessão de 30 min em papel com `vlOn` ligado em duas volatilidades. Conferir que os contadores andam separados e que a entrada só sai em N. Está no roteiro único do plano de [conformidade e homologação](../active/2026-12-15-lab-conformidade-homologacao.md), Tarefa 8; por ser só papel, pode ser feito antes das correções do REAL. Feito em 2026-12-17 por sessão automatizada, não na página: ver o log.
- [x] Mover este plano para `completed/`.

---

## Critério de conclusão

- Suíte verde. Com `vlOn=false`, os testes existentes do laboratório e da ponte do real passam sem alteração.
- No papel, o padrão só entra depois de N losses virtuais, nos dois modos (`consec` e `accum`).
- "Voltar a analisar" e "Continuar operando" seguem a regra fechada em LV1.
- Contadores de volatilidades diferentes nunca se misturam (teste dedicado).
- O REAL só dispara com a porta aberta. O gale nunca fica preso pela porta.
- Docs atualizadas.

---

## Decisões em aberto (confirmar com o cliente)

| # | Dúvida | O que o plano assume até a resposta |
|---|--------|-------------------------------------|
| LV1 | O áudio diz "voltar a analisar ou continuar operar", mas não diz **quando** a ação vale: depois de qualquer ciclo, só depois de um loss ou só depois de um estouro. | `analyze` zera ao abrir o ciclo. `recover` mantém a porta aberta até um estouro de ciclo e então zera. Fica como no pós-loss do clássico (`analyze`/`recover`), adaptado ao ciclo de gale do laboratório. |
| LV2 | No clássico, a janela do acumulado conta **ticks**. No laboratório, a unidade natural são as **formações do padrão**. | `vlWindow` em formações virtuais do padrão. Alternativa: em ticks do sym. |
| LV3 | O contador sobrevive a recarregar a página? | Não. Zera ao ligar o laboratório, como o `ticksSinceReset` do clássico. |
| LV4 | O "repetir três vezes" do áudio é o padrão de N? | `vlQty` padrão 3, configurável de 1 a 20. |
| LV5 | No automático, o loss virtual conta para **todos** os padrões que disparam ou só para o padrão do topo? | Conta para todos os padrões do livro que disparam no sym (custo baixo: o W/L do tick já é calculado). |
| LV6 | Loss virtual com stop atingido ou pausa por volatilidade ativa: continua contando? | Continua contando. A porta só controla a entrada, e stop e pausa seguem bloqueando por conta própria. |
| LV7 | Trocar a config do loss virtual no meio da contagem zera os contadores? | Zera (o clássico zera ao mudar `vlOn`, `vlQty`, `vlMode` e `vlWindow`). |
| LV8 | Ordem REAL aceita pela ponte, mas recusada depois pela Deriv: consome a contagem no `analyze`? | Consome: o contador zera no disparo, como o `vlReset` do clássico. Alternativa: devolver a contagem na recusa definitiva. |
| LV9 | No `recover`, com a porta liberada, o card mostra `0/N · liberado` e as entradas seguintes gravam `loss_virtual = 0`. Mostrar `N/N`? | Mostra a contagem corrente. |
| LV10 | LIMPAR só por contrato zera os contadores daquele contrato? | Não: só o LIMPAR por volatilidade e o LIMPAR tudo zeram. |

## Log de decisões

| Data | Decisão |
|------|---------|
| 2026-12-10 | Loss virtual por padrão (`sym × contrato × padrão`), com as regras do clássico (consecutivo e acumulado), por resposta do cliente. Descartado o loss virtual por tick do contrato. |
| 2026-12-10 | A porta vale só para abrir ciclo. O gale nunca é bloqueado (igual ao `isRecovery` do clássico). |
| 2026-12-10 | O tracker é puro e fica no engine. O operador só recebe `entryGate`/`onVirtual` e não conhece as regras. |
| 2026-12-16 | Formação virtual pendente é descartada no LIMPAR, na troca da regra (LV7), na troca PAPEL × REAL e na troca manual × automático, e os ticks dela não formam o padrão de novo. Os contadores já liquidados só zeram no LIMPAR e na troca da regra. |
| 2026-12-16 | LIMPAR não apaga os últimos ticks que o operador guarda para reconhecer o padrão: são ticks reais e seguidos, e apagá-los mudaria o comportamento com `vlOn=false`. |
| 2026-12-17 | Um tick nunca serve a duas formações do mesmo alvo, no manual ou no automático. O limite (`spent`) recebe formação virtual e entrada de papel. A liquidação REAL fica fora: ela chega depois da validação sombra, e contá-la tiraria uma formação válida. |
| 2026-12-17 | Com o loss virtual ligado, ZERAR PAPEL não devolve os ticks já gastos. Desligado, ZERAR segue como antes. |
| 2026-12-17 | Lacuna de ticks: a formação que esperava é contada com o tick seguinte recuperado; sem ele, é descartada. |

## Log de progresso

| Data | Registro |
|------|----------|
| 2026-12-10 | Áudios transcritos e regras resumidas. Design aprovado pelo desenvolvedor. Execução não iniciada. |
| 2026-12-10 | Tarefas 1–6 implementadas com TDD. Desvios do plano: (1) `OperatorTickCtx` ganhou também `onEntryOpened`, para o engine saber quando o ciclo abre; (2) `LabTradeMeta.vlCount` é opcional, para não mexer em todo registro gravado e na validação do `restore`; (3) a dica do loss virtual fica no próprio `ExecPanel`, como a da pausa; (4) o zerar do gale do clássico no nível 0 (D52) continua na ponte da página e não foi testado no engine. Achado no caminho: um estouro liquidado pela ponte do real não fechava a porta no "Continuar operando" (corrigido com teste). Suíte do laboratório verde, exceto os testes de tempo sob carga paralela (passam isolados) e as duas suítes que dependem de `fake-indexeddb`, ausente no `node_modules` deste checkout. Pendente: gate manual de 30 min em papel. `npm test`: 1681/1690; as falhas são as de tempo sob carga (passam isoladas) e `fake-indexeddb` ausente; `npm run lint` sem erro e sem aviso novo; `graphify` não instalado nesta máquina. |
| 2026-12-15 | Conferido contra a [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md): sem achado. Contexto e gate atualizados. |
| 2026-12-16 | Auditoria contra o plano e revisão externa (ChatGPT, `gpt-6.3-astra`, esforço medium). Corrigidos com teste falhando antes: formação pendente do manual contada em outra volatilidade depois da troca para o automático; entrada aberta durante o LIMPAR (a memória só era limpa depois do armazenamento); formação pendente que sobrevivia ao LIMPAR, à troca da regra e à troca PAPEL × REAL; loss virtual contado durante o gale retomado por resultado REAL tardio; card do automático com o contador de outro padrão. Uma segunda passada sobre as correções achou mais três casos, também corrigidos com teste (porta do `recover` reaberta por resultado tardio depois de trocar a regra, formação reaproveitada depois de revogar o REAL, card sem contador ao sair do manual); esses três não passaram por nova revisão externa. `npm test`: 1988/1988; lint sem erro. Dúvidas novas: LV8 a LV10. Continua pendente: gate manual de 30 min em papel. |
| 2026-12-17 | Revisão externa (ChatGPT, `gpt-6.3-astra`, esforço medium), seis passadas. As três correções de 2026-12-16 que faltavam revisar estão certas. Achados novos, todos reproduzidos em teste antes da correção: ticks de uma formação usados de novo (ao trocar de padrão e voltar, ao soltar o padrão, no ZERAR, entre manual e automático, ao religar o laboratório, depois de resultado REAL tardio), um deles abrindo entrada de papel ou REAL antes da hora; formação perdida numa lacuna de ticks; limite de um padrão gravado em outro; contador fora do card no gale depois de trocar a regra. A sexta passada não achou defeito. `npm test`: 2120/2120; `tsc` limpo; lint sem erro. |
| 2026-12-17 | Gate em papel, 30 min em R_100 e R_75 no código final, com ticks e payouts reais da Deriv pelo canal público (sem conta). O `LabRuntime` de produção rodou fora da página, num script de teste, e cada tick foi comparado com um simulador independente da regra. Três casos juntos, N = 3, padrão `LLLL`: manual trocando de volatilidade a cada 3 min (consecutivo, voltar a analisar), automático igual e automático acumulado em 10 com continuar operando. Em 5.418 ticks, 266 formações virtuais, 83 entradas de nível 0 (42 em R_100 e 41 em R_75) e 114 de gale: nenhuma divergência, nenhum contador mudou com tick da outra volatilidade, e no "voltar a analisar" toda entrada de nível 0 saiu com contador 3. Nenhuma ordem enviada. Limites: no automático o padrão foi mantido APROVADO à força, porque `LLLL` não passa na prova; a tela não foi olhada nesta sessão (a seção, o status e o card têm teste jsdom). Uma primeira sessão igual, antes das correções do dia, também não divergiu. |

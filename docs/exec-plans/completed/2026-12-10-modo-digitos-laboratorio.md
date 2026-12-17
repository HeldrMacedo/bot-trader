# Modo de análise por dígitos no Laboratório (Bear Bot Ultra 2) — Exec-plan

> **Para agentes:** usar superpowers:subagent-driven-development ou superpowers:executing-plans, uma tarefa por vez. Passos com checkbox (`- [x]`). **TDD sempre:** escrever o teste, ver o teste falhar, depois implementar.
> Antes de ler arquivos crus, rodar `graphify query "<pergunta>"` (regra do projeto).
> Pedido original: modo "padrão de esquecida por dígitos". Sobre o termo "esquecida", ver DG1.

**Objetivo:** criar no Laboratório um segundo modo de análise, ao lado do modo W/L. Em vez de sequências de resultados W/L, o modo testa **sequências de dígitos crus** (ex.: `5 2 2`) seguidas de entrada num contrato (ex.: Over 1). Para cada sequência e contrato, mostra:
- a assertividade por ciclo (entrada + uma recuperação);
- o lucro histórico simulado;
- a consistência em três períodos seguidos (Descoberta, Seleção, Validação).

Este modo **só analisa**: não opera.

**Estado:** concluído em 2026-12-16, com auditoria e revisão externa aplicadas. As dúvidas abertas com o cliente (DG1, DG2, DG5, DG6, DG8 e a nova DG11) passaram para o plano [Dígitos com entradas](../active/2026-12-11-digitos-com-entradas.md).

> **2026-12-15: substituído em parte** pelo plano [Dígitos com entradas](../active/2026-12-11-digitos-com-entradas.md). A tela deste plano (`DigitModePanel`, cards de destaque, "Outros padrões lucrativos", barras de consistência) foi removida, `digitRecoveryMult` não existe mais, o cálculo foi para um Web Worker e o modo opera em papel e REAL. O que continua daqui: a varredura, os três períodos e o aviso de amostra. A [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md) achou na análise o R12 (dados antigos depois do LIMPAR); a correção está no plano de [conformidade e homologação](../active/2026-12-15-lab-conformidade-homologacao.md).

---

## Referência do cliente (imagens de 2026-12-10)

O que as imagens mostram:

1. **"Padrões que apresentaram resultados interessantes":** um card por sequência, com:
   - os 3 dígitos em fichas, uma seta e o contrato (`5 2 2 → Over 1`, `4 4 5 → Under 8`, `5 8 8 → Over 1`, `8 7 8 → Over 1`);
   - "Assertividade por ciclo" (ex.: 97,34%);
   - "Lucro histórico simulado" em verde (ex.: US$ 91,82);
   - "N ciclos analisados" (ex.: 828).
   - Rodapé: "Simulação com entrada inicial de US$ 1 e pagamento líquido hipotético de 23%".
2. **"Outros padrões lucrativos na amostra":** tabela com Padrão, Contrato, Assertividade por ciclo e Lucro simulado (ex.: `431 Under 7 94,31%`, `569 Over 0 100%`).
   - O texto explica o ciclo: "909 wins diretos, 85 recuperações e nenhum loss duplo em 994 ciclos". Ou seja, um ciclo = entrada + até uma recuperação; **loss duplo** = as duas perdem.
3. **"Consistência financeira":** para cada sequência (522, 445, 588, 878, 587), três barras de lucro com o valor:
   - **Descoberta**, **Seleção** e **Validação**;
   - a barra negativa cresce para a esquerda (587: Validação −$17,25).
4. **Lição explícita:** "o padrão 587 foi o mais bem classificado antes da validação final, mas apresentou prejuízo no último período. Isso demonstra por que não devemos escolher uma estratégia apenas pela assertividade histórica."

**Resposta do desenvolvedor (2026-12-10):**
- O que importa no modo são a **assertividade por ciclo** (com os ciclos analisados) e o **lucro histórico simulado**.
- A amostra vem do **histórico do laboratório** (até 20.000 ticks por volatilidade, `historyMax`).

---

## Escopo

- **Seletor de modo** no topo da aba Laboratório W/L: `W/L | Dígitos`.
  - Gravado em `LabConfig.analysisMode: 'wl' | 'digits'`, com padrão `'wl'`.
  - O seletor só troca a tela. A coleta de ticks, a validação sombra e o operador W/L continuam rodando por baixo.
- **Núcleo puro `src/app/services/digitLab/`**, sem React e sem `window`. Varre o histórico de uma volatilidade para todas as sequências de 3 dígitos (`000`–`999`) × contratos ativos do laboratório.
- **Regra do ciclo:**
  - a sequência fecha no tick `t` (dígitos `t-2, t-1, t`) e a entrada sai no tick `t+1`;
  - WIN no `t+1` = **win direto**;
  - LOSS no `t+1` leva a uma recuperação no tick `t+2` (ver DG3): WIN = **recuperação**, LOSS = **loss duplo**;
  - ciclos não se sobrepõem: uma sequência que fecha dentro de um ciclo aberto não abre outro.
- **Métricas por sequência × contrato:**
  - ciclos, wins diretos, recuperações e losses duplos;
  - assertividade por ciclo = (wins diretos + recuperações) ÷ ciclos;
  - limite inferior de Wilson da assertividade (`stats.wilsonLowerBound`);
  - lucro simulado com entrada de $1 e recuperação com stake × multiplicador (DG4) sobre o payout (DG5).
- **Consistência em três períodos:**
  - o histórico do sym é dividido em ordem cronológica em três partes iguais por número de ticks (DG6): Descoberta, Seleção e Validação;
  - cada parte é varrida em separado, e um ciclo não atravessa a fronteira;
  - a sequência só entra na lista se tiver lucro > 0 na Descoberta;
  - a lista é ordenada pelo lucro na Seleção;
  - a **Validação** é o resultado mostrado como decisivo;
  - a etiqueta **"consistente"** aparece só com lucro > 0 nos três períodos;
  - o caso do 587 (bem na Seleção, prejuízo na Validação) aparece com a etiqueta **"caiu na validação"**.
- **Amostra pequena:**
  - lista só sequências com pelo menos `digitMinCycles` ciclos no histórico inteiro (padrão 10, configurável);
  - aviso fixo na tela: com N ticks, cada sequência de 3 dígitos ocorre cerca de N ÷ 1.000 vezes. As imagens do cliente têm cerca de 1.000 ciclos, o que exigiria perto de 1 milhão de ticks.
- **Tela** (`DigitModePanel`), por volatilidade (seletor de sym):
  - cards "Resultados interessantes" (topo da Seleção, até 4), com fichas de dígitos, contrato, assertividade, Wilson, lucro simulado e ciclos;
  - tabela "Outros padrões lucrativos" (próximos 10);
  - "Consistência financeira" com as três barras por sequência (negativa à esquerda, como na imagem);
  - rodapé com stake, multiplicador e payout usados.
- **Recalcular:** a cada `digitRecalcEvery` ticks do sym (padrão 200) e no botão "Analisar agora". O custo é O(ticks × contratos) e não precisa de worker; teste de desempenho com 20.000 ticks × 3 contratos < 50 ms.

## Fora de escopo

- **Operar** (papel ou real) a partir do modo por dígitos. Se o cliente quiser, vira plano próprio, que reusaria o `PaperOperator` e a ponte do real.
- Correção de múltiplas comparações (BH) e SPRT para as sequências de dígitos. A defesa contra sorte neste plano é a divisão em três períodos com a Validação fora da amostra, além do Wilson. Fica registrado no aviso da tela.
- Ampliar o histórico além de `historyMax` (20.000) ou importar CSV de ticks.
- Sequências de tamanho diferente de 3 (ver DG2).
- Qualquer mudança no modo W/L ou no bot clássico.

---

## Arquitetura

- **`src/app/services/digitLab/types.ts`:** `DigitCycleStats`, `DigitSeqResult` (`seq`, `key`, `cycles`, `directWins`, `recoveries`, `doubleLosses`, `accuracy`, `wilson`, `profit`), `DigitPeriodResult` e `DigitLabView`.
- **`src/app/services/digitLab/scan.ts`:** `scanDigitSequences(digits, keys, opts)`.
  - Uma passada pelo array mantém o ciclo aberto por contrato.
  - O W/L vem de `outcomeOf(digit, key)` do `patternLab/contracts.ts`.
  - Devolve as estatísticas por `seq × key`.
- **`src/app/services/digitLab/periods.ts`:** `splitPeriods(digits, parts = 3)` e `rankDigitSequences(periodResults, opts)`. Fazem o filtro da Descoberta, a ordem pela Seleção, as etiquetas da Validação e o corte por `digitMinCycles`.
- **`src/app/services/digitLab/DigitLabAnalyzer.ts`:**
  - recebe `getDigits(sym)` e `payoutFor(sym, key)` injetados;
  - guarda a última análise por sym e recalcula quando passaram `digitRecalcEvery` ticks ou a config mudou;
  - não importa React.
- **`PatternLabEngine`:** sem lógica nova. Já expõe `getDigits(sym)` e os payouts. Se faltar acessor público para os payouts, adicionar `getPayout(sym, key)`.
- **Hook:**
  - `useBearPatternLab` instancia o `DigitLabAnalyzer` junto com o engine;
  - expõe `digitView` e `actions.analyzeDigits(sym)`;
  - só calcula com `analysisMode === 'digits'` (o modo W/L não paga o custo).
- **`types.ts` e `contracts.ts` do laboratório:**
  - `LabConfig` ganha `analysisMode`, `digitMinCycles` (1–1.000), `digitRecalcEvery` (50–5.000), `digitPayout: number | null` (null = payout real; ver DG5) e `digitRecoveryMult` (ver DG4);
  - `clampLabConfig` saneia.
- **UI:**
  - `PatternLabPanel.tsx` ganha o seletor `W/L | Dígitos` (`role="tablist"`, mesmo padrão visual das abas atuais);
  - com `'digits'`, renderiza `components/patternLab/digits/DigitModePanel.tsx` e filhos (`DigitSeqCard`, `DigitSeqTable`, `DigitConsistencyBars`);
  - o painel lateral (contratos, histórico) continua o mesmo.

---

## Passos

### Tarefa 1: Varredura pura do ciclo
- [x] Teste falhando em `src/__tests__/digitLabScan.test.ts`, com sequências montadas à mão:
  - `5 2 2` seguido de dígito > 1 conta como win direto em Over 1;
  - seguido de 0 e depois de 7, conta como recuperação;
  - 0 e depois 1 conta como loss duplo;
  - a sequência que fecha dentro de um ciclo aberto não abre outro;
  - `5 2 2 2` não abre dois ciclos sobrepostos;
  - sequência no fim do array sem tick de entrada não conta;
  - contratos independentes no mesmo array (Over 1 e Under 8);
  - lucro: win direto = payout; recuperação = −1 + mult × payout; loss duplo = −1 − mult;
  - assertividade e Wilson batem com `stats.ts`.
- [x] Ver falhar. Implementar `scan.ts` e `types.ts`. Ver passar.
- [x] Commit `feat(digit-lab): varredura de sequências de 3 dígitos por ciclo`.

### Tarefa 2: Períodos e ranking
- [x] Teste falhando em `digitLabPeriods.test.ts`:
  - `splitPeriods` divide em três partes cronológicas (resto no último período);
  - um ciclo não atravessa a fronteira;
  - lucro ≤ 0 na Descoberta fica fora;
  - ordem pelo lucro na Seleção;
  - etiqueta "consistente" só com os três positivos;
  - etiqueta "caiu na validação" no caso estilo 587 (melhor na Seleção, Validação negativa);
  - `digitMinCycles` corta;
  - histórico vazio ou menor que 3 × 3 ticks devolve vazio sem lançar.
- [x] Implementar `periods.ts`.
- [x] Commit `feat(digit-lab): consistência em três períodos e ranking pela seleção`.

### Tarefa 3: Analisador e desempenho
- [x] Teste falhando em `digitLabAnalyzer.test.ts`:
  - recalcula só a cada `digitRecalcEvery` ticks ou com config nova;
  - usa o payout real quando `digitPayout` é null;
  - sem payout, mostra a assertividade e deixa o lucro `null` com motivo;
  - com `digitPayout` fixo, usa o fixo;
  - 20.000 ticks × 3 contratos < 50 ms.
- [x] Implementar `DigitLabAnalyzer.ts` e, se preciso, `PatternLabEngine.getPayout`.
- [x] Commit `feat(digit-lab): analisador com recálculo por ticks`.

### Tarefa 4: Config
- [x] Teste falhando:
  - padrões novos;
  - storage corrompido saneado;
  - config antiga carrega com `analysisMode='wl'`.
- [x] Implementar em `types.ts` e `contracts.ts`.
- [x] Commit `feat(pattern-lab): config do modo por dígitos`.

### Tarefa 5: Hook
- [x] Teste falhando em `labHook.test.tsx`:
  - com `analysisMode='wl'`, o analisador não calcula;
  - com `'digits'`, `digitView` é preenchido depois da carga do histórico;
  - `analyzeDigits` força o recálculo;
  - `labOn=false` não cria nada.
- [x] Implementar em `useBearPatternLab.ts`.
- [x] Commit `feat(pattern-lab): hook do modo por dígitos`.

### Tarefa 6: Tela
- [x] Teste jsdom falhando em `bearBotUltra2DigitMode.test.tsx`:
  - o seletor `W/L | Dígitos` troca a tela e grava a escolha;
  - os cards mostram fichas, contrato, assertividade, ciclos e lucro em verde/vermelho;
  - a tabela "Outros padrões lucrativos";
  - as barras dos três períodos com valor negativo à esquerda;
  - as etiquetas "consistente" e "caiu na validação";
  - o aviso de amostra pequena com N ticks;
  - o rodapé com stake, multiplicador e payout;
  - voltar para W/L mostra a tela atual sem mudança.
- [x] Implementar `PatternLabPanel.tsx` e `components/patternLab/digits/*`. Seguir o visual das imagens e as cores do laboratório (fundo escuro), com fichas de dígito em verde-azulado.
- [x] Commit `feat(pattern-lab): tela do modo por dígitos`.

### Tarefa 7: Docs e fechamento
- [x] README do Ultra 2 (seção do laboratório), `ARCHITECTURE.md` (novo `services/digitLab/` na camada de serviços puros) e `QUALITY_SCORE.md`.
- [x] Confirmar que `architectureGuard.test.ts` cobre `services/digitLab/` (sem React e sem `window`). Se não cobrir, incluir.
- [x] Rodar `npm test` e `npm run lint`, depois `graphify update .`.
- [-] ~~Gate manual: com conta conectada e `historyMax` 20.000, abrir o modo Dígitos numa volatilidade. Conferir as contas de um card à mão sobre o CSV de ticks e confirmar nenhuma long task > 50 ms no recálculo.~~ A tela conferida por este gate não existe mais; o que resta (papel por alguns dias, long tasks) está no roteiro único do plano de [conformidade e homologação](../active/2026-12-15-lab-conformidade-homologacao.md), Tarefa 8.
- [x] Mover este plano para `completed/`.

---

## Critério de conclusão

- Suíte verde, com o núcleo `digitLab` coberto por testes de valores montados à mão.
- O seletor troca entre W/L e Dígitos sem afetar a coleta nem o operador W/L.
- A tela mostra as três seções das imagens com os números do histórico do laboratório e o aviso de amostra.
- A Validação aparece como resultado decisivo, e o caso estilo 587 é sinalizado.
- Docs atualizadas.

---

## Decisões em aberto (confirmar com o cliente)

| # | Dúvida | O que o plano assume até a resposta |
|---|--------|-------------------------------------|
| DG1 | "Esquecida" muda alguma regra? Por exemplo: só entrar quando a sequência ou o dígito está há muitos ticks sem sair. As imagens não mostram atraso. | É só o nome do modo; não há regra de atraso. |
| DG2 | O tamanho da sequência é sempre 3? | Fixo em 3 (todas as imagens). Se mudar, vira campo `digitSeqLen` com teste. |
| DG3 | A recuperação sai **no tick seguinte** ou espera a sequência **se formar de novo** (como o gale do W/L, D1)? | No tick seguinte. "Wins diretos + recuperações + loss duplo" por ciclo sugere ciclo fechado em dois ticks. Substituída por [SPEC_DIGITOS_COM_ENTRADAS.md](../../doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md) (2026-12-11). |
| DG4 | Qual stake na recuperação? As imagens não dizem, e os lucros mostrados não fecham sem essa regra. | `digitRecoveryMult` com o padrão do `galeMult` do laboratório (2,1). Substituída por [SPEC_DIGITOS_COM_ENTRADAS.md](../../doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md) (2026-12-11). |
| DG5 | Payout: o real da Deriv por contrato ou o hipotético de 23% das imagens (o real varia: Over 1 ≈ 20%, Over 0 bem menos)? | Payout real (`digitPayout = null`), com opção de fixar um valor para comparar com o relatório do cliente. |
| DG6 | Proporção dos períodos Descoberta/Seleção/Validação? | Três partes iguais em número de ticks. |
| DG7 | Critério de "resultados interessantes" × "outros lucrativos"? | Interessantes = 4 primeiros pela Seleção com Validação > 0; outros = os 10 seguintes com lucro > 0 na Seleção. Substituída por [SPEC_DIGITOS_COM_ENTRADAS.md](../../doc_laboratorio_wl/SPEC_DIGITOS_COM_ENTRADAS.md) (2026-12-11). |
| DG8 | Por volatilidade ou somando todas? As imagens não citam a volatilidade. | Por volatilidade, como no W/L (independência por volatilidade, pedido também no plano do loss virtual). |
| DG9 | O cliente vai querer **operar** as sequências (papel/real)? | Respondida: sim. Feito no plano [Dígitos com entradas](../active/2026-12-11-digitos-com-entradas.md) (2026-12-11). |
| DG10 | Amostra: com 20.000 ticks, cada sequência tem perto de 20 ciclos, longe dos cerca de 1.000 das imagens. O cliente aceita a amostra menor? | Aceito pelo desenvolvedor (2026-12-10), com aviso na tela e `digitMinCycles`. |

## Log de decisões

| Data | Decisão |
|------|---------|
| 2026-12-10 | O modo por dígitos vive dentro do laboratório, reusa o histórico e os contratos e só analisa (não opera). |
| 2026-12-10 | Amostra = histórico do laboratório (até 20.000 ticks por volatilidade), escolha do desenvolvedor. |
| 2026-12-10 | A defesa contra resultado de sorte é a divisão cronológica em três períodos, com a Validação fora da amostra como resultado decisivo. A lição do 587 nas imagens vira regra da tela. |
| 2026-12-16 | O corte do candidato é o tick em que o ranking chega do worker, não o do pedido: perde no máximo uma formação e nunca conta tick sem passar pela validação. |
| 2026-12-16 | LIMPAR só por contrato não descarta a análise em andamento: os dígitos continuam, e o recálculo seguinte indicaria as mesmas sequências, com corte novo. |
| 2026-12-16 | Recálculo periódico que vence com outro em andamento sai no tick seguinte (1–2 s). |
| 2026-12-16 | O intervalo de 3 ticks depois de um resultado não é gravado no estado do papel: recarregar a página em menos de 3 ticks pode antecipar uma entrada em papel de sequência repetida (`000`). Não afeta o REAL, que sempre volta desligado. |

## Log de progresso

| Data | Registro |
|------|----------|
| 2026-12-10 | Imagens analisadas e regras resumidas. Design aprovado pelo desenvolvedor. Execução não iniciada. |
| 2026-12-10 | Tarefas 1–6 implementadas com TDD. Desvios do plano: (1) os ciclos não se sobrepõem **por sequência × contrato** (cada sequência é uma estratégia própria); (2) o hook expõe `getDigitView(sym, force)`, como o `getRngHealth`, em vez de estado `digitView` e da ação `analyzeDigits`; (3) o analisador também recalcula quando o tamanho do histórico muda sem tick ao vivo (carga, LIMPAR) e quando o payout real aparece ou some: o engine ganhou `getTickSeq`, `getHistorySize` e `getPayout`; (4) "Consistência financeira" mostra as 5 primeiras da Seleção, onde aparecem os casos que caíram na validação; (5) o lucro do card é o do histórico inteiro, como nas imagens, com o da Validação logo abaixo. Achados no caminho: `configure` descartava o cache a cada leitura; `outcomeOf` por tick deixava a análise lenta (tabela por contrato). `architectureGuard` agora cobre `services/digitLab/`. Medido: 20 mil ticks × 3 contratos em 21–29 ms isolado. Pendente: gate manual com conta conectada. |
| 2026-12-15 | Conferido contra a [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md) e o plano de 2026-12-11: marcado como substituído em parte, DG9 respondida, gate cancelado (tela removida). Pode ir para `completed/` quando as DG abertas forem respondidas ou passadas ao plano de 2026-12-11. |
| 2026-12-16 | Auditoria contra o plano e o spec vigente, e revisão externa (ChatGPT, `gpt-6.3-astra`, esforço medium): 16 achados. Nove corrigidos com teste falhando antes: lucro zero contado como positivo por arredondamento (2); candidato indicado depois de o payout real sumir; ranking que ainda contava ticks cortados ao reduzir `historyMax`; ranking antigo na tela depois de nova carga; status APROVADO restaurado sem o registro da aprovação; seleção restaurada que usava os dígitos da primeira carga; sequência de dígito que seguia operando depois de trocar de modo no meio do gale; card que culpava o histórico curto com a cota cheia. Um era só de documentação. Um virou dúvida (DG11). Quatro ficaram como estão (log de decisões). Um ficou registrado como dívida 52. Uma segunda passada do mesmo modelo, só sobre as correções, achou mais três casos: dois corrigidos com teste (arredondamento por entrada e não no total; aprovação gravada pela metade) e um recusado (LIMPAR não apaga os últimos ticks que o operador guarda, decisão de 2026-12-16 do [loss virtual](2026-12-10-loss-virtual-laboratorio-wl.md)). Essas duas últimas correções não passaram por nova revisão externa. `npm test`: 1997/1997; lint sem erro. |

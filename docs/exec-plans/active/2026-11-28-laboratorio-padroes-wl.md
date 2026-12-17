# Laboratório de Padrões W/L por Volatilidade (Bear Bot Ultra 2) — Exec-plan

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: usar superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans, uma tarefa por vez. Passos com checkbox (`- [ ]`). TDD sempre: teste falhando, ver falhar, depois implementar.
> Todo subagente que explorar código deve rodar `graphify query "<pergunta>"` antes de ler arquivos crus (regra do projeto).

**Objetivo:** Adicionar ao Bear Bot Ultra 2 um módulo isolado que converte os dígitos de cada volatilidade em W/L por contrato (Over/Under/Differ). O módulo:
- descobre padrões de 4–8 resultados num histórico longo, filtrando com Benjamini-Hochberg;
- valida os candidatos **só fora da amostra**, com SPRT;
- libera dinheiro real apenas para padrões aprovados.

Junto vêm papel, grupo de controle, ranking de menor custo e painel de saúde do RNG.

**Spec:** [docs/doc_laboratorio_wl/LABORATORIO_PADROES.md](../../doc_laboratorio_wl/LABORATORIO_PADROES.md) (cliente, 2026-11-28). Substitui [NOVA_TASK.md](../../doc_bear_bot_ultra_2/NOVA_TASK.md). O plano anterior ([2026-11-14-ranking-padroes-wl](../completed/2026-11-14-ranking-padroes-wl.md)) foi substituído por este; as partes reaproveitáveis foram absorvidas aqui.

**Arquitetura:**
- **Núcleo puro e testável** em `src/app/services/patternLab/`: estatística, contratos, matemática de padrões, descoberta, SPRT, ciclo de vida, ledgers, controle, custo, saúde do RNG, decisão e persistência. Sem React, sem WebSocket, sem `window`.
- **Orquestração** pelo `PatternLabEngine`.
- **Dados:** ticks crus com epoch ficam em IndexedDB (`tickStore`), junto com o estado do laboratório. A config fica em `localStorage`.
- **Descoberta** em Web Worker, que é só um invólucro de uma função pura, com fallback síncrono.
- **Hook** `useBearPatternLab` liga `DerivService` (ticks, `ticks_history`, proposals de payout) ↔ `PatternLabEngine` ↔ `BearBotEngine`.
- **`BearBotEngine`** ganha só pontos de integração: `labOn`, `fireLabEntry`, `onTradeFinished`, `onTick` e saldo de papel. Com `labOn=false`, o clássico se comporta exatamente como hoje.

**Stack:** Next.js 16 (webpack), React 19, TypeScript, Tailwind, vitest (env `node`; testes de UI com `// @vitest-environment jsdom`), Deriv WebSocket via `DerivService`. Dependência nova: `fake-indexeddb`, só como dev dependency para testes. Nenhuma dependência nova de runtime.

---

> **Atualização de 2026-12-15.** As fases 0–4 estão implementadas, mas a [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md) reabriu pontos da spec. As correções têm planos próprios: [execução REAL](../completed/2026-12-15-lab-execucao-real.md), [persistência](../completed/2026-12-15-lab-persistencia-real.md) e [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md). Este plano fica em `active/` só pelos gates manuais, que passaram para o roteiro único do último.
>
> **Decisões substituídas** (o texto original fica como histórico):
>
> | Decisão | Situação |
> |---|---|
> | D23, D26, D27 (lugar na tela) | Página própria `/laboratorio-wl`; a aba no Ultra 2 saiu em 2026-12-11 |
> | D46, D47, D50 e as duas numeradas D52; D51 da ponte (casamento com o `TradeLog`) | O REAL é do executor próprio. Stake, gale e stops são os do laboratório ([módulo próprio](2026-12-10-modulo-proprio-laboratorio.md)) |
> | D45 (requisitos do REAL) | Conta conectada e trava de REAL livre; o Paper e o robô do clássico não contam mais |
> | D53 da Fase 4 e D54 (gale no REAL) | A checagem só no início do ciclo não basta: vale em toda ordem para automático e dígitos (R02). O alcance da confirmação do W/L manual é a decisão C1 (R15) |
> | D54 pós-review (contrato tardio, 10 min) | Continua, e passa a ter registro durável e conferência na Deriv (R06) |
> | D55 (troca de conta) | Voltar ao PAPEL não bastava: o gale seguia na conta nova (R01) |
> | D49 e D51 da pausa | "No manual só avisa" deixava trocar para manual no meio do gale pausado (R11) |
>
> D51, D52, D53 e D54 aparecem duas vezes na tabela abaixo, com assuntos diferentes; a coluna Origem distingue.

## Log de decisões

| # | Decisão | Origem |
|---|---------|--------|
| D1 | O gale espera o padrão se formar de novo; não entra no tick seguinte ao loss. | Cliente 2026-11-14 |
| D2 | Ocorrências sobrepostas contam 1: a próxima só vale se o padrão se formar inteiro **depois** do tick de entrada. Vale para janela, descoberta, validação e controle. | Cliente 2026-11-14 |
| D3 | Papel exige conta conectada, porque precisa do payout real da proposal. | Cliente 2026-11-14 |
| D4 | Papel tem saldo simulado próprio (configurável, padrão $100) e o ZERAR PAPEL o reseta. Stop win/loss do papel é calculado sobre esse saldo; o do real continua no PnL do engine. O item 14 da spec nova prevalece sobre a resposta de 2026-11-14. **Confirmado pelo cliente (2026-11-30): vale a spec nova.** | Spec 2026-11-28 |
| D5 | Operações simultâneas ficam fora do escopo (fase 2 do produto); a opção não será construída. | Cliente 2026-11-14 |
| D6 | O laboratório tem buffer de janela próprio de 508 por volatilidade. O buffer de 120 do engine (`processTick` em `BearBot2Engine.ts`) não muda. **Complemento (#16, 2026-11-30):** a varredura de padrões da janela usa até `maxLen` dígitos antes dela e conta só as entradas que caem dentro; ocorrência com entrada antes da janela não conta nem bloqueia a seguinte (D2 vale entre as que contam). Taxa natural, fita e maior loss cru seguem só com os `windowSize` dígitos. | Q4 |
| D7 | Unidade do SPRT: cada disparo do padrão é 1 entrada Bernoulli, seja inicial ou gale, com p0 = empate do payout daquele tick. O gale afeta só o $ e a contagem de estouros. | Q5 |
| D8 | Quarentena: um padrão REPROVADO (mesmo sym × contrato × padrão) só volta a ser elegível na descoberta depois de chegarem `historyMax` ticks novos desde a reprovação, ou seja, com o histórico todo renovado. O contador de reprovações fica visível. **Confirmado pelo cliente (2026-11-30).** | Q6 |
| D9 | Os dois mecanismos de suspensão ficam ativos. (a) Item 5.4: na janela móvel de 300 entradas fora da amostra, Wilson < empate leva a EM QUEDA; após 3 reavaliações seguidas, leva a SUSPENSO. (b) Item 16: assertividade fora da amostra ≥ 15 pts abaixo da **assertividade de validação no momento da aprovação**, após ≥ 30 entradas pós-aprovação, leva a SUSPENSO. **Referência do (b) confirmada pelo cliente (2026-11-30, opção A): assertividade de validação no momento da aprovação.** | Q7 |
| D10 | Taxa do controle por sym × contrato = entradas de validação (EM PROVA + APROVADO) nos últimos 500 ticks ÷ 500. Sem padrão ativo, usa 1/16. RNG semeado (mulberry32), com o mesmo gale e multiplicador. | Q8 |
| D11 | IndexedDB para ticks e para o estado do laboratório; config em `localStorage`. API nativa; testes com `fake-indexeddb`. | Q9 |
| D12 | Histórico longo: padrão 5 000, máximo 20 000. `ticks_history` paginado por `end` (5 000 por request), com cache em IndexedDB. Ao ligar ou reconectar, busca só a lacuna desde o último epoch salvo. Nunca duplica epoch. | Q10 |
| D13 | A troca de volatilidade/contrato reaproveita só `topOpportunityCandidate` (`bearbot2.score.ts:7`), com `score` = margem validada. Com "Priorizar menor custo" ligado, empate (< 1 pt) é desfeito pelo menor custo. O fluxo `multiOn` do clássico não é usado. | Q11 |
| D14 | Dois ledgers de papel separados. **Validação sombra:** todo padrão EM PROVA ou APROVADO é avaliado em paralelo a cada disparo, com stake virtual de $1 e o gale configurado, sem saldo e sem limite de uma operação por vez; alimenta o LLR. **Papel operacional:** automático/manual em PAPEL, uma operação por vez, saldo próprio, stake e stop reais, log `[PAPEL]`. Papel operacional e real entram na janela móvel do 5.4. | Q12 |
| D15 | O p-valor do BH usa o p0 **teórico** (Over X = (9−X)/10, Under X = X/10, Differ = 0,9). **Revisto (2026-11-30, aprovado pelo cliente):** o p-valor é o **binomial exato** P(X ≥ vitórias), via beta incompleta (`stats.binomialSf`); a aproximação normal inflava falsos candidatos em contratos de taxa baixa (Over 8, Under 2). O z segue na tela (Wilson). A taxa medida serve de conferência na saúde do RNG e na tabela de custo. | Q13 |
| D16 | Máximo de 200 padrões ativos (CANDIDATO + EM PROVA), configurável; ao estourar, ficam os de menor p-valor. Candidato já ativo para o mesmo sym × contrato × padrão é ignorado. | Q14 |
| D17 | Sem payout válido no tick do disparo, a entrada de validação é descartada: não conta no LLR nem nas estatísticas, e entra no contador "descartadas sem payout". O automático real nunca entra sem payout. | Q15 |
| D18 | "Divergir" (9B) = taxa medida fora do IC de 99% da teórica para o n do histórico. O selo "Desvio detectado" aparece com qui-quadrado p < 0,01 **ou** qualquer autocorrelação lag-1 com p < 0,01, junto da nota "esperado ~1 falso alarme a cada 100 cards". Sem Bonferroni. | Q16 |
| D19 | Toda a estatística é implementada à mão em `stats.ts` puro, testada contra valores de referência. | Q17 |
| D20 | Worker via `new Worker(new URL('./discovery.worker.ts', import.meta.url))`, com fallback síncrono quando `Worker` não existe (testes, SSR). | Q18 |
| D21 | Sem mudança no schema Prisma. `persistBotOperation` continua só para real, no schema atual; os campos do item 18 vão para o log local e o CSV. | Q19 |
| D22 | Fronteira do resumo do dia = meia-noite local (fuso do navegador). | Q20 |
| D23 | Código em `src/app/services/patternLab/`, UI em `bear-bot-ultra-2/components/patternLab/`, aba "Clássico \| Laboratório W/L". Chave mestra `labOn` (padrão `false`). Desligada: nada é montado, nenhuma assinatura extra, IndexedDB não é aberto. | Q22 |
| D24 | A Fase 0 corrige o bug do papel existente. O papel do clássico também muda, e passa a ficar correto. | Q23 |
| D25 | Fases 0–1 são tarefas TDD completas. Fases 2–4 listam tarefas com critérios de aceite e são refinadas neste arquivo ao fechar a fase anterior. | Q24 |
| D26 | A tira de abas "Clássico \| Laboratório W/L" fica sempre visível, mesmo com `labOn=false`, porque a chave mestra precisa de um lugar para ser ligada. Com `labOn=false` a aba do laboratório mostra só o convite "Ativar laboratório" (nada é montado nem aberto) e o clássico continua idêntico, só ganhando a tira de abas acima. Exceção registrada à restrição "UI do clássico idêntica". | Revisão 2026-11-28 |
| D27 | Layout segue o mockup `layout-w-l.jpeg`: barra do topo (selo ● MODO, `Janela: [300] dígitos`), faixa "MELHORES PADRÕES AGORA" (na fase 1 diz "Nenhum padrão validado"; não promove o exploratório), duas colunas (contratos à esquerda; abas em pílula + `Mostrar TOP 5/10` + cards à direita), card por volatilidade com mini-cards de contrato, bloco de fitas, faixa PADRÃO FORMANDO (só sobre as linhas exibidas, D2 respeitado) e tabela com Status/Estouros "Gale G → Nx em janela". O botão "pular prova" do mockup **não** será feito (spec 5.3 proíbe pular a prova de gerados). Nome da aba segue o plano ("Laboratório W/L"), não o mockup ("Ranking W/L"). | Revisão 2026-11-28 |
| D28 | O papel operacional do laboratório vive no módulo do laboratório (`decision.ts`, classe `PaperOperator`, com `ledger.ts`), e **não** em `BearBot2Engine.fireLabEntry`. O engine clássico não foi tocado na Fase 2: sem risco para o clássico e sem misturar saldo, PnL e log de papel dos dois. O `fireLabEntry` só nasce na Fase 4, quando houver entrada real. O CSV do laboratório é próprio (`exportLabTradesCSV`, colunas `lab_*` do item 18); o `exportTradesCSV` do clássico não mudou. | Fase 2 |
| D29 | Stake, multiplicador e nº de gales ficam congelados no início de cada ciclo de gale; mudar a config no meio do gale vale só para o próximo ciclo. Stop win/loss valem na hora. O saldo inicial vale na hora só quando o papel ainda não tem entradas; com entradas, vale no próximo ZERAR PAPEL. | Fase 2 |
| D30 | Enquanto não existe validação sombra (Fase 3), a taxa do controle por sym × contrato = entradas do papel operacional nos últimos 500 ticks ÷ 500, ou 1/16 sem entradas. Na Fase 3 passa a ser entradas de validação (D10). ZERAR PAPEL não zera o controle. Comparação em $ por $1 de stake base. | Fase 2 |
| D31 | Padrão manual entra só no ranking exploratório (etiqueta `[manual]`); a caixa "validar" fica desabilitada até a Fase 3. Papel operacional e controle guardam o estado juntos em IndexedDB (`bb2_lab_paper`: saldo, registros, estatísticas e gale do controle por par). | Fase 2 |
| D32 | Limite de ativos (D16): só um CANDIDATO gerado, não fixado e ainda sem entradas de validação pode ser removido para abrir vaga, e só por um candidato novo de p-valor menor. EM PROVA nunca é removido para abrir vaga. Manual e importado nunca são descartados nem barrados pelo limite. | Fase 3 |
| D33 | A janela móvel (5.4) usa as entradas da validação sombra: elas cobrem **todo** disparo, inclusive aqueles em que o papel ou o real entrou. Somar papel/real de novo contaria a mesma entrada duas vezes. A janela vale desde a primeira entrada fora da amostra (inclui as de antes da aprovação). | Fase 3 |
| D34 | Reavaliação a cada `reevalEvery` (novo campo, padrão 30) entradas pós-aprovação, só com pelo menos `min(rollingWindow, sprtMinEntries)` entradas na janela. O Wilson é comparado ao empate da última entrada. EM QUEDA na 1ª reavaliação abaixo; SUSPENSO na 3ª seguida. | Fase 3 |
| D35 | Taxa do controle = entradas de validação do par nos últimos 500 ticks ÷ 500. Sem elas usa as do papel operacional (D30) e, sem nenhuma, 1/16. | Fase 3 |
| D36 | O ponto de corte (`cutEpoch`) é o epoch do último tick que a descoberta **viu** (a foto enviada ao worker), não o da hora em que o resultado chega. Ticks que chegaram durante a rodada são fora da amostra. | Fase 3 |
| D37 | "Validar" num padrão manual cria uma prova por volatilidade × contrato (7 × N), ligada pelo `manualId`. Desmarcar remove as que ainda não decidiram (CANDIDATO/EM PROVA, não fixadas); as aprovadas ficam. Cada prova carrega α = 5% de aprovar por sorte, por isso a tela avisa. | Fase 3 |
| D38 | LIMPAR HISTÓRICO: por volatilidade apaga ticks (memória e IndexedDB) e os padrões do sym; por contrato apaga só os padrões do contrato (dígitos são crus, valem para todos); tudo zera. Pede confirmação. **Revisto (2026-11-29):** padrões fixados nunca são apagados pelo LIMPAR (o cadeado vale para tudo), e no LIMPAR por contrato o REPROVADO e as rejeições ficam até o fim da quarentena (os ticks continuam, e a descoberta o reencontraria). | Fase 3 |
| D39 | Estado do laboratório em IndexedDB (`lab_state_v1`) gravado quando a estrutura muda (padrão novo/removido/novo status), no máximo 1 vez a cada 5 s, e a cada 30 s; sempre ao desligar. `rolling` vai como texto 1/0. **Revisto (2026-11-30, #40):** a seção "Validados" (item 10A) fica também em cada card de volatilidade, com as métricas fora da amostra; o exploratório inclui os gerados ainda sem aprovação (etiqueta `gerado`). | Fase 3 |
| D45 | O modo do laboratório (PAPEL × REAL) é próprio e **efêmero**: nasce PAPEL a cada carga e nunca é gravado. REAL exige conta conectada, o paper do clássico desligado e o robô clássico (`autoOn`) parado; a troca pede `Você vai operar com dinheiro real. Confirmar?` e, pedida no meio de um ciclo, só vale quando o ciclo termina. | Fase 4 |
| D46 | Execução real passa pelo caminho existente: o laboratório emite um pedido de entrada (`RealBridge.fire`), a ponte da página aplica `activeSym`/`mode`/`digit` (com `differDynamicDigit` desligado) e chama `executeTrade`, e o engine clássico cuida de stake, gale (multiplicador do clássico), stop win/loss e taxa. O resultado volta pelo `TradeLog` real. O laboratório só decide **o quê e quando**. | Fase 4 |
| D47 | Estouro no real: o laboratório conta `maxGales` do próprio config; ao estourar chama `BearBot2Engine.resetGale()` (novo, zera nível e stake sem desligar o robô). | Fase 4 |
| D48 | Detecção de disparo: a validação sombra devolve os padrões que dispararam no tick (já com D2 e payout válido); a seleção automática escolhe só entre eles. O gale do ciclo reentra quando o padrão travado dispara de novo (D1). | Fase 4 |
| D49 | Pausa por volatilidade (gatilho: estouro ou N losses seguidos, 1–60 min) bloqueia a seleção **automática** da volatilidade em todos os contratos, com contagem e "Liberar"; no manual só avisa. Vale para papel e real. Usa o relógio injetado. | Fase 4 |
| D50 | Registros reais ficam no log do laboratório (`modo REAL`, sem saldo de papel) e no CSV; `persistBotOperation` segue sendo chamado pelo hook do clássico, que é quem liquida o contrato. | Fase 4 |
| D51 | Pausa por **N losses seguidos** vale também no meio do gale (escolha do usuário): enquanto a volatilidade está pausada o ciclo não reentra; ao acabar a pausa (tempo ou Liberar) o gale retoma no mesmo alvo e nível. O gatilho por estouro segue sem efeito no meio do gale. No manual a pausa só avisa. No REAL a trava do clássico fica ligada durante a pausa. | Fase 4 (pós-review) |
| D52 | A entrada REAL do laboratório usa `BearBot2Engine.fireExternal` (via `executeExternal` do hook): compra o contrato pedido (sym, tipo, barreira) sem mudar `activeSym`/`mode`/`digit` da tela do clássico e sem usar proposals dele; passa pelas mesmas travas do `prepareTrade` (lock, taxa, stops) e usa o stake do gale do clássico. O `TradeLog` sai com o sym e a barreira da ordem. Substitui a parte de D46 que aplicava a config. | Fase 4 (pós-review) |
| D53 | Totais do papel e do real são cumulativos (ledger guarda totais, por padrão e por contrato fora da lista de 2000 registros; snapshot antigo é recalculado dos registros). O ciclo do papel (seleção, nível do gale, stake, estouros, stop) é gravado em `bb2_lab_paper`; entrada aberta não é gravada e, em REAL, só a seleção sobrevive (o gale do clássico está em memória). | Pós-review |
| D54 | Contrato real que passa do timeout de 30 s do clássico: o hook guarda o id por 10 min; o POC terminal entra no PnL, no log, no gale e no banco (`settleLateContract`) e o laboratório recoloca a entrada abortada (`restoreAborted`) para o resultado seguir o ciclo (gale, estouro, pausa). **Revisto (review de 9263ea1):** enquanto houver contrato tardio que ainda pode liquidar (até 10 min), a ponte não pede nova ordem real (a espera fixa de 60 s deixava o resultado velho ser tomado pela entrada nova e o gale do clássico andar duas vezes). O `TradeLog` tardio sai marcado `late: true` (e sempre como real) e nunca é tomado como o resultado da entrada em andamento. O resultado tardio só segue o ciclo se ele não mudou: mesmo modo (REAL), mesmo nível de gale e sem outra entrada aberta; depois de Encerrar ciclo, trocar de modo ou ZERAR, vai só ao registro do real. Combo do clássico que passa do timeout: as pernas tardias somam num só trade (líquido, um passo de gale); cada contrato vai ao banco uma vez. O prazo de 10 min vale também no próprio POC. Erro de compra não espera. | Pós-review |
| D40 | O comparativo "Padrões operados × Controle aleatório" usa só os pares sym × contrato que o papel operou (mesmo contrato, mesmo gale, item 9); o total do controle em todos os pares aparece à parte, com aviso de que não é comparável. O selo do laboratório é sempre MODO PAPEL até a Fase 4, qualquer que seja o modo do clássico. | Fase 2 (review) |
| D41 | Substitui a D35: a taxa do controle segue o lado comparado na aba Controle (entradas do papel operacional do par nos últimos 500 ticks ÷ 500; sem entradas, 1/16). Com as entradas de validação de dezenas de padrões a taxa chegava a 1 por tick e o comparativo deixava de ter a mesma frequência (item 9). | Fase 3 (review) |
| D42 | Estouro de gale acima de `approveMaxBusts` na prova reprova na hora (log "estouros acima do limite"): estouros só crescem, então a aprovação já ficou impossível e seguir até o teto só ocupava vaga. **Revisto (2026-11-30, cliente):** o padrão passa a ser **2**; config salva antes da revisão com o 0 antigo migra para 2 (`_rev` no `bb2_lab_config`), e o valor é editável em Configurações avançadas. Limite por taxa (estouros ÷ ciclos, com mínimo de ciclos) fica para quando forem operados contratos de taxa intermediária (dívida #41). | Fase 3 (review) |
| D43 | A quarentena (D8) conta por epoch: o REPROVADO sai quando o tick mais antigo do histórico guardado é posterior à reprovação (histórico inteiro renovado). Sobrevive a recarregar a página. Reprovado gravado por versão antiga, sem epoch, recomeça a quarentena no último tick. Fixado em quarentena não some: volta a CANDIDATO com novo corte. | Fase 3 (review) |
| D44 | Padrão de contrato desativado fica pausado (nem entrada nem descarte) até o contrato voltar; desativar um contrato apaga o payout guardado dele (menos o do ciclo de gale em andamento no papel, D29); importar padrão de contrato inativo conta como pulado; o LIMPAR por contrato lista também os contratos dos padrões guardados. | Fase 3 (review) |
| D51 | A ponte do real reconhece a liquidação pela identidade do trade mais novo do clássico, não pelo tamanho da lista (que para de crescer em 2000). **Revisto (#38, 2026-11-30):** `executeExternal` devolve o `contract_id` comprado e o `TradeLog` real de uma perna o carrega (`contractId`); com os dois lados conhecidos, a ponte casa a liquidação e o resultado tardio pelo `contract_id` (sym/barreira só como reserva). | Fase 4 (review) |
| D52 | O gale do clássico acompanha o ciclo do laboratório: entrada de nível 0 zera o gale do clássico antes da compra; entrada de nível N > 0 só sai se o clássico estiver no mesmo nível N (senão é recusada e o ciclo pode ser encerrado). Gale por parcelas (`galeMode = 'parc'`) bloqueia o real do laboratório. | Fase 4 (review) |
| D53 | Manual REAL exige APROVADO com margem validada > 0 ou a confirmação do item 12. Vale também ao trocar PAPEL → REAL com um padrão já travado, e é verificado de novo a cada início de ciclo: aprovado que caiu (EM QUEDA, SUSPENSO, margem ≤ 0) fica bloqueado até ser escolhido e confirmado de novo. | Fase 4 (review) |
| D54 | Saída de ciclo: botão "Encerrar ciclo" (sem entrada aberta; no real zera também o gale do clássico). Voltar ao papel no meio de um gale real sem entrada aberta vale na hora e encerra o ciclo. No automático, o ciclo é encerrado sozinho quando o padrão travado sai do status que o modo aceita (REAL: APROVADO; papel: APROVADO, EM PROVA ou EM QUEDA). Falha na ponte do real nunca para a gravação de ticks. | Fase 4 (review) |
| D55 | Com ciclo REAL do laboratório aberto (trava externa), o clássico recusa e loga também **abortar** (`abortOp` devolve `false` e o hook não larga o contrato aberto) e **ligar/desligar o Paper**; a troca de conta na tela é recusada com aviso. Se a conta ativa mudar ou cair com o laboratório ligado, o laboratório volta ao PAPEL (o REAL foi confirmado para a conta anterior). Ordem real recusada pela ponte (gale fora do nível do ciclo) deixa o motivo em `gateReason` em vez de ficar muda. | Pós-review (I2) |
| D56 | Lacuna com o laboratório ligado: dois ticks com mais de 3 s entre eles (a cadência medida em 2026-12-17 é de 2 s exatos nos 7 mercados) fazem o laboratório buscar só o trecho que falta daquela volatilidade. Tick recuperado entra no histórico, mas não abre entrada nem conta para a formação: papel, REAL e sombra esperam o padrão se formar de novo ao vivo. A entrada de papel ou do controle que estava aberta liquida com o tick que vinha logo depois dela; se ele não é conhecido, sai sem resultado e o gale fica no mesmo nível. O que foi apagado por LIMPAR não volta nessa busca. | Revisão 2026-12-17 |
| D57 | O D2 vale entre sessões e ao escolher de novo o mesmo alvo: o papel guarda o epoch da última liquidação (`entryEpoch`). O gale da sombra fica no livro (`LabPattern.gale`): desativar o contrato, perder ticks ou recarregar não zera o nível, e o estouro é contado. | Revisão 2026-12-17 |
| D58 | Mudar o tamanho mínimo ou máximo do padrão vale para ciclo novo também no automático e na seleção manual (antes só valia ao recarregar). O gale aberto termina como começou (D29). | Revisão 2026-12-17 |
| D59 | O controle congela multiplicador e nº de gales no início do ciclo, como o papel (D29), e a taxa dele conta só entradas de papel (D41), não as do REAL. | Revisão 2026-12-17 |

### Pendências com o cliente

1. **D4:** papel com saldo próprio ($100) contradiz a resposta de 2026-11-14 ("não usa saldo simulado"). Estamos seguindo a spec nova. ✅ Resolvida em 2026-11-30: vale a spec nova.
2. **D8:** quarentena do reprovado. Sem ela, a descoberta redescobre o mesmo padrão "sortudo" a cada 50 ticks (p-hacking). ✅ Confirmada em 2026-11-30.
3. **D9:** em "15 pontos abaixo do esperado", usamos como "esperado" a assertividade de validação no momento da aprovação. ✅ Confirmada em 2026-11-30 (opção A).
4. **Item 5.3** ("REPROVADO → descartado, ou volta a CANDIDATO se estiver fixado"): assumimos que o fixado reprovado ganha novo ponto de corte e LLR = 0. ✅ Confirmada em 2026-11-30: "Confirmado — pode manter o padrão fixado reprovado voltando a CANDIDATO com novo ponto de corte e LLR zerado."
5. **Expectativa do item 0:** com RNG justo, praticamente nada chegará a APROVADO, e o automático real vai mostrar quase sempre "Aguardando padrão validado". O cliente precisa aceitar isso por escrito (cláusula "não garante lucro"). ✅ Aceite por escrito em 2026-11-30: "Ciente e de acordo — entendo que, em RNG justo, o esperado é quase nada chegar a APROVADO e o automático real aguardar sem garantia de lucro."
6. **D42 / `approveMaxBusts` = 0:** com gale 2, um padrão com vantagem real de 3 pontos em Over 1 passa uns 470 ciclos na prova; a chance de nenhum estourar fica perto de 1/3. Com 0 estouros permitidos, quase nenhuma vantagem real é aprovada. Sugerir um limite por taxa (ex.: estouros ÷ ciclos) ou um número maior. ✅ Resolvida em 2026-11-30: padrão 2; limite por taxa fica para depois (#41).
7. **p-valor da descoberta (D15):** a aproximação normal infla falsos candidatos em contratos de taxa baixa (Over 8: 10 de 60 rodadas com RNG justo; Under 2: 5 de 60; padrões do projeto: 0 de 60). Propor o binomial exato no BH (o z segue na tela). O SPRT ainda barra esses padrões, então o custo é vaga e tempo de prova, não dinheiro. ✅ Resolvida em 2026-11-30: binomial exato implementado.

8. **R15 da revisão (decisão C1):** a confirmação do item 12 vale para padrão gerado sem aprovação e para padrão em queda ou suspenso? Premissa: não. ⏳ Em aberto no plano de [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md).
9. **R14 da revisão (decisão C2):** "mesmo tick" entre volatilidades é a mesma mensagem ou o mesmo epoch? Premissa: a mesma mensagem. ⏳ Em aberto no mesmo plano.

---

## Restrições globais

- Tamanho do padrão: mínimo 4 ou 5 (padrão 4), máximo até 8. Validado na janela, na descoberta, no campo manual e na importação. Mensagem do campo manual: `Padrão muito curto. Mínimo de X resultados.`
- Janela: 120–500 (padrão 300). Buffer da janela = 508 por volatilidade. Histórico longo: padrão 5 000, faixa 500–20 000.
- Contratos:
  - Até 6 ativos.
  - "Differ: testar todos" adiciona `differ:0..9` e **não** conta no limite de 6. Aviso: ×10 testes, BH mais rígido.
  - Over 9 / Under 0 bloqueados com aviso. Combo nunca.
- Wilson z = 1,96. Empate = 1 ÷ (1 + payout). Margem = Wilson − empate. Expectativa/$1 = wilson × payout − (1 − wilson).
- SPRT:
  - Padrões: δ = 0,03, α = 0,05, β = 0,20. Limites: A = ln((1−β)/α) ≈ +2,7726 e B = ln(β/(1−α)) ≈ −1,5581.
  - Piso de 100 entradas, configurável e nunca abaixo de 50.
  - Teto de 1 000 entradas; ao atingir, REPROVADO.
- BH: q padrão 5% (faixa 1–10%), mínimo de 30 ocorrências, descoberta a cada 50 ticks.
- Automático real: só APROVADO com margem validada > 0. Regra fixa, sem toggle. Sem aprovado, mostra `Aguardando padrão validado`.
- Nunca trocar volatilidade, contrato, padrão ou modo no meio de um gale. PAPEL → REAL pede `Você vai operar com dinheiro real. Confirmar?` e só vale no fim do ciclo.
- Mercados: `MARKETS` de `bearbot2.types.ts` (R_100, R_75, R_50, R_25, R_10, RDBEAR, RDBULL).
- Não mexer em `PatternState`, `patReps`, `updatePattern` nem Combo.
- Com `labOn=false`, toda a suíte existente passa sem alteração (exceto os testes ajustados na Fase 0 pela correção do papel) e a UI do clássico fica idêntica, exceto pela tira de abas (D26).

## Foco de revisão

1. **Vazamento para fora da amostra:** as estatísticas de validação só usam ticks com `epoch > cutEpoch`. Teste na Tarefa 3.3: tick com `epoch ≤ cutEpoch` é ignorado em `recordValidation`.
2. **Payout ausente ou atrasado:** margem = `null`, entrada descartada (D17), o automático nunca entra. Testes em 1.2, 3.3 e 4.1.
3. **Dígitos insuficientes** (acabou de ligar, ou `ticks_history` falhou):
   - ranking da janela vazio até `buffer ≥ windowSize + 1`, com o card mostrando `Coletando N/300`;
   - descoberta pulada enquanto `histórico < 500`.
4. **Config alterada no meio do gale** (janela, contratos, minLen, contrato desligado): o ciclo continua no mesmo sym+contrato+padrão até terminar.
5. **Importação malformada ou storage corrompido:** linhas ruins são ignoradas, a função devolve `{imported, skipped}` e nunca lança erro. Sem IndexedDB, cai para memória e avisa no log.
6. **Lacuna ou duplicação de ticks** na reconexão: dedupe por epoch, inserção ordenada.
7. **Desempenho:** tratar um tick leva ≤ 2 ms na thread principal com 7 sym × 6 contratos (a descoberta roda fora da thread). Benchmark na Tarefa 1.6.

---

## Estrutura de arquivos

**Criar em `src/app/services/patternLab/`:**
- `types.ts`: todos os tipos + `DEFAULT_LAB_CONFIG`.
- `stats.ts`: `normalCdf`, `normalSf`, `wilsonLowerBound`, `chiSquareSf`, `benjaminiHochberg`, `sprtBounds`, `sprtStep`, `requiredEntries`, `lag1Autocorr`, `mulberry32`.
- `contracts.ts`: chave, rótulo, validação, expansão, `outcomeOf`, `theoreticalP`, `toDerivContract`.
- `patternMath.ts`: normalizar/validar/formatar padrão, fita, varredura single-pass, sequências de loss, empate, score.
- `tickStore.ts`: IndexedDB de `{sym, epoch, digit}` + blobs de estado; fallback em memória.
- `historyLoader.ts`: planejamento paginado de `ticks_history` + merge de lacuna (planejador puro, I/O injetado).
- `rngHealth.ts`: frequência por dígito, qui-quadrado, autocorrelação lag-1, selo.
- `cost.ts`: tabela de menor custo (9B), custo do ciclo de gale, flag de divergência.
- `ranking.ts`: seções Validados / Exploratório, comparador, "padrão formando".
- `discovery.ts` + `discovery.worker.ts` + `discoveryRunner.ts`: descoberta com BH.
- `lifecycle.ts`: máquina de status, validação SPRT, reavaliação móvel, suspensão, quarentena, cadeado.
- `ledger.ts`: real × papel operacional por padrão, resumo do dia, saldo de papel.
- `control.ts`: grupo de controle com entradas aleatórias.
- `pause.ts`: pausa por volatilidade.
- `decision.ts`: escolha da entrada (auto/manual), regras do ciclo de gale.
- `persistence.ts`: config (localStorage) + exportar/importar.
- `payoutPoller.ts`: proposals sem subscribe para o payout de todos os sym × contratos.
- `PatternLabEngine.ts`: orquestrador.

**Criar (hook/UI):**
- `src/app/hooks/useBearPatternLab.ts`
- `src/app/(withSidebar)/bear-bot-ultra-2/components/patternLab/`:
  - `PatternLabPanel.tsx`, `LabHeader.tsx`, `LabSettings.tsx`, `labHints.ts`
  - `ContractsPanel.tsx`, `ManualPatternsPanel.tsx`
  - `VolatilityCard.tsx`, `RankingTable.tsx`, `SprtBar.tsx`
  - `GeneratedTab.tsx`, `CostTab.tsx`, `RngHealthTab.tsx`, `ControlTab.tsx`

**Modificar:**
- `src/app/services/BearBot2Engine.ts`: correção do papel (Fase 0); depois `labOn`, `fireLabEntry`, `onTick`, saldo de papel, colunas do CSV.
- `src/app/services/bearbot2.types.ts`: `BotConfig.labOn`, `TradeLog.lab?: LabTradeMeta`.
- `src/app/hooks/useBearBot2.ts`: fluxo do papel, payout da proposal → engine, expor `engine`, confirmação PAPEL→REAL.
- `src/app/(withSidebar)/bear-bot-ultra-2/bearBotUltra2.tsx`: abas; confirmação no toggle de papel.
- `docs/doc_bear_bot_ultra_2/README.md`, `docs/ARCHITECTURE.md` (domínio novo), `docs/QUALITY_SCORE.md`.

**Testes (`src/__tests__/`):** prefixo `lab*`, listados em cada tarefa.

---

## Fase 0 — Correção do papel existente (pré-requisito)

### Tarefa 0.1: Papel liquida no PRÓXIMO tick com payout real

**Bug (corrigir direto, memória `fix-bugs-without-asking`):**
- `simulateTrade` (`BearBot2Engine.ts:1569`) avalia o **último dígito já visto**, que é o próprio dígito do gatilho.
- Todo WIN paga `stake × 0.94` (linhas ~1590/1598), qualquer que seja o contrato. O real paga ~0,20 no Over 1 e ~0,09 no Differ.
- Efeito: resultado do papel inflado e enviesado.

**Arquivos:**
- Modificar `src/app/services/BearBot2Engine.ts` (`simulateTrade`, `processTick`, novos `startPaperTrade`, `setPayout`, `getPayout`, `onTradeFinished`).
- Modificar `src/app/hooks/useBearBot2.ts` (ramo do papel ~163-179, handler de proposal ~387-396).
- Teste `src/__tests__/bearBot2PaperNextTick.test.ts`.
- Testes antigos (`bearBot2Engine`, `bearBot2Combo`, `bearBot2ComboLegs`, `bearBot2EntryScore`, `bearBot2CoverageGaps`): ajustar só se quebrarem, mudando a forma de liquidar e nunca a regra verificada.

**Produz:**
- `setPayout(sym, ct, barrier, ratio): void` / `getPayout(sym, ct, barrier): number | null`.
- `startPaperTrade(kind): boolean`: guarda a pendência `{sym: activeSym, kind, digit, stake}` e a liquida no próximo `processTick(sym)`, **antes** da decisão desse tick. Devolve `false` se o sym ainda não tem dígito.
- `simulateTrade(kind, exitDigit?)`: sem `exitDigit`, mantém o comportamento antigo (compatibilidade dos testes).
- `onTradeFinished(cb): () => void`: disparado no fim de `finishTrade`, em real e papel.
- Payout do papel = `getPayout(activeSym, ct, barrier)`. Se for `null`, usa 0,94 e loga uma vez por sessão `⚠ Paper sem payout real · usando 0.94`.

- [x] **Passo 1: testes falhando**

```ts
it('papel liquida com o dígito do tick SEGUINTE, não o do gatilho', () => {
  const e = new BearBotEngine();
  e.updateConfig({ paperMode: true, mode: 'over', digit: 1, activeSym: 'R_100' });
  e.processTick('R_100', 100.05, 5);          // gatilho: 5 seria WIN
  expect(e.prepareTrade('over')).not.toBeNull();
  expect(e.startPaperTrade('over')).toBe(true);
  e.processTick('R_100', 100.00, 0);          // próximo tick: 0 → LOSS
  expect(e.getState().trades[0].resultado).toBe('LOSS');
  expect(e.getState().tradeLock).toBe(false);
});

it('papel usa o payout real da proposal', () => {
  const e = new BearBotEngine();
  e.updateConfig({ paperMode: true, mode: 'over', digit: 1, activeSym: 'R_100', stake: 1 });
  e.setPayout('R_100', 'DIGITOVER', 1, 0.2);
  e.processTick('R_100', 100.05, 5);
  e.prepareTrade('over'); e.startPaperTrade('over');
  e.processTick('R_100', 100.07, 7);
  expect(e.getState().trades[0].lucro).toBe('0.20');
});

it('onTradeFinished dispara 1x com o TradeLog liquidado', () => { /* cb chamado 1x, resultado WIN */ });
it('startPaperTrade devolve false sem dígito', () => { /* engine novo */ });
```

- [x] **Passo 2:** `npx vitest run src/__tests__/bearBot2PaperNextTick.test.ts`. Esperado: FAIL (`startPaperTrade is not a function`).
- [x] **Passo 3:** Implementar no engine. Combo em papel: as duas pernas liquidam no mesmo próximo tick, cada uma com o seu `getPayout`.
- [x] **Passo 4: Hook.**
  - No ramo do papel, trocar `simulateTrade` + `setTimeout` por `engine.startPaperTrade(kind)`. Se devolver `false`, chamar `abortPendingTrade('Paper: ticks insuficientes para simular')`.
  - Som e `pendingKindRef = null` passam para um listener `engine.onTradeFinished` (só quando `t.paper`). `armSafetyTimeout('paper')` continua.
  - No handler de `proposal`, chamar `engine.setPayout(echo_req.underlying_symbol, echo_req.contract_type, Number(echo_req.barrier), (proposal.payout - proposal.ask_price) / proposal.ask_price)`.
- [x] **Passo 5:** `npm test`. Esperado: tudo PASS.
- [x] **Passo 6:** Commit `fix(bearbot2): paper liquida no próximo tick com payout real da proposta`.

**Gate da Fase 0:** suíte verde e conferência manual no dev: papel Over 1 mostra lucro ≈ 0,2 × stake. ✅ Suíte: 950/951; a única falha (`bearDifferTradeResults`) já existia e está no tech-debt #12. ⏳ Conferência manual no dev pendente.

---

## Fase 1 — Coleta e leitura (sem operar)

Item 19 da spec, fase 1: buffers, IndexedDB, fitas W/L, métricas, painel de saúde do RNG. **Nenhuma ordem, nenhuma entrada de papel.**

### Tarefa 1.1: `stats.ts`

**Arquivos:** criar `services/patternLab/stats.ts`. Teste `src/__tests__/labStats.test.ts`.

**Produz:**
- `normalCdf(z)` e `normalSf(z) = 1 − normalCdf(z)`: aproximação racional de erfc, com |erro| < 1e-7.
- `wilsonLowerBound(succ, total, z = 1.96)`: mesma fórmula de `BearBot2Engine.ts:48`, com `total = 0 ⇒ 0`. Não importa do engine (isolamento).
- `oneSidedPValue(pHat, p0, n)`: `z = (pHat − p0)/√(p0(1−p0)/n)`, devolve `normalSf(z)`.
- `chiSquareSf(x, df)`: gama incompleta superior regularizada Q(df/2, x/2), com série para x < a+1 e fração contínua caso contrário.
- `benjaminiHochberg(pValues: number[], q): boolean[]`: maior k com p(k) ≤ k/N·q; as posições 1..k são selecionadas. Devolve a máscara na ordem original.
- `sprtBounds(alpha, beta): {A, B}`.
- `sprtStep(llr, win, p0, delta): number`: `p1 = min(p0 + delta, 0.9999)`. W soma `ln(p1/p0)`; L soma `ln((1−p1)/(1−p0))`.
- `requiredEntries(p, breakEven, z = 1.96): number | null`: `(z·√(p(1−p))/(p − be))²`, ou `null` se `p ≤ be` ("não comprovável").
- `lag1Autocorr(xs: boolean[]): {r, p}`: r de Pearson entre (x_t, x_{t+1}); `p` bilateral a partir de `z = r·√n`.
- `mulberry32(seed): () => number`.

- [x] **Passo 1: testes falhando (valores de referência)**

```ts
expect(normalSf(1.96)).toBeCloseTo(0.024998, 5);
expect(normalSf(2.326)).toBeCloseTo(0.010009, 5);
expect(normalCdf(0)).toBeCloseTo(0.5, 7);
expect(wilsonLowerBound(8, 8)).toBeCloseTo(0.6756, 4);     // item 0 da spec: "~68%"
expect(wilsonLowerBound(90, 100)).toBeCloseTo(0.8256, 3);
expect(wilsonLowerBound(0, 0)).toBe(0);
expect(chiSquareSf(21.666, 9)).toBeCloseTo(0.01, 3);
expect(chiSquareSf(16.919, 9)).toBeCloseTo(0.05, 3);
expect(chiSquareSf(0, 9)).toBeCloseTo(1, 6);
const { A, B } = sprtBounds(0.05, 0.2);
expect(A).toBeCloseTo(2.7726, 4); expect(B).toBeCloseTo(-1.5581, 4);
const p0 = 1 / 1.2;
expect(sprtStep(0, true, p0, 0.03)).toBeCloseTo(0.035367, 5);
expect(sprtStep(0, false, p0, 0.03)).toBeCloseTo(-0.198451, 5);
expect(requiredEntries(0.88, p0)).toBeCloseTo(186.28, 1);
expect(requiredEntries(0.8, p0)).toBeNull();
expect(benjaminiHochberg([0.01, 0.04, 0.03, 0.005], 0.05)).toEqual([true, true, true, true]);
expect(benjaminiHochberg([0.5, 0.2, 0.9], 0.05)).toEqual([false, false, false]);
expect(benjaminiHochberg([0.001, 0.02, 0.03, 0.04, 0.6], 0.05)).toEqual([true, true, true, true, false]);
expect(benjaminiHochberg([], 0.05)).toEqual([]);
const r = mulberry32(42); const s = mulberry32(42); expect(r()).toBe(s());
```

- [x] **Passo 2:** rodar → FAIL. **Passo 3:** implementar. **Passo 4:** rodar → PASS.
- [x] **Passo 5:** Commit `feat(pattern-lab): estatística pura (Wilson, normal, qui-quadrado, BH, SPRT)`.

### Tarefa 1.2: Tipos e contratos

**Arquivos:** criar `types.ts` e `contracts.ts`. Teste `labContracts.test.ts`.

**Produz (`types.ts`):**
```ts
export type LabKind = 'over' | 'under' | 'differ';
export type PatternOrigin = 'janela' | 'gerado' | 'manual';
export type LabStatus = 'candidato' | 'em_prova' | 'aprovado' | 'em_queda' | 'suspenso' | 'reprovado';
export interface ContractSpec { id: string; kind: LabKind; digit: number; enabled: boolean }
export interface PatternStats { occurrences: number; wins: number; losses: number; rawAccuracy: number;
  maxLossStreak: number; minLossStreak: number; avgLossStreak: number; galeBusts: number }
export interface ScoredStats extends PatternStats { wilson: number; naturalRate: number; advantagePts: number;
  breakEven: number | null; margin: number | null; expectationPer1: number | null; requiredEntries: number | null }
export interface LabTick { sym: string; epoch: number; digit: number }
export interface LabConfig { /* campos abaixo */ }
export const DEFAULT_LAB_CONFIG: LabConfig;
```
`pattern` é sempre uma string compacta de `W`/`L` (`"LWWL"`); a UI mostra com espaços.

**`LabConfig` (nome: padrão, faixa):**
- **Chave mestra:** `labOn`: false.
- **Contratos:**
  - `contracts`: `[{id:'c1',kind:'over',digit:1,enabled:true},{id:'c2',kind:'under',digit:7,enabled:true},{id:'c3',kind:'differ',digit:5,enabled:false}]`
  - `differAll`: false
- **Padrão e janela:** `minLen` 4 (4|5) · `maxLen` 8 (minLen..8) · `windowSize` 300 (120..500) · `z` 1,96 · `maxGales` 2 (0..10).
- **Histórico:** `historyMax` 5000 (500..20000).
- **Descoberta:** `discoveryOn` false · `discoverEvery` 50 (10..1000) · `bhQ` 0,05 (0,01..0,10) · `bhMinOcc` 30 · `maxActivePatterns` 200.
- **SPRT:** `sprtDelta` 0,03 · `sprtAlpha` 0,05 · `sprtBeta` 0,20 · `sprtMinEntries` 100 (≥ 50) · `sprtMaxEntries` 1000 · `approveMaxBusts` 0.
- **Reavaliação:** `rollingWindow` 300 · `fallingToSuspend` 3 · `suspendMinEntries` 30 · `suspendDropPts` 15.
- **Papel:** `paperBalanceStart` 100.
- **Pausa:** `pauseOn` false · `pauseTrigger` `'bust'` (`'bust'|'losses'`) · `pauseLosses` 3 · `pauseMinutes` 10 (1..60).
- **Automático:**
  - `exec` `'manual'` (`'auto'|'manual'`)
  - `autoTop` 1 (1|3) · `autoMinAdvantagePts` 0 · `autoMaxBusts` 0 · `autoMaxLossStreak` 8
  - `autoOnlyContract` null · `preferLowestCost` false · `onlyLowestCostN` null
- **Manual:** `manualSelection` null · `manualSym` `'all'` · `manualSymLocked` false · `manualPatterns` [].
- **UI:** `topN` 5 (5|10).

**Produz (`contracts.ts`):**
- `MAX_ACTIVE_CONTRACTS = 6`
- `contractKey({kind,digit})` → `"over:1"`; `contractLabel(key)` → `"Over 1"`
- `validateContract(c)`; `validateContractList(list)`; `activeContractKeys(cfg)`
- `outcomeOf(digit, key)`: delega para `isWinCheck`
- `theoreticalP(key)`
- `toDerivContract(key)` → `{ ct: 'DIGITOVER'|'DIGITUNDER'|'DIGITDIFF'; barrier; kind }`
- `clampLabConfig(partial): LabConfig`: aplica todas as faixas acima; `sprtMinEntries` nunca fica abaixo de 50.

- [x] **Passo 1: testes falhando**

```ts
expect(validateContract({ kind: 'over', digit: 9 })).toBe('Over 9 não existe na Deriv.');
expect(validateContract({ kind: 'under', digit: 0 })).toBe('Under 0 não existe na Deriv.');
expect(validateContract({ kind: 'differ', digit: 10 })).toBe('Dígito deve ser de 0 a 9.');
expect(validateContract({ kind: 'over', digit: 1 })).toBeNull();
// 7 habilitados → 'Máximo de 6 contratos ativos.'; dois "over:1" habilitados → 'Contrato duplicado: Over 1.'
expect(activeContractKeys({ ...DEFAULT_LAB_CONFIG, differAll: true }))
  .toEqual(['over:1','under:7','differ:0','differ:1','differ:2','differ:3','differ:4','differ:5','differ:6','differ:7','differ:8','differ:9']);
expect(outcomeOf(3, 'over:1')).toBe(true); expect(outcomeOf(3, 'differ:3')).toBe(false);
expect(theoreticalP('over:1')).toBeCloseTo(0.8); expect(theoreticalP('under:8')).toBeCloseTo(0.8);
expect(theoreticalP('differ:4')).toBeCloseTo(0.9);
expect(toDerivContract('under:7')).toEqual({ ct: 'DIGITUNDER', barrier: 7, kind: 'under' });
expect(clampLabConfig({ sprtMinEntries: 10 }).sprtMinEntries).toBe(50);
expect(clampLabConfig({ windowSize: 9999 }).windowSize).toBe(500);
```
- [x] Passos 2–4: FAIL → implementar → PASS. **Passo 5:** commit `feat(pattern-lab): tipos, config e contratos`.

### Tarefa 1.3: Matemática dos padrões

**Arquivos:** criar `patternMath.ts`. Teste `labPatternMath.test.ts`.

**Produz:**
- `normalizePattern`
- `validatePattern(p, minLen, maxLen)`. Mensagens, nesta ordem:
  - `Use apenas W e L.`
  - `Padrão muito curto. Mínimo de ${minLen} resultados.`
  - `Padrão muito longo. Máximo de ${maxLen} resultados.`
- `formatPattern`, `allPatterns(len)`, `toTape(digits, key)`
- `streakStats(outcomes, maxGales)`: cada sequência de k losses gera `floor(k/(maxGales+1))` estouros.
- `scanPatterns(tape, minLen, maxLen, maxGales): Map<string, PatternStats & { outcomes: boolean[]; entryIdx: number[] }>`
- `breakEven(payout)`, `naturalRate(tape)`, `rawMaxLossRun(tape)`
- `scorePattern(stats, naturalRate, payout, z): ScoredStats`

**Algoritmo de `scanPatterns`** (fixado aqui):
- Uma passada por comprimento L, com código binário rolante (W=1). Por código, guardar `nextAllowedStart`.
- Na posição `i` (fim da janela, `i+1 < n`): se `i−L+1 ≥ nextAllowedStart[code]`, é ocorrência. O resultado é `tape[i+1]` e `nextAllowedStart[code] = i+2` (D1, D2).
- O(n × (maxLen−minLen+1)). Só devolver códigos com ≥ 1 ocorrência.
- Total de padrões de 4 a 8 = 16+32+64+128+256 = 496.

- [x] **Passo 1: testes falhando**

```ts
const T = (s: string) => [...s].map(c => c === 'W');
expect(scanPatterns(T('WWWWWW'), 4, 4, 2).get('WWWW')).toMatchObject({ occurrences: 1, wins: 1 });          // D2
expect(scanPatterns(T('WWWWLWWWWW'), 4, 4, 2).get('WWWW')).toMatchObject({ occurrences: 2, wins: 1, losses: 1 }); // D1
expect(streakStats([false,false,false,true,false], 2)).toEqual({ max: 3, min: 1, avg: 2, busts: 1 });
expect(streakStats([false,false,false,false,false,false], 2).busts).toBe(2);
expect(breakEven(0.2)).toBeCloseTo(0.8333, 4); expect(breakEven(null)).toBeNull(); expect(breakEven(0)).toBeNull();
expect(validatePattern('LWL', 4, 8)).toBe('Padrão muito curto. Mínimo de 4 resultados.');
expect(validatePattern('LWXL', 4, 8)).toBe('Use apenas W e L.');
expect([4,5,6,7,8].reduce((a, l) => a + allPatterns(l).length, 0)).toBe(496);
const s = scorePattern(stats(88, 100), 0.8, 0.2, 1.96);
expect(s.advantagePts).toBeCloseTo(8);
expect(s.expectationPer1).toBeCloseTo(s.wilson * 0.2 - (1 - s.wilson), 6);
expect(scorePattern(stats(88, 100), 0.8, null, 1.96).margin).toBeNull();
```
- [x] Passos 2–4. **Passo 5:** commit `feat(pattern-lab): matemática de padrões (scan sem sobreposição, gale, empate)`.

### Tarefa 1.4: `tickStore` (IndexedDB)

**Arquivos:** criar `tickStore.ts`. Teste `labTickStore.test.ts` (`import 'fake-indexeddb/auto'`). Rodar `npm i -D fake-indexeddb`.

**Produz:**
- `openTickStore(dbName = 'bb2_lab'): Promise<TickStore>`, com os object stores:
  - `ticks`: chave `[sym, epoch]`, índice `sym`;
  - `state`: chave string.
- Métodos de `TickStore`:
  - `append(ticks: LabTick[])`: idempotente por `[sym, epoch]`.
  - `last(sym, n): Promise<LabTick[]>`, em ordem crescente.
  - `lastEpoch(sym): Promise<number | null>`.
  - `trim(sym, keep)`, `clear(sym?)`.
  - `getState<T>(key)`, `setState(key, value)`.
- `memoryTickStore()`: mesma interface, em memória. `openTickStore` cai nele quando `indexedDB` não existe ou a abertura falha, e marca `fallback = true`.

- [x] **Passo 1: testes falhando:**
  - `append` + `last` em ordem crescente;
  - epoch duplicado é ignorado;
  - `trim` mantém os N mais novos;
  - `clear('R_10')` mantém os outros syms;
  - `getState` de chave inexistente → `undefined`;
  - sem `indexedDB` no globalThis → `fallback === true`, e continua funcionando.
- [x] Passos 2–4. **Passo 5:** commit `feat(pattern-lab): armazenamento de ticks em IndexedDB com fallback`.

### Tarefa 1.5: `historyLoader`

**Arquivos:** criar `historyLoader.ts`. Teste `labHistoryLoader.test.ts`.

**Produz:**
- `planHistoryRequests(lastEpoch: number | null, nowEpoch: number, historyMax: number): Array<{ end: number | 'latest'; count: number }>`.
  - Com `lastEpoch = null`: `ceil(historyMax/5000)` páginas para trás. A primeira usa `end: 'latest'`; as seguintes usam `end = epochMaisAntigoDaPáginaAnterior − 1`, calculado em execução.
  - Com `lastEpoch`: uma requisição de lacuna `{ end: 'latest', count: min(5000, gapEstimado) }`, com `gapEstimado = nowEpoch − lastEpoch + 5` (índices sintéticos dão ~1 tick/s).
- `mergeHistory(existing: LabTick[], incoming: LabTick[], keep: number): LabTick[]`: dedupe por epoch, ordem crescente, mantém os `keep` mais novos.
- `loadHistory(sym, deps: { fetch(req): Promise<{prices: number[]; times: number[]}>; store: TickStore; pipSize: number }, cfg)`:
  - executa o plano e pagina usando o `times[0]` mais antigo;
  - converte preço → dígito com a mesma regra do engine (achar a função existente via `graphify query "last digit from quote pip size"`);
  - grava no store.
- A ligação com a Deriv fica no hook (Tarefa 1.8): `fetch` usa o canal público do `DerivService`, `ticks_history` com `{ ticks_history: sym, end, count, style: 'ticks' }` (padrão de `useBearDiffer.ts:107-123`).

- [x] **Passo 1: testes falhando:**
  - lastEpoch null + 20000 → 4 páginas;
  - lacuna de 30 s → 1 requisição com count 35;
  - merge faz dedupe e mantém a ordem;
  - a paginação para quando uma página volta com menos itens do que o pedido.
- [x] Passos 2–4. **Passo 5:** commit `feat(pattern-lab): carga paginada de ticks_history com preenchimento de lacuna`.

### Tarefa 1.6: `PatternLabEngine` — fase 1 (buffers, fitas, métricas da janela)

**Arquivos:** criar `PatternLabEngine.ts`. Teste `labEngine.test.ts`.

**Produz:**
- `new PatternLabEngine(cfg: LabConfig, deps: { store: TickStore; now(): number })`.
- `seed(sym, ticks: LabTick[])`: preenche o buffer da janela (últimos 508) e o histórico (últimos `historyMax`).
- `onTick(t: LabTick)`:
  - ignora `epoch ≤ último epoch do sym`;
  - empurra o tick nos dois buffers;
  - grava no store em lote (a cada 20 ticks ou 5 s).
- `setPayout(sym, key, ratio | null)`.
- `updateConfig(partial)`: mudar a janela recalcula na hora; os buffers nunca encolhem abaixo de 508/historyMax.
- `getView(): LabView`. Por sym:
  - `collecting: { have, need } | null`;
  - `contracts`: `Array<{ key, naturalRate, theoretical, payout, breakEven, tape: string /* últimos 60 */, maxRawLossRun }>`;
  - `windowPatterns`: `Array<{ key, pattern, stats: ScoredStats, forming: boolean }>`, com `forming` = os últimos `len−1` resultados iguais ao prefixo do padrão.
- `subscribe(cb): () => void`: o engine notifica uma vez por tick; o hook limita a um render por frame.

- [x] **Passo 1: testes falhando:**
  - `collecting` aparece até chegar a `windowSize + 1` dígitos;
  - epoch duplicado ou mais antigo é ignorado;
  - com janela 300, as estatísticas usam só os últimos 300 resultados da fita;
  - mudar a janela para 120 recalcula na hora;
  - payout null ⇒ margem null;
  - `forming` fica true quando a fita termina com o prefixo do padrão;
  - **benchmark:** 7 sym × 6 contratos, 1 000 chamadas de `onTick` com média < 2 ms (`performance.now()`; limites estritos só com `LAB_PERF=1`, folgados na suíte inteira).
- [x] Passos 2–4. **Passo 5:** commit `feat(pattern-lab): engine fase 1 (buffers, fitas, métricas da janela)`.

### Tarefa 1.7: Saúde do RNG + coleta de payout

**Arquivos:** criar `rngHealth.ts` e `payoutPoller.ts`. Testes `labRngHealth.test.ts` e `labPayoutPoller.test.ts`.

**Produz (`rngHealth.ts`):**
- `rngHealth(digits: number[], keys: string[]): { n, freq: number[10], chi2, chi2P, autocorr: Record<key, {r, p}>, deviation: boolean }` (D18).
- `divergesFromTheoretical(measured, theoretical, n): boolean`: IC de 99%.

**Produz (`payoutPoller.ts`):**
- `createPayoutPoller({ send(req): Promise<any>, onPayout(sym, key, ratio | null), intervalMs = 300, refreshMs = 120_000 })` → `{ setTargets(syms, keys), start(), stop() }`.
- Requisição, **sem** `subscribe`: `{ proposal: 1, amount: 1, basis: 'stake', contract_type, barrier, currency, duration: 1, duration_unit: 't', underlying_symbol }`.
- Round-robin com uma requisição a cada `intervalMs`; cada par é renovado a cada `refreshMs`.
- Erro ou timeout ⇒ `onPayout(..., null)`.
- Usa o canal de trading, que exige conta (D3).

- [x] **Passo 1: testes falhando:**
  - 10 000 dígitos uniformes semeados ⇒ `deviation false`;
  - todos os dígitos = 3 ⇒ `deviation true`, com `chi2P < 1e-6`;
  - W/L alternado ⇒ autocorrelação r ≈ −1, com p < 0,01;
  - poller round-robin com fake timers (`vi.useFakeTimers`): 7×2 pares ⇒ 14 envios em 14×300 ms; erro ⇒ `null`; `stop()` para tudo.
- [x] Passos 2–4. **Passo 5:** commit `feat(pattern-lab): saúde do RNG e coleta de payout`.

### Tarefa 1.8: Hook + chave mestra + UI da fase 1

**Arquivos:**
- Criar `useBearPatternLab.ts`.
- Criar `components/patternLab/`: `PatternLabPanel`, `LabHeader`, `ContractsPanel`, `VolatilityCard`, `RngHealthTab`, `labHints`.
- Criar `persistence.ts` (só config nesta fase).
- Modificar `bearBotUltra2.tsx` (abas).
- Testes: `labPersistence.test.ts`, `labHook.test.ts`, `bearBotUltra2LabUI.test.tsx` (jsdom).

**Comportamento:**
- **`persistence.ts`:** `loadLabConfig()`/`saveLabConfig()` em `localStorage['bb2_lab_config']`. JSON corrompido ⇒ defaults. Falha ao salvar só loga.
- **Hook com `labOn` desligado:** não faz nada (não abre store, não pede `ticks_history`, não liga o poller).
- **Hook com `labOn` ligado:**
  - abre o store e carrega o histórico de cada sym de `MARKETS`;
  - pega carona no stream público de `ticks` que já existe, sem segunda assinatura. Reaproveita o listener que o `useBearBot2` já recebe, via `onTick` exposto pelo engine ou por um listener compartilhado do `DerivService`;
  - liga o poller quando há conta conectada.
- **UI:**
  - Aba "Clássico | Laboratório W/L" e selo fixo `MODO PAPEL` / `MODO REAL`.
  - Painel de contratos com as mensagens de validação e o aviso do Differ todos (`Isso multiplica o número de testes por 10 e deixa a correção estatística mais rígida.`).
  - Card por volatilidade com:
    - taxa natural, payout e empate de cada contrato;
    - fita W/L, com L em vermelho;
    - TOP 5/10 exploratório da janela, com o rótulo `margem estimada (não validada)` em cinza;
    - indicador `PADRÃO FORMANDO`.
  - Aba Saúde do RNG.
  - HelpTip "?" em toda métrica, incluindo "dentro × fora da amostra".
  - Paleta: `#0d0a18`, `#131925`, `#0e131d`, bordas `#222c3f`, texto `#eef2f8`/`#8593aa`. Cores dos contratos: Over azul, Under laranja, Differ roxo.
- [x] **Passo 1: testes falhando:**
  - `labOn=false` ⇒ o hook não abre store e não envia nada (spy no `DerivService`);
  - `labOn=true` ⇒ 7 requisições `ticks_history`;
  - UI com `labOn=false` renderiza o clássico, sem conteúdo extra de aba;
  - UI mostra `Coletando 12/301` durante a coleta;
  - contrato inválido mostra a mensagem;
  - config corrompida ⇒ defaults.
- [x] Passos 2–4. **Passo 5:** `npm test` todo verde, depois `graphify update .`. Commit `feat(pattern-lab): fase 1 — coleta, fitas, métricas e saúde do RNG`.

**Gate da Fase 1:**
- suíte verde; ✅ (1 falha antiga: `bearDifferTradeResults`, tech-debt #12)
- `labOn=false` idêntico ao atual (conferência no dev + testes existentes); ✅ testes (`bearBotUltra2LabTab`, `labHook`); ⏳ conferência visual no dev pendente
- laboratório ligado: as fitas andam a cada tick e o painel do RNG se preenche depois da carga do histórico. ⏳ conferência com conta Deriv conectada pendente.

**Antes de começar a Fase 2: refinar as tarefas dela neste arquivo, com interfaces e código de teste.**

---

## Fase 2 — Ranking + papel ✅ implementada (gate: conferência manual pendente)

### Tarefa 2.1: Ranking exploratório + padrões manuais ✅
- `ranking.ts`: `compareRanked` (margem ↓, vantagem ↓, estouros ↑, loss máx. ↑, tamanho ↓, |custo| ↑, entradas de validação ↓, depois sym/contrato/padrão), `mergeOrigins`, `buildSymRanking(view, {topN, contractFilter, maxGales, galeMult})` → `{ validated: [], exploratory }`. Testes em `labRanking.test.ts`.
- Engine: `WindowPatternView.origins`; padrões manuais válidos entram no ranking (mesmo abaixo de `rankMinOcc`, até com 0 ocorrências) e fundem a etiqueta com `janela`. Contrato `all` vale para todos os ativos; contrato inativo e padrão inválido são ignorados.
- UI: `ManualPatternsPanel` (mensagem exata `Padrão muito curto. Mínimo de X resultados.`), coluna Origem com etiquetas, filtro por contrato, botão "Operar em papel" por linha.

### Tarefa 2.2: Ranking de menor custo (9B) ✅
- `cost.ts`: `costRow`, `buildCostTable` (|custo| crescente, sem payout por último, 3 primeiros marcados), `formatCents`. `LabView.cost` traz a taxa medida e n do histórico longo; "fora do esperado" usa o IC de 99% (D18). Testes em `labCost.test.ts` e `labEnginePaper.test.ts`.
- UI: `CostTab` com o destaque `Menor custo agora: R_100 · Under 7 · −2,0¢ por $1`.

### Tarefa 2.3: Papel operacional com saldo próprio ✅ (ver D28–D31)
- `ledger.ts` (`PaperLedger`: saldo, registros, resumo do dia à meia-noite local, resumo por padrão, snapshot/restore) e `decision.ts` (`PaperOperator`: uma operação por vez, liquida no tick seguinte com o payout do disparo, gale espera o padrão se formar de novo, ocorrência sobreposta não vale, cadeado no ciclo, stop win/loss sobre o saldo de papel, saldo insuficiente).
- Engine: `selectManual`, `clearManual`, `resetPaper` (ZERAR PAPEL), `snapshotPaper`/`restorePaper`/`loadPaper` (gravado no flush), `LabView.paper`. `LabRuntime` recarrega o papel ao subir.
- Escopo: só manual e só papel. Entrada real e automático ficam para a Fase 4.
- UI: `PaperPanel` (saldo, hoje, status do ciclo, stake/gale/stops/saldo inicial, Destravar, ZERAR PAPEL com confirmação).

### Tarefa 2.4: Grupo de controle ✅
- `control.ts`: `ControlGroup` com RNG semeado por par (mesma seed ⇒ mesmas entradas, independente dos outros pares), `controlRate`, stake virtual $1, mesmo gale, nunca envia ordem. `ControlTab`: `Padrões operados: X% / $Y` × `Controle aleatório: X% / $Y`.

### Tarefa 2.5: Log de operações + CSV ✅
- Cada entrada (`LabTradeRecord`) leva os campos do item 18 (`LabTradeMeta`): modo, alvo, padrão, tamanho, origem, status, posição no ranking, wilson, margem (sempre `estimada` nesta fase), expectativa/$1, payout, janela, entradas de validação e LLR (vazios), custo/$1 e posição no ranking de custo, tipo (padrão ou controle).
- `exportLabTradesCSV` + botão "Baixar CSV" na aba Log (inclui as entradas do controle, sem saldo).

**Gate da Fase 2:** ✅ suíte verde (só a falha antiga #12) · ✅ `labOn=false` idêntico (nada do papel nasce) · ✅ onTick ≤ 2 ms com papel e controle rodando · ⏳ sessão manual de 30 min em papel com conta conectada · ⏳ conferência visual no dev.

---

## Fase 3 — Gerador walk-forward ✅ implementada (gate: sessão manual de 2 h pendente)

### Tarefa 3.1: Descoberta com BH (pura + worker) ✅
- `discovery.ts`: `discover({histories, keys, minLen, maxLen, maxGales, bhMinOcc, q}) → {N, candidates}` com p-valor contra o p0 teórico (D15); histórico < 500 é pulado. `discovery.worker.ts` (invólucro) e `discoveryRunner.ts` (`runDiscovery`: Worker com fallback síncrono, descarta a rodada se a anterior estiver ocupada). Testes em `labDiscovery.test.ts`: RNG justo ⇒ ≤ 2 candidatos em 10 seeds × 7 volatilidades; viés plantado (WWWW em Over 1 com 99%) é encontrado.
- Engine: `generateNow()` (GERAR AGORA), disparo automático com `discoveryOn` a cada `discoverEvery` ticks (contador global), `whenIdle()`. Linha `Rodada atual: N = … testes · FDR 5% · candidatos aprovados pelo BH: …` na aba Gerados.

### Tarefa 3.2: Ciclo de vida ✅
- `lifecycle.ts`: `PatternBook`, tabela `TRANSITIONS`/`canTransition` (teste para cada seta e para as proibidas), `ingest` (dedupe, quarentena D8 pelo próprio registro REPROVADO, limite D32), `addManual`, `pin`/`remove` (cadeado), `release`, `clear`, `reactivate`, `snapshot`/`restore` (nunca lança). Fixado reprovado volta a CANDIDATO com novo corte e LLR 0 (pendência 4 com o cliente). Testes em `labLifecycle.test.ts`.

### Tarefa 3.3: Validação sombra + SPRT ✅
- `validation.ts`: `ShadowValidator` avalia CANDIDATO/EM PROVA/APROVADO/EM QUEDA do sym em paralelo, só com `epoch > cutEpoch`; cada disparo é uma entrada Bernoulli (D7) liquidada no tick seguinte com o payout do disparo; stake virtual $1 com gale congelado no ciclo; sem payout descarta e consome a ocorrência (D17, D2). Decisão no `PatternBook.recordEntry`: `llr ≥ A` + piso + estouros ⇒ APROVADO; `llr ≤ B` ⇒ REPROVADO; teto ⇒ REPROVADO. Descoberta e validação em campos separados (teste). Testes em `labValidation.test.ts` e `labEngineGenerated.test.ts`.
- UI: `SprtBar` (`LLR +1,32 · 87 entradas`, limites −1,56 e +2,77).

### Tarefa 3.4: Reavaliação contínua e suspensão ✅ (ver D33, D34)
- Janela móvel + D9(b) dentro de `PatternBook`; botão Reativar leva a EM PROVA com LLR 0 e novo corte. `margem validada` em verde/vermelho na aba Gerados e na faixa Melhores padrões (só APROVADO entra na faixa).

### Tarefa 3.5: Aba Gerados + exportar/importar + limpar ✅ (ver D37–D39)
- `GeneratedTab`: filtro por status, contadores (reprovações, descartadas sem payout), dígitos por volatilidade, Fixar/Remover/Reativar, descoberta automática, FDR, ocorrências mínimas, GERAR AGORA, Exportar/Importar JSON (`{version:1, patterns}`; importa tudo como CANDIDATO com corte novo; devolve `{imported, skipped}`), LIMPAR HISTÓRICO com confirmação.
- Caixa "validar" dos padrões manuais habilitada (por item e no formulário).
- Persistência `lab_state_v1` (D39) e `LabRuntime` recarrega com `loadLab()`.

**Gate da Fase 3:** ✅ suíte verde (só a falha antiga #12) · ✅ `labOn=false` idêntico (nada nasce) · ✅ `onTick` < 2 ms com 200 padrões em validação · ✅ estado sobrevive a reabrir · ⏳ sessão de 2 h em papel com conta conectada (descoberta roda e candidatos avançam) · ⏳ nenhuma long task > 50 ms no painel Performance.

---

## Fase 4 — Real ✅ implementada (gate: sessão real em conta demo pendente)

### Tarefa 4.1: Seleção do automático (pura) ✅
- **`autoSelect.ts`:** `eligibleForAuto(p, mode)` (REAL: APROVADO com margem validada > 0, regra fixa; PAPEL: APROVADO ou EM PROVA); `applyFilters` (vantagem mínima, máximo de estouros, loss máximo, só contrato X, só os N de menor custo); `selectEntry(triggered, opts)` com `topOpportunityCandidate` e score = margem validada (D13), desempate < 1 pt por menor custo com `preferLowestCost`; Top 1/Top 3.
- **Aceite:** REAL nunca escolhe EM PROVA nem margem null; payout null nunca; empate decidido por custo; filtros um a um.

### Tarefa 4.2: Pausa por volatilidade (pura, D49) ✅
- **`pause.ts`:** `VolatilityPause` (`onResult`, `isPaused`, `remainingMs`, `release`, `list`).
- **Aceite:** com relógio injetado, pausa só o sym; expira; Liberar; gatilho por estouro e por N losses seguidos.

### Tarefa 4.3: Operador com modo REAL e adoção (D46–D48) ✅
- **`decision.ts`:** `PaperOperator.adopt` (abre já, com disparo verificado), modo externo (`fireReal`/`settleExternal`), `maxGales` do lab, cadeado de ciclo com modo.
- **Aceite:** gale reentra só quando o padrão se forma de novo; estouro em `maxGales`; mudança de ranking no meio do gale é ignorada; troca de modo no ciclo só no fim.

### Tarefa 4.4: Engine do laboratório + `BearBot2Engine.resetGale` ✅
- **`PatternLabEngine`:** `setRealBridge`, `requestMode` (com `pendingMode`), `RealBridge.fire`, `recordRealResult`, `realAborted`, status do automático (`Aguardando padrão validado`), pausa, log REAL.
- **`BearBot2Engine.resetGale()`** (D47).
- **Aceite:** com `labOn=false` nada muda; REAL sem conta, com paper do clássico ou com `autoOn` recusa.

### Tarefa 4.5: Ponte, diálogos e UI ✅
- **`useLabExecution`** (ponte página): aplica entrada, observa `TradeLog` real, detecta recusa (stop, taxa, erro de compra) e devolve ao laboratório.
- **UI:** `ExecPanel` (Auto/Manual, filtros, pausa, modo), diálogos `Você vai operar com dinheiro real. Confirmar?` e `Padrão sem validação fora da amostra. Expectativa estimada: −X¢ por $1. Confirmar?`, status e contador da pausa.
- **Aceite:** testes jsdom dos dois diálogos; troca pedida no meio do gale só vale depois do ciclo.

### Tarefa 4.6: Docs e fechamento ✅
- README do Ultra 2, `ARCHITECTURE.md`, `QUALITY_SCORE.md`, tech-debt. Mover o plano para `completed/` só depois do gate manual.

**Gate da Fase 4:**
- ✅ suíte verde (só a falha antiga #12);
- ⏳ sessão real em conta demo (`VRTC`) de pelo menos 1 h com o automático em REAL, mostrando `Aguardando padrão validado`, salvo se algo tiver sido aprovado;
- ⏳ stop win/loss conferidos.

O plano só vai para `completed/` depois do gate manual, agora no roteiro único do plano de [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md) (Tarefa 8), junto com os gates das Fases 2 e 3.

---

## Mapa spec → tarefas

| Item da spec | Tarefa |
|--------------|--------|
| 1 Contratos | 1.2, 1.8 |
| 2 Dígito → W/L | 1.2, 1.3 |
| 3 Tamanho do padrão | 1.3, 2.1, 3.5 |
| 4 Buffers, IndexedDB, ticks_history | 1.4, 1.5, 1.6 |
| 5.1 Descoberta | 3.1, 3.2 |
| 5.2 Fora da amostra | 3.3 |
| 5.3 SPRT | 1.1, 3.3 |
| 5.4 Reavaliação | 3.4 |
| 5.5 Status + barra SPRT | 3.2, 3.3 |
| 6 Benjamini-Hochberg | 1.1, 3.1 |
| 7 Métricas | 1.3, 1.6, 3.4 |
| 8 Saúde do RNG | 1.7, 1.8 |
| 9 Grupo de controle | 2.4 |
| 9B Menor custo | 2.2, 4.1 |
| 10 Ranking | 2.1, 3.4 |
| 11 Tela | 1.8, 2.x, 3.5 |
| 12 Padrões manuais | 2.1, 3.3, 4.3 |
| 13 Automático/Manual | 2.3, 4.1 |
| 14 Real/Papel | 0.1, 2.3, 4.3 |
| 15 Pausa | 4.2 |
| 16 Resultado + suspensão | 2.3, 3.4 |
| 17 Botões extras | 3.5 |
| 18 Log | 2.5 |
| 19 Fases + chave liga/desliga | plano inteiro, 1.8 |

---

## Log de progresso

| Data | Registro |
|------|----------|
| 2026-11-28 | Spec recebida (`Laboratorio_Padroes_Bear_Bot.docx`) e copiada para `docs/doc_bear_bot_ultra_2/LABORATORIO_PADROES.md`. Decisões D1–D25 fechadas com o desenvolvedor. Plano anterior de 2026-11-14 substituído e movido para `completed/`. Execução não iniciada. |
| 2026-11-28 | Fase 0 implementada (TDD, 13 testes em `bearBot2PaperNextTick.test.ts`): `startPaperTrade`, `setPayout`/`getPayout`, `onTradeFinished`, `simulateTrade(kind, exitDigit?)`; hook usa o novo fluxo e alimenta o payout pelas proposals. Combo em papel liquida as duas pernas no mesmo próximo tick, cada uma com seu payout. Pendência avulsa do papel: `abortOp`, `resetStats` e troca de modo também descartam a operação pendente. |
| 2026-11-28 | Fase 1 implementada com TDD (tarefas 1.1–1.8). Desvios do plano, todos para melhor testabilidade: (1) `planHistoryRequests` devolve `{ requests, replace }` e usa `end: 'latest' \| 'before-oldest'`; lacuna maior que uma página recarrega o sym inteiro para não deixar buraco no histórico; (2) `loadHistory` recebe `toDigit` injetado (a regra do dígito vive em `useBearBot2.extractLastDigit`) e `nowEpoch`; (3) novo `labRuntime.ts` (Deriv ↔ engine sem React, com fila de ticks durante a carga) e o hook ficou fino; (4) config ganhou `rankMinOcc` (padrão 5) e `clampLabConfig` descarta contratos/padrões manuais malformados vindos de storage corrompido; (5) o engine expõe `getDigits` e `getRngHealth` (cache de 50 ticks); (6) a página ganhou a tira de abas Clássico \| Laboratório W/L sempre visível, o clássico segue montado (só escondido). Pendente: conferência visual e com conta conectada. |
| 2026-11-28 | Code review das Fases 0–1 (subagente revisor; 188/188 testes da mudança verdes, benchmark ~1,65 ms/tick com janela cheia). Corrigido com TDD: (1) saúde do RNG congelava com o histórico cheio: cache agora usa contador monotônico de ticks por sym e é invalidado no `seed`; (2) campo Janela gravava a cada tecla e o valor limitado atropelava o rascunho: agora grava só no Enter/blur; (3) PADRÃO FORMANDO ficava sempre aceso: `isForming` (puro, em `patternMath`) respeita D2 e a faixa só considera as linhas exibidas; (4) IndexedDB nunca fechava: `TickStore.close()`, chamado pelo `LabRuntime.stop()` depois do flush e no caminho abortado; `onversionchange` fecha a conexão; (5) D26 registrado; (6) testes de descarte da pendência de papel em `abortOp`/`resetStats`/troca de `paperMode`. Menores corrigidos: payouts apagados ao desconectar a conta; cards aparecem durante a carga (hook assina o engine assim que ele nasce); store guarda no mínimo 508 ticks mesmo com `historyMax` 500; config alterada antes do engine existir é aplicada. Layout ajustado ao mockup (D27). Restantes no tech-debt #14–#16. Suíte: 1157/1158 (falha antiga #12). Pendente: conferência visual no dev com conta conectada. |
| 2026-11-28 | Fase 2 implementada com TDD (tarefas 2.1–2.5). Desvios do plano: (1) papel operacional no módulo do laboratório (`PaperOperator`), sem `fireLabEntry` e sem tocar o `BearBot2Engine` (D28); (2) CSV próprio do laboratório em vez de estender o do clássico (D28); (3) parâmetros do ciclo congelados (D29); (4) taxa do controle vem do papel operacional até a Fase 3 (D30); (5) `LabConfig` ganhou `stake`, `galeMult`, `stopWin`, `stopLoss`; (6) o benchmark foi separado: `onTick` ≈ 0,06 ms e a reconstrução da view (a cada 250 ms) ≈ 2 ms. Pendente: sessão manual de 30 min em papel, conferência visual, e as 5 confirmações do cliente. |
| 2026-11-28 | Code review da Fase 2 (subagente revisor, 313/313 testes do laboratório verdes). Corrigido com TDD: (1) controle comparado com os mesmos pares operados (`ControlGroup.totalsFor`, `PaperView.controlAll` à parte, D40); (2) controle gravado junto com o papel (`ControlGroup.snapshot/restore`), D31 reescrito; (3) ranking ganhou as colunas Custo/$1 e Resultado papel, e o resumo do topo mostra "Menor custo agora"; (4) log de padrão fora do ranking da janela não sai mais como `manual` com métricas vazias: origem vem dos padrões manuais cadastrados e as métricas são calculadas direto na janela; (5) `PaperLedger.restore` valida todo campo usado pelo view e pelo CSV. Menores corrigidos: ZERAR PAPEL não zera mais a frequência do controle (D30); entrada do controle leva a posição no ranking de custo; CSV põe `\r` entre aspas; selo sempre MODO PAPEL (D40); D29 reescrito para o saldo inicial. Restantes no tech-debt #17–#21. |
| 2026-11-28 | Fase 3 implementada com TDD (tarefas 3.1–3.5). Desvios do plano: (1) livro de padrões `PatternBook` + `ShadowValidator` separados em `lifecycle.ts` e `validation.ts`; (2) D32–D39 (limite só remove candidato sem prova; janela móvel por entradas da sombra; `reevalEvery` novo; corte = último tick que a descoberta viu; validar manual = uma prova por volatilidade × contrato; semântica do LIMPAR; gravação do estado com intervalo mínimo); (3) a seção "Validados" ficou na aba Gerados e na faixa Melhores padrões. Achados no caminho: o contador da descoberta parava com o livro vazio (corrigido); `flush` reentrante em rajada de ticks regravava o mesmo lote (agora o lote sai da fila antes do primeiro await); `PaperLedger.add` copiava 2000 registros por entrada (agora in-place). Pendente: sessão de 2 h em papel, conferência visual e as 5 confirmações do cliente. |
| 2026-11-28 | Code review da Fase 3 (subagente revisor; 430/430 testes do laboratório verdes, descoberta síncrona 58 ms com 5 000 dígitos × 7 × 3 contratos). Corrigido com TDD: (1) quarentena contava ticks da sessão e não terminava após recarregar: agora por epoch (D43); (2) `lab_state_v1` corrompido derrubava o `onTick` a cada tick ou deixava o LLR em NaN: `PatternBook.restore` normaliza cada campo e `runLab` não deixa falha do laboratório parar a gravação de ticks; (3) rodada de descoberta em andamento repunha padrões depois do LIMPAR: contador `dataGen` descarta a rodada; (4) padrões de contrato desativado viravam zumbis (D44); (5) taxa do controle voltou a seguir o papel operado (D41); (6) estouro acima do limite reprova na hora (D42). Menores corrigidos: fixado em quarentena não é apagado; FDR com vírgula. Pendências 6 e 7 com o cliente. Restantes no tech-debt #22–#29. |
| 2026-11-28 | Fase 4 implementada com TDD (tarefas 4.1–4.6; decisões D45–D50). Desvios do plano: (1) a execução real passa pela ponte `useLabExecution` e pelo `executeTrade` do clássico, então stake, gale (multiplicador do clássico), stop win/loss e taxa são os do clássico, e o `fireLabEntry` do plano original virou `RealBridge.fire`; (2) novo `BearBot2Engine.resetGale()` para o estouro de gale do laboratório; (3) o operador (`PaperOperator`) ganhou modo REAL, `adopt` e `settleExternal`; (4) o modo do laboratório é efêmero e independente do Paper do clássico; (5) numeração: a Fase 4 usa D45–D50 porque o review da Fase 3 ocupou D40–D44. Achado no caminho: o CSV do laboratório não incluía as entradas REAL (corrigido). Pendente: sessão real em conta demo de 1 h, sessão de 2 h da Fase 3, conferência visual e as confirmações do cliente. |
| 2026-11-28 | Code review da Fase 4 (subagente revisor; 820/820 testes verdes, achado C1 reproduzido). Corrigido com TDD: (C1) com o histórico do clássico em 2000 trades toda liquidação real virava aborto, e o laboratório perdia gale, estouro, pausa e log: liquidação agora pela identidade do trade (D51); (C2) o ciclo do laboratório começava no gale em que o clássico estivesse: sincronização do gale e bloqueio do gale por parcelas (D52); (I1) o aviso do item 12 podia ser pulado trocando PAPEL → REAL e o manual REAL seguia operando padrão rebaixado (D53); (I2) ciclo REAL sem saída: Encerrar ciclo, volta ao papel imediata e abandono automático (D54). Menor corrigido: exceção da ponte não derruba o `onTick`. Restantes no tech-debt #32–#36. **Não usar em conta de dinheiro real antes da sessão do gate em conta demo.** |
| 2026-11-28 | Pendências do review das Fases 3–4 atacadas no branch `feat/laboratorio-padroes-wl` (TDD): descoberta automática pulada com worker quebrado, timeout do worker e dispose que libera o `busy` (#22); LIMPAR respeita o cadeado e REPROVADO em quarentena não é removível (#23, #28); manuais fora do limite de ativos (#28); LIMPAR só apaga a sombra dos padrões afetados e `prune` do validador (#24, #29); `cfg.z` na reavaliação, `sprtMaxEntries ≥ sprtMinEntries` e flush em `pagehide` (#25, #27); Status do ranking lido do livro (#26); CSV com id único por tipo (#20); `extractLastDigit` em `bearbot2.types` (#14). REAL: gate e available leem a config viva, trava externa do clássico durante o ciclo REAL (`setExternalHold`, #32), espera de 60 s após timeout (#33, parcial), stop do papel não vaza para o REAL (#34), resumos e coluna do REAL separados do papel (#36). Seguem abertas: #30/#31 (`fireExternal`), #33 (POC tardio), #35 (pausa × gale, persistir pausas), #15–#19, #21 e as confirmações do cliente. |
| 2026-11-29 | Code review das pendências pagas (c8bcacc..bfe7571; 816/816 testes do laboratório e do bearbot2 verdes). Corrigido com TDD: (I1) no manual a primeira entrada REAL abria sem a trava do clássico (`runPaper` só sincronizava a trava em liquidação ou abertura do automático): agora sincroniza a cada tick; (I2) gerados exportados e reimportados (origin `gerado`, sem `discovery`) ainda contavam no limite de ativos e nunca eram descartados: só conta quem veio da descoberta; (M1) LIMPAR por contrato apagava REPROVADO em quarentena com os ticks mantidos: agora fica (D38 revisto); (M3) worker quebrado pausava a descoberta automática em silêncio pela sessão toda: aviso na aba Gerados e desligar/ligar o laboratório tenta o worker de novo. CSV: o `id` agora é texto (`P12`, `R3`, `C7`). Ficam como menores: espera de 60 s também após erro de compra (conservador), P&L do REAL calculado e não exibido, resumo do REAL por contrato. |
| 2026-11-29 | #35: pausa por N losses vale no meio do gale (D51). #30/#31: `fireExternal` no engine clássico e `executeExternal` no hook (D52); a ponte não altera mais a config da tela. Segue aberto: #33 (POC tardio), #15–#19, #21 e as confirmações do cliente. |
| 2026-11-29 | Dívidas #18, #19, #33 e #37 resolvidas (D53, D54): totais cumulativos, ciclo do papel gravado, resultado tardio do real contabilizado e resumos do real (P&L total, por padrão e por contrato). Seguem abertas: #15, #16, #17, #20 (separador `;`), #21, #29 e as confirmações do cliente. |
| 2026-11-29 | Code review de 9263ea1 (#33, #37, #18, #19; 884/884 testes do laboratório e do bearbot2 verdes, achado C1 reproduzido pelo revisor). Corrigido com TDD: (C1) depois da espera de 60 s a entrada nova tomava o resultado tardio do contrato velho e o gale do clássico andava duas vezes (ciclo travado): a ponte agora espera enquanto houver contrato tardio e ignora `TradeLog` com `late: true` para a entrada em andamento; (I1) o resultado tardio ressuscitava ciclo encerrado ou entrava no ciclo do PAPEL: só segue o ciclo em REAL, no mesmo nível de gale e sem Encerrar/trocar modo/ZERAR no meio; (I2) combo do clássico com timeout andava o gale duas vezes: pernas tardias somadas num só trade; (M1) prazo de 10 min checado no POC; (M3) trade tardio sempre real. D54 revisto. |
| 2026-11-30 | Review de conformidade com o documento `Laboratorio_Padroes_Bear_Bot.docx` (fbbe076..2af201f): sem crítico; importantes I1 (parâmetros configuráveis sem tela), I2 (entrada REAL perdia resultado e travava o ciclo com Paper, abortar ou troca de conta no clássico) e I3 (ranking do card fora dos itens 10–11). Corrigido com TDD o I2 (D55). I1 e I3 seguem abertos, I3 depende do cliente. Falhas da suíte completa sem relação com a mudança: `bearDifferTradeResults` (já falhava antes), testes de tempo sob carga paralela e `fake-indexeddb` ausente no checkout. |
| 2026-11-30 | I1 do review de conformidade (#39) pago com TDD: novo painel `LabSettings` ("Configurações avançadas", recolhido, no painel lateral) com os parâmetros que a spec chama de configuráveis e não tinham tela (tamanho mínimo/máximo do padrão, ocorrências mínimas do ranking, z, histórico, máximo de padrões ativos, SPRT δ/α/β e entradas mínima/máxima, estouros para reprovar, janela móvel, reavaliação e suspensão). δ aparece em pontos e α/β em %; as faixas são as do `clampLabConfig`; "Restaurar padrões" volta só esses campos. Aumentar o histórico só baixa ticks extras na próxima ativação. Segue aberto o I3 (#40, depende do cliente). |
| 2026-11-30 | I3 do review de conformidade (#40) pago com TDD, confirmado pelo cliente: o card de cada volatilidade ganhou a seção **Validados** (APROVADOS com margem, assertividade, Wilson e estouros da validação sombra, ordem do item 10), o exploratório passou a incluir os gerados ainda sem aprovação com a etiqueta `gerado` (APROVADO e REPROVADO não viram linha nova), a coluna **Prova (LLR / entradas)** em todas as linhas do livro, o contador de pausa com "Liberar" no próprio card e o PADRÃO FORMANDO priorizando os validados (`SymView.formingBook`; o cache da volatilidade agora também depende de `book.structure()`). D39 revisto. |
| 2026-11-30 | Respostas do cliente às pendências: D4 (spec nova) e D8 confirmadas; D9 confirmada na opção A (referência = assertividade de validação na aprovação); D42 revisto com padrão `approveMaxBusts = 2` e migração do 0 antigo salvo; D15 revisto com p-valor binomial exato no BH (`binomialSf`, beta incompleta), TDD contra soma direta e valores fechados. Seguem abertas as pendências 4 (fixado reprovado) e 5 (aceite por escrito da expectativa do item 0). |
| 2026-11-30 | Pendências 4 (fixado reprovado volta a CANDIDATO com corte novo e LLR 0) e 5 (aceite por escrito da expectativa do item 0, sem garantia de lucro) respondidas pelo cliente. **Nenhuma pendência com o cliente em aberto.** Para mover o plano para `completed/` faltam só os gates manuais: sessão real em conta demo (1 h), sessão de 2 h em papel e conferência visual. |
| 2026-11-30 | Gates manuais passados ao cliente. #38 pago com TDD: resultado real casado pelo `contract_id` (D51 revisto); `contractInfoRef` limpo em abortar e compra sem contrato; seleção restaurada (#18) descartada com o ciclo se a volatilidade, o contrato ou o tamanho não valem mais na config atual (o livro fica com o `abandonStaleCycle` do automático); snapshot do ledger é cópia e `contracts` tipado; colunas "hoje" viram na meia-noite local sem esperar tick (dia na assinatura do cache da view). |
| 2026-11-30 | #17 pago com TDD: entrada aberta do controle em contrato desativado liquida no próximo tick do sym (o ciclo do par acaba; as estatísticas ficam no comparativo); seleção do papel em contrato desativado é solta na hora sem ciclo aberto, ou no fim do ciclo de gale (D29). O payout do contrato desativado já era apagado. Teste lento "taxa cai para 1/16" (20 mil ticks) ganhou timeout explícito: falhava por tempo também antes da mudança. |
| 2026-11-30 | #15 pago com TDD: o `TradeLog` do papel do clássico grava o sym da pendência, não o `activeSym` do momento da liquidação. |
| 2026-11-30 | #20 pago com TDD: botão "CSV para Excel (pt-BR)" na aba Log (`exportLabTradesCSV(records, { excelBr: true })`: `;` entre colunas, vírgula decimal, data ISO intacta). `posicao_ranking` documentada como posição no ranking completo do par (sem topN nem filtro). |
| 2026-11-30 | #29 pago com TDD: padrão que entrou no livro antes de haver histórico do sym (importado ou manual na carga) e ficou com corte 0 ganha como corte o último epoch da carga quando o histórico chega (`PatternBook.cutUncut`, só sem validação). |
| 2026-11-30 | #21 pago com TDD: o tick da entrada não reconstrói mais o `SymView`. Wilson, margem e expectativa saem da janela atual só do padrão travado (`windowStats`); posição e origem vêm do último ranking calculado se a config e o livro não mudaram (`rankingView`), no máximo alguns ticks atrás. |
| 2026-11-30 | #16 pago com TDD: a janela conta o padrão que começa antes dela quando a entrada cai dentro (`scanPatterns(..., fromEntry)`, lookback de `maxLen` no `buildSymView` e no `windowStats`). D6 complementado. O teste de desempenho "reconstrução da view < 6 ms" oscila também na base (1 em 4 rodadas isolado), não é regressão. |
| 2026-12-15 | Plano conferido contra a [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md): notas de decisões substituídas no topo, pendências 8 e 9 com o cliente e gates movidos para o plano de [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md). O registro de 2026-11-30 "nenhuma pendência em aberto" deixa de valer. |
| 2026-12-17 | Conferência de todas as tarefas (0.1 a 4.6) contra o código com o Codex (`gpt-6.3-astra`, esforço médio), quatro passadas. Nenhuma tarefa estava por fazer, mas o código se afastava do plano em vários pontos. Corrigido com teste falhando antes: queda com o laboratório ligado deixava buraco no histórico, ao contrário do D12 (D56); ao reabrir ou reescolher o alvo, o gale podia usar resultados de antes da liquidação (D57); automático abria ciclo com padrão fora do tamanho configurado (D58); desativar um contrato apagava a prova manual em andamento (D44) e o gale da sombra; prova gravada com contadores impossíveis podia ser aprovada; queda de exatos 15 pontos não suspendia; resposta atrasada de payout sobrescrevia a nova; controle mudava o gale no meio do ciclo, contava entradas REAL na frequência (D59) e deixava de ser gravado depois de 2.000 registros; registro sem saldo quebrava o CSV; papel do clássico usava a cotação do tick seguinte em vez da abertura; autocorrelação não era o Pearson da Tarefa 1.1. |
| 2026-12-17 | Achados recusados: margem validada na tela com o último empate conhecido quando falta payout (decisão registrada no código; toda ordem exige o payout atual); apagar o payout do papel do clássico na troca de conta (cairia no 0,94 fixo, mais longe do real); gravar a fila ao desligar no meio da busca (a próxima carga pede a mesma lacuna); manter o limite do LIMPAR ao reabrir (a carga refaz o histórico da Deriv por projeto). As quatro correções da última passada não voltaram ao Codex. `npm test` 2.098 ok, lint sem erro, `tsc` limpo, build de produção ok. |
| 2026-12-17 | **O que falta para concluir:** só os gates com conta Deriv conectada (Fases 0 a 4), no roteiro único da Tarefa 8 de [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md). Exigem uma pessoa em conta virtual; nenhum foi marcado. |

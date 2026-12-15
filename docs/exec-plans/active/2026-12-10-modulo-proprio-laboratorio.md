# Laboratório W/L como módulo próprio (fora do Bear Bot Ultra 2): exec-plan

> **Para agentes:** usar superpowers:subagent-driven-development ou superpowers:executing-plans, uma tarefa por vez. Passos com checkbox (`- [ ]`). **TDD sempre:** escrever o teste, ver o teste falhar, depois implementar.
> Antes de ler arquivos crus, rodar `graphify query "<pergunta>"` (regra do projeto).
> Origem: code review de 2026-12-10 da branch `feat/laboratorio-padroes-wl` e a pergunta "seria melhor o laboratório ser um módulo só dele?".

**Objetivo:** tirar o Laboratório de Padrões W/L (modos W/L e Dígitos) de dentro do Bear Bot Ultra 2 e transformá-lo num módulo com rota, entrada no menu e controle de acesso próprios. No REAL, o laboratório passa a ter **execução própria**, com stake, gale e stops dele, e não pelo engine do bot clássico.

O resultado esperado é duplo:
- o `BearBot2Engine` e o `useBearBot2` voltam a ter só o que o clássico usa;
- o laboratório deixa de depender do estado do clássico (robô parado, Paper Trading desligado, config da tela).

**Estado:** fases 1, 2 e 3 concluídas em 2026-12-10, fases 4 e 5 (menos o gate e o `graphify`) em 2026-12-11 (premissas de M1, M2, M3 e M5). M4 decidida (manter). M1, M2, M3 e M5 seguem como **premissas aplicadas, sem confirmação do cliente**; não bloqueiam mais nada.

> **Reaberto pela [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md). Não usar o REAL com dinheiro.** Itens marcados `[x]` abaixo que se mostraram incompletos:
>
> | Aqui | Achado | Onde se corrige |
> |---|---|---|
> | 3.1 Stops próprios | R04: o stop lê a tela, até 250 ms atrasada | [execução REAL](../completed/2026-12-15-lab-execucao-real.md) |
> | 3.1 Casamento pelo `contract_id` e timeout; 3.2 desmontar a página | R06: contrato liquidado longe da página não entra no resultado nem no stop | [persistência](../completed/2026-12-15-lab-persistencia-real.md) |
> | 3.2 Conta trocada no meio do ciclo | R01: o gale continua na conta nova | [execução REAL](../completed/2026-12-15-lab-execucao-real.md) |
> | 3.4 Trava entre módulos | R08: duas abas podem se achar donas; storage negado conta como livre | [execução REAL](../completed/2026-12-15-lab-execucao-real.md) |
> | Riscos: duas instâncias no mesmo IndexedDB | R03: uma aba apaga o resultado REAL da outra. O aviso no guia não basta | [persistência](../completed/2026-12-15-lab-persistencia-real.md) |

---

## Por que (resumo da análise)

O laboratório já é quase todo independente:

| Parte | Onde está | Acoplamento com o Ultra 2 |
|-------|-----------|---------------------------|
| Motor W/L (puro) | `src/app/services/patternLab/` | Importa `MARKETS` e `isWinCheck` de `bearbot2.types.ts` e `topOpportunityCandidate` de `bearbot2.score.ts` |
| Modo Dígitos (puro) | `src/app/services/digitLab/` | Nenhum direto (usa `patternLab/contracts`) |
| Hook | `src/app/hooks/useBearPatternLab.ts` | Nenhum: recebe só `hasAccount` |
| Tela | `src/app/(withSidebar)/bear-bot-ultra-2/components/patternLab/` | Usa `../HelpTip` do Ultra 2; é montada como aba em `bearBotUltra2.tsx` |
| **Execução REAL** | `src/app/hooks/useLabExecution.ts` | **Forte.** Compra por `useBearBot2.executeExternal` → `BearBot2Engine.fireExternal`. Usa `resetGale`, `setExternalHold`, `hasLateContract`, `getLiveState`/`getLiveConfig` e o `TradeLog` do clássico. Stake, gale e stops são os do clássico |

O que o laboratório acrescentou ao clássico só para servir a ponte:
- **`BearBot2Engine.ts`:** `fireExternal`, `externalOrder` (usado em `buildTradeParams`, `finishTrade` e na escolha de barreira e proposta), `externalHold` (trava em `startBot`, no disparo manual e na troca de `paperMode`), `resetGale` e o ramo `late` de `finishTrade`.
- **`useBearBot2.ts`:** `executeExternal`, `hasLateContract`, `getLiveState`, `getLiveConfig`.

Mudanças no clássico que **não** são da ponte, mas entraram na mesma branch e valem mesmo com o laboratório desligado:
- papel do Combo liquidado no tick seguinte (`paperPending`, `evaluatePaper`);
- contrato tardio contabilizado por até 10 min (`LATE_CONTRACT_TTL_MS`, `settleLateContract`).

A seam para trocar a execução já existe: o engine do laboratório só conhece a interface `RealBridge` (`fire`, `gate`, `available`, `resetGale`, `holdClassic`) e recebe o resultado por `recordRealResult`, `realAborted` e `recordLateRealResult`. **Um executor próprio que implemente `RealBridge` não exige mudar o `PatternLabEngine`.**

## Fase 0: decisões do cliente (bloqueia as fases 2–4)

| # | Pergunta | Premissa até a resposta |
|---|----------|-------------------------|
| M1 | O laboratório continua operando REAL depois da separação, ou fica só em papel? Com gerador justo quase nada chega a APROVADO, então o REAL pode ser pouco usado. | REAL continua (Fase 3). Se a resposta for "só papel", pular a Fase 3 e apagar `useLabExecution` na Fase 4. |
| M2 | Acesso: módulo novo no banco (`Module.name = "LaboratorioPadroesWL"`, liberado por usuário) ou o mesmo acesso do Ultra 2 (`"BearBotUltra2.0"`)? | Mesmo acesso do Ultra 2: a página nova usa `useModuleAccess("BearBotUltra2.0")`. Trocar o nome depois é uma linha e um insert. |
| M3 | Com o laboratório e o clássico em páginas separadas, os dois podem operar REAL na mesma conta ao mesmo tempo? | Não. Trava de trading compartilhada (Tarefa 3.4): um módulo em REAL bloqueia o outro. Como as duas páginas nunca montam juntas na mesma aba, a trava vive no `localStorage` e vale entre abas (ver log de decisões). |
| M4 | O papel do Combo liquidado no tick seguinte e o contrato tardio contabilizado no clássico ficam? A spec do laboratório (§0 e §19) pedia "não mexer no Combo". | **Decidido em 2026-12-10: ficam.** As correções do clássico não são revertidas; a Tarefa 4.3 não será feita. |
| M5 | Nome e lugar no menu. | "Laboratório W/L", logo abaixo de "Bear Bot Ultra 2". |

## Arquitetura alvo

```
src/app/(withSidebar)/laboratorio-wl/
  page.tsx                  ← useModuleAccess(...) + <LaboratorioWL/>
  LaboratorioWL.tsx         ← useBearPatternLab + useLabRealExecution + <PatternLabPanel/>
  components/               ← os componentes de bear-bot-ultra-2/components/patternLab/ (movidos)
src/app/(withSidebar)/components/HelpTip.tsx   ← sai do Ultra 2, compartilhado
src/app/services/derivMarkets.ts               ← MARKETS e isWinCheck (re-exportados por bearbot2.types.ts)
src/app/services/patternLab/realExecutor.ts    ← LabRealExecutor implements RealBridge (puro, porta injetada)
src/app/services/tradingLock.ts                ← trava de REAL entre módulos (M3)
src/app/hooks/useLabRealExecution.ts           ← ponte LabRealExecutor ↔ DerivService (buy + proposal_open_contract)
```

Regras:
- `services/patternLab/` e `services/digitLab/` não importam nada de `bearbot2.*` nem de `BearBot2Engine` (guard novo em `architectureGuard.test.ts`).
- **Chaves de armazenamento não mudam** (`bb2_lab_config` no localStorage e o banco IndexedDB do laboratório). Quem já usa o laboratório não perde histórico, padrões, saldo de papel nem log.
- Uma página só monta o laboratório. Nunca duas instâncias do `PatternLabEngine` escrevendo no mesmo IndexedDB na mesma aba.

## Fase 1: extração sem mudança de comportamento (não depende da Fase 0)

### Tarefa 1.1: mercados e regra W/L compartilhados
- [x] Teste: `architectureGuard.test.ts` falha se `services/patternLab/**` ou `services/digitLab/**` importar `bearbot2.types`, `bearbot2.score` ou `BearBot2Engine`.
- [x] Criar `services/derivMarkets.ts` com `MARKETS` e `isWinCheck`; `bearbot2.types.ts` re-exporta os dois (o clássico não muda).
- [x] `patternLab/PatternLabEngine.ts`, `labRuntime.ts` e `contracts.ts` passam a importar de `derivMarkets.ts`.
- [x] `autoSelect.ts`: trazer `topOpportunityCandidate` (função de 3 linhas) para o próprio arquivo, ou mover para um util neutro.
- [x] `npm test` verde.

### Tarefa 1.2: `HelpTip` compartilhado
- [x] Mover `bear-bot-ultra-2/components/HelpTip.tsx` para `(withSidebar)/components/HelpTip.tsx` e ajustar os imports do Ultra 2 e do laboratório. Os testes de UI existentes cobrem.

### Tarefa 1.3: tela do laboratório numa pasta própria
- [x] Mover `bear-bot-ultra-2/components/patternLab/` para `(withSidebar)/laboratorio-wl/components/` (com `git mv`, para manter o histórico).
- [x] `bearBotUltra2.tsx` importa `PatternLabPanel` do caminho novo. Atualizar os imports de `bearBotUltra2Lab*.test.tsx`, `labCardSpec.test.tsx`, `labSettings.test.tsx`, `labVirtualLossUI.test.tsx`, `labRealTexts.test.tsx` e `bearBotUltra2DigitMode.test.tsx`.
- [x] `npm test` verde. Nenhuma mudança visível para o usuário.

## Fase 2: rota própria, ainda com a ponte do clássico

O laboratório ganha página, mas continua operando REAL pelo Ultra 2 até a Fase 3. Nesta fase o REAL **só existe na aba do Ultra 2**. A página nova roda em papel (o selo `Operar no real` fica desabilitado com o texto "REAL disponível na aba do Bear Bot Ultra 2 até a migração terminar").

### Tarefa 2.1: página e acesso
- [x] Teste (jsdom): `laboratorio-wl/page.tsx` mostra "Verificando permissões..." enquanto carrega, `HasAcessComponet` sem acesso e o laboratório com acesso (mock de `useModuleAccess`, no mesmo formato do teste do Differ, se houver; senão, criar).
- [x] `page.tsx` com `useModuleAccess(<nome de M2>)`. `LaboratorioWL.tsx` monta `useBearPatternLab({ hasAccount })` e `PatternLabPanel` sem `actions.setRealBridge`.
- [ ] (só se M2 virar módulo novo) Se M2 = módulo novo: script ou instrução de seed para o `Module` (não versionar dados de usuário).

### Tarefa 2.2: menu
- [x] Teste: `SideBar` lista "Laboratório W/L" com `href="/laboratorio-wl"`.
- [x] Entrada em `SideBar.tsx` (posição de M5).

### Tarefa 2.0: ticks e conta sem o clássico (achada na execução)
- [x] No Ultra 2 quem assina os ticks de todos os mercados e acompanha a conta é o `useBearBot2`; o laboratório só escuta `deriv.tick`. Na página própria isso fica com `hooks/useLabMarketFeed.ts` (assina `ticks` de `MARKETS` quando o canal público conecta e devolve `hasAccount` pela conta ativa). Teste: `labMarketFeed.test.ts`. O Ultra 2 não usa este hook: nada muda lá.

### Tarefa 2.3: REAL desabilitado fora do Ultra 2
- [x] Teste: sem ponte registrada (`setRealBridge` nunca chamado), `requestMode('REAL')` devolve `{ ok: false, reason: ... }` e a tela mostra o motivo. Conferir se o engine já se comporta assim; se sim, só o teste e o texto.

## Fase 3: execução REAL própria (pular se M1 = "só papel")

### Tarefa 3.1: `LabRealExecutor` (puro)
`services/patternLab/realExecutor.ts`, implementa `RealBridge`. Dependências injetadas:

```ts
interface LabTradingPort {
  /** Compra DIGITOVER/DIGITUNDER/DIGITDIFF de 1 tick; resolve com o contract_id ou com o erro da Deriv. */
  buy(p: { sym: string; contractType: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITDIFF'; barrier: number; stake: number }): Promise<{ contractId: number } | { error: string }>;
  /** Assina o proposal_open_contract; chama `onSettled` uma vez quando o contrato fecha. Devolve o cancelamento. */
  watch(contractId: number, onSettled: (r: { profit: number; exitDigit: number | null; raw: unknown }) => void): () => void;
  now(): number;
}
```

Regras, cada uma com teste antes do código:
- [x] **Stake e gale próprios:** stake do nível = `stake × galeMult^nível`, com os campos do laboratório (os mesmos do papel). O painel "Papel operacional" passa a se chamar "Operação" e vale para os dois modos. Atualizar o texto que hoje diz "no REAL valem stake, gale e stops do bot clássico" (guia e `PaperPanel`).
- [x] **Stops próprios:** `gate()` devolve o motivo quando o PnL do **REAL do laboratório no dia** atinge stop win ou stop loss.
- [x] **Uma ordem por vez:** `fire()` devolve `false` com ordem aberta ou com contrato tardio pendente.
- [x] **Casamento pelo `contract_id`:** só o contrato comprado por aquele `fire` liquida aquela entrada. Corrige o achado 7 do review (hoje o id é gravado em qualquer `pending` ativo).
- [x] **Timeout de 30 s:** chama `realAborted`; continua assinando por até 10 min e, se liquidar, chama `recordLateRealResult` (semântica atual: segue o ciclo só se o ciclo não mudou).
- [x] **Erro na compra:** sem `contract_id` = `realAborted` com o texto da Deriv; nunca deixa a trava presa.
- [x] **Persistência:** cada liquidação (normal ou tardia) chama a função injetada `persist(raw)`. Na ponte ela vira `persistBotOperation(poc, accountInfo)` com a conta **da compra**, guardada no `fire`, e não a conta atual. Corrige o risco 6 do review.
- [x] `holdClassic` vira no-op (ou some da interface na Fase 4); `resetGale` zera o gale do próprio executor.

### Tarefa 3.2: `useLabRealExecution` (ponte com a Deriv)
- [x] Teste (jsdom, `DerivService` mockado): `fire` envia `{ buy: 1, price, parameters: { amount, basis: 'stake', contract_type, currency: 'USD', duration: 1, duration_unit: 't', underlying_symbol, barrier } }` pelo canal de trading. O formato é o de `useBearDiffer.ts` (`underlying_symbol`, não `symbol`). Depois assina `proposal_open_contract` com o id.
- [x] Teste: desmontar a página cancela as assinaturas e não deixa timer vivo (RELIABILITY).
- [x] Teste: conta trocada no meio de um ciclo REAL encerra o REAL (mesma regra que `useLabExecution` tem hoje com `accountId`).
- [x] Implementar e registrar com `actions.setRealBridge(executor)` em `LaboratorioWL.tsx`.

### Tarefa 3.3: requisitos do REAL
- [x] Teste: `requestMode('REAL')` exige conta conectada e a trava de trading livre (M3). Não exige mais o clássico parado nem o Paper do clássico desligado.
- [x] Confirmações iguais às de hoje: `Você vai operar com dinheiro real. Confirmar?` e o aviso de padrão sem validação no manual.

### Tarefa 3.4: trava de trading entre módulos (M3)
- [x] `services/tradingLock.ts`: `acquire(owner, reason)`, `release(owner)`, `heldByOther(owner)`, com storage injetado (o `localStorage`), validade de 15 s renovada a cada 5 s pelo dono e tolerante a storage negado ou corrompido.
- [x] Teste: com o laboratório em REAL, o `startBot` do clássico e o disparo manual recusam com o texto da trava; ao voltar para PAPEL a trava solta. O inverso também: clássico rodando em real bloqueia `requestMode('REAL')`.
- [x] O clássico **reusa** o `externalHold` do engine para ser travado: `hooks/useClassicTradingLock.ts` no Ultra 2 segura a trava enquanto o clássico opera real (robô ligado ou ordem aberta, fora do Paper) e, se o laboratório está em REAL em outra aba, chama `setExternalHold` com o motivo dele. A trava da aba do laboratório dentro do Ultra 2 (`useLabExecution`) passa pelo mesmo hook e tem prioridade.
- [x] Limite conhecido até a Fase 4: a aba do laboratório **dentro do Ultra 2** não consulta a trava antes de ligar o REAL dela (a ponte do clássico não sabe da página nova). A Fase 4 remove essa aba.

## Fase 4: tirar o laboratório do Ultra 2 e limpar o clássico

### Tarefa 4.1: aba removida
- [x] Teste: `bearBotUltra2.tsx` não tem a aba "Laboratório W/L"; mostra um aviso curto com link para `/laboratorio-wl` (pode sair depois de algumas versões).
- [x] Remover de `bearBotUltra2.tsx`: `useBearPatternLab`, `useLabExecution`, o estado `tab` e o `PatternLabPanel`.

### Tarefa 4.2: ponte antiga removida
- [x] Apagar `hooks/useLabExecution.ts` e `labExecutionBridge.test.tsx` (os casos viraram testes do executor na Fase 3).
- [x] `BearBot2Engine`: remover `fireExternal`, `externalOrder` e os seus usos (`buildTradeParams`, `finishTrade`, escolha de barreira e proposta), e `resetGale`, se só o laboratório usava. **Manter** `externalHold`: é por ele que a trava entre módulos (`useClassicTradingLock`) segura o clássico. Apagar `bearBot2FireExternal.test.ts`, `bearBot2ExecuteExternal.test.tsx`, `bearBot2ExternalHold.test.ts` e `bearBot2ResetGale.test.ts`, ou reduzi-los ao que o clássico ainda usa.
- [x] `useBearBot2`: remover `executeExternal`, `getLiveState` e `getLiveConfig` se ninguém mais usar. **Manter** `hasLateContract` e o tratamento do contrato tardio (M4).
- [x] `finishTrade` sem o argumento `late`: a liquidação tardia vira método próprio (`settleLateContract` já existe), o que fecha o achado de "Long Parameter List" do review.
- [x] Achados do review que somem com a remoção (registrar no log de progresso): formato `{ sym; kind; barrier }` duplicado, mapa kind → `DIGIT*` repetido, limpeza de estado repetida 4 vezes e guard `externalHold` repetido 4 vezes.

### Tarefa 4.3: Combo e tardio (cancelada: M4 decidiu manter)
- [-] ~~Reverter `paperPending`/`evaluatePaper` do Combo e/ou o tratamento do tardio, com os testes `bearBot2PaperNextTick.test.ts` e os de tardio ajustados para o comportamento antigo.~~

## Fase 5: documentação e fechamento

- [x] `docs/doc_laboratorio_wl/README.md` (novo módulo): mover para lá `LABORATORIO_PADROES.md`, `LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md` e `GUIA_LABORATORIO_WL.md`, e deixar no README do Ultra 2 só um parágrafo com link. Atualizar `docs/index.md`, a tabela de módulos do `CLAUDE.md`, `ARCHITECTURE.md` e `QUALITY_SCORE.md`. `docsHarness.test.ts` cobre os links.
- [x] Guia: o REAL usa stake, gale e stops do próprio laboratório; o requisito "clássico parado" sai e entra a trava de trading.
- [x] Tech-debt: fechar os itens 42–45 que a migração pagou. (Só a parte do 45 foi paga; 42–44 são da lógica do laboratório e seguem abertos.)
- [x] `graphify update .` (grafo regenerado em 2026-12-14, `962bd86`).
- [ ] Gate manual: no roteiro único do plano de [conformidade e homologação](2026-12-15-lab-conformidade-homologacao.md), Tarefa 8, depois das correções. O registro em `/operations` não pode ser conferido em conta virtual: `persistBotOperation` só grava conta real.
- [ ] Mover este plano para `completed/`.

## Riscos

| Risco | Mitigação |
|-------|-----------|
| Executor novo erra em dinheiro real (a ponte antiga levou várias rodadas de correção) | Portar como teste cada caso de `labExecutionBridge.test.tsx` e dos testes de tardio antes de escrever o executor; gate em conta demo antes de liberar |
| Usuário em REAL pelo Ultra 2 durante a Fase 2 | O REAL continua na aba do Ultra 2 até a Fase 4; a página nova só opera papel |
| Duas instâncias do engine no mesmo IndexedDB | Na mesma aba, rotas diferentes nunca montam juntas. Entre abas: confirmado como perda de dados do REAL (R03); a correção está no plano de [persistência](../completed/2026-12-15-lab-persistencia-real.md) |
| Perda de dados do usuário | Chaves de armazenamento não mudam (regra da arquitetura alvo) |
| Concorrência entre módulos na mesma conta | Trava da Tarefa 3.4 (M3) |

## Rollback

Cada fase é um PR. As fases 1 e 2 não mudam comportamento do clássico e podem ficar sozinhas. A Fase 4 é a única que remove código do clássico: se o executor novo falhar em produção, reverter o PR da Fase 4 devolve a aba e a ponte antigas, e as chaves de armazenamento iguais garantem que os dados continuam valendo.

## Critério de pronto

- `/laboratorio-wl` opera papel e REAL sem o Ultra 2 aberto.
- `grep -rn "fireExternal\|externalOrder\|useLabExecution" src/` não encontra nada.
- O guard de arquitetura proíbe `patternLab/` e `digitLab/` de importar o clássico.
- `npm test` verde, gate manual em demo registrado no log abaixo.

## Log de progresso

| Data | Fase/Tarefa | O que aconteceu |
|------|-------------|-----------------|
| 2026-12-15 | Revisão | Conferido contra a [revisão de 2026-12-14](../../doc_laboratorio_wl/REVISAO_LABORATORIO_WL.md): R01, R03, R04, R06 e R08 reabrem as Tarefas 3.1, 3.2 e 3.4. Estado, riscos e gate atualizados; `graphify` marcado como feito. |
| 2026-12-10 | — | Plano escrito a partir do code review da branch `feat/laboratorio-padroes-wl`. |
| 2026-12-14 | Revisão | Code review do módulo: (1) contrato REAL aberto no `dispose` segue ouvido por até `LATE_TTL_MS` só para gravar (`phase: 'detached'`); (2) erro de compra da Deriv (`send` rejeita com o objeto `data.error`) vira texto (`errorText`) e chega ao `gateReason` via `realAborted({ reason })`; (4) trava simétrica: `setExternalHold` desliga o robô do clássico em REAL e o `prepareTrade` recusa ordem REAL com a trava, e o heartbeat do clássico que perde a trava aplica o hold na hora; `metaFor` antes de disparar a ordem real; `exitDigit` desconhecido vira `null` (antes `NaN`, que o restore descartava); suíte estável (`testTimeout` 30 s, limites de desempenho via `perfMs`). Abertos: dívidas 47–49. |
| 2026-12-11 | Fase 5 | Docs do laboratório em `docs/doc_laboratorio_wl/` (README novo com a seção que estava no README do Ultra 2; `GUIA_LABORATORIO_WL.md`, `LABORATORIO_PADROES.md` e `LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md` movidos com `git mv`); o README do Ultra 2 ficou com um parágrafo e o link. `docs/index.md`, tabela de módulos do `CLAUDE.md`, `ARCHITECTURE.md` e `QUALITY_SCORE.md` atualizados. Guia sem os requisitos do REAL pelo clássico. Tela: saíram `RealVia`, a prop `realVia` e a prop `paperMode` (paper do clássico); ficam só os textos do REAL próprio (`labRealTexts` e `labStandalone` reescritos). Mapa kind → contrato Deriv único no laboratório (`DERIV_CONTRACT_TYPE` em `contracts.ts`, usado pelo executor). Dívida 45 reduzida ao que sobrou (montador de views e runner da descoberta); 42–44 não são da migração e seguem abertas. Falta: `graphify update .` (ferramenta não instalada), gate manual em demo e mover o plano para `completed/`. |
| 2026-12-11 | Fase 4 | **4.1:** o Ultra 2 não monta mais `useBearPatternLab`, `useLabExecution` nem o `PatternLabPanel`; no lugar das abas fica um aviso com link para `/laboratorio-wl` (`bearBotUltra2LabTab.test.tsx` reescrito). A trava entre módulos continua (`useClassicTradingLock`), agora só com a fonte de outra aba; o toast da troca de conta fala do laboratório em outra aba. **4.2:** apagados `useLabExecution.ts`, `labExecutionBridge.test.tsx` e `bearBot2ResetGale.test.ts`. `BearBot2Engine` sem `fireExternal`, `externalOrder` e `resetGale`; `finishTrade` sem o argumento `late`: o núcleo comum (TradeLog, PnL, gale, pós-loss) virou `applyResult`, chamado pelo `finishTrade` (trade em andamento: consome stake e score, solta o lock) e pelo `settleLateContract` (tardio, sempre real, não toca no lock); `settleLateContract` perdeu o campo `order`. `useBearBot2` sem `ExternalOrder`, `executeExternal`, `resetGale`, `getLiveState` e `getLiveConfig`. Os testes do contrato tardio (M4) foram mantidos e passaram a comprar pelo `executeTrade` do clássico: `bearBot2LateContract.test.ts` (engine) e `bearBot2LateContractHook.test.tsx` (hook), renomeados com `git mv`. Guarda nova em `architectureGuard.test.ts`: nenhum arquivo de `src/` cita `fireExternal`, `externalOrder`, `ExternalOrder`, `executeExternal`, `useLabExecution`, `getLiveState` ou `getLiveConfig`. Achados do review que sumiram com a remoção: formato `{ sym; kind; barrier }` duplicado, mapa kind → `DIGIT*` da ponte, limpeza de `externalOrder` repetida 4 vezes. Suíte: 1.762/1.764; as 2 falhas são os testes de desempenho (`digitLabAnalyzer`, `labEngine`) sob carga, que passam sozinhos. |
| 2026-12-10 | 1.1 | `services/derivMarkets.ts` com `Market`, `MARKETS` e `isWinCheck`; `bearbot2.types.ts` re-exporta os três (o clássico importa igual). `patternLab/` usa `derivMarkets.ts`; `autoSelect.ts` escolhe o maior score com um `reduce` local (mesma regra de empate de `topOpportunityCandidate`). Guarda nova em `architectureGuard.test.ts`: `patternLab/` e `digitLab/` não importam `bearbot2.*` nem `BearBot2Engine`. |
| 2026-12-10 | 1.2 | `HelpTip.tsx` em `(withSidebar)/components/`; `IntelPanel` e `MarketGrid` do Ultra 2 importam de lá. |
| 2026-12-10 | 1.3 | Tela em `(withSidebar)/laboratorio-wl/components/` (o Windows recusou o `git mv` da pasta inteira; os arquivos foram movidos um a um com `git mv`). `bearBotUltra2.tsx` e 11 testes apontam para o caminho novo. Guarda nova: a tela mora em `laboratorio-wl/` e não importa nada de `bear-bot-ultra-2/`. A pasta não tem `page.tsx`, então ainda não é rota. |
| 2026-12-10 | Fase 3 | Executor REAL próprio: `services/patternLab/realExecutor.ts` (`LabRealExecutor implements RealBridge`, puro, porta injetada) com uma ordem por vez, casamento pelo `contract_id`, timeout de 30 s com espera tardia de até 10 min, erro de compra que libera a porta, gravação com a conta **da compra** e stops do laboratório sobre o PnL REAL do dia. `hooks/useLabRealExecution.ts` liga o executor à Deriv (`buy` no formato da API Options com `currency: 'USD'` como o Differ, `proposal_open_contract` filtrado pelo id, dígitos pelo `*_display_value`), registra como ponte do engine, segura a trava entre módulos em REAL e volta ao papel se a conta mudar. O engine passou a mandar `stake` no `RealEntryRequest` (campo novo; a ponte do clássico ignora). Página nova com REAL habilitado; textos variam por `realVia` (`classico` na aba do Ultra 2, `proprio` na página). Testes novos: `tradingLock`, `labRealExecutor`, `labRealExecution`, `classicTradingLock`; `labStandalone` reescrito. Clássico: 277/277 testes do `main`. **Não testado contra a Deriv**: falta o gate manual em conta demo. |
| 2026-12-10 | Fase 2 | Rota `/laboratorio-wl` (`page.tsx` com `useModuleAccess("BearBotUltra2.0")`, premissa M2) e `LaboratorioWL.tsx`, que monta `useLabMarketFeed` + `useBearPatternLab` + `PatternLabPanel` sem o `useBearBot2` e sem ponte REAL. Entrada "Laboratório W/L" no menu logo abaixo de "Bear Bot Ultra 2.0" (premissa M5, ícone `BeakerIcon`). `PatternLabPanel`/`ExecPanel` ganham a prop opcional `realBlockedReason`: na página nova o botão "Operar no real" fica desabilitado com o motivo; no Ultra 2 a prop não é passada e nada muda. O engine já recusava REAL sem ponte (`Ponte com o engine real indisponível.`). Testes novos: `labPageAccess`, `labMarketFeed`, `labStandalone`, `sideBarLabEntry`. Clássico: os 277 testes do `main` passam (com `--testTimeout=60000`); suíte 1.765/1.774, falhas só nos testes sensíveis a carga já conhecidos. Não conferido no navegador: a página pede login. |
| 2026-12-10 | Fase 1 | **Clássico sem mudança:** os 32 arquivos de teste do clássico que existem no `main` (277 testes, nenhum alterado na branch) rodaram contra o `main` e contra o código da Fase 1 com o mesmo resultado. A única diferença são timeouts de 5 s em `bearBot2EntryScore.test.ts`, que acontecem nas duas versões por lentidão da máquina e passam com `--testTimeout=60000`. Suíte completa: 1.750 de 1.760; as 10 falhas são timeouts ou o teste de desempenho de `labEngine`, todos sensíveis a carga (o `bearBotUltra2LabPhase4UI` passa sozinho). |

## Log de decisões

| Data | # | Decisão |
|------|---|---------|
| 2026-12-10 | — | A execução própria implementa a interface `RealBridge` que já existe; o `PatternLabEngine` não muda por causa da migração. |
| 2026-12-11 | 4.2 | `hasLateContract` fica no `useBearBot2` (pedido do plano), mesmo sem uso hoje: é a consulta do tratamento do tardio. `executeTrade` continua devolvendo o `contract_id` e o `TradeLog` real continua com `contractId` (#38): custam pouco e servem de auditoria. |
| 2026-12-11 | 4.2 | Os ramos `realVia === 'classico'` da tela (`ExecPanel`, `LabHeader`, `PaperPanel`, `PatternLabPanel`) ficam até a Fase 5, junto com os textos do guia: o único que monta a tela hoje passa `realVia="proprio"`. |
| 2026-12-10 | — | Chaves de armazenamento (`bb2_lab_config`, IndexedDB) mantidas para não perder dados de quem já usa. |
| 2026-12-10 | M3 | A trava entre módulos vive no `localStorage` com validade (15 s, renovada a cada 5 s): as páginas do clássico e do laboratório nunca montam juntas na mesma aba, então uma trava em memória não protegeria nada. Storage negado conta como livre (o módulo segue como antes). Sem laboratório em REAL, o clássico não recebe trava nenhuma. |
| 2026-12-15 | M3 | Substitui a decisão abaixo no que toca à segurança: quem decide a posse do REAL passa a ser a Web Locks API; o `localStorage` fica só para o aviso. "Storage negado conta como livre" deixa de valer para o laboratório (plano de [execução REAL](../completed/2026-12-15-lab-execucao-real.md)). |
| 2026-12-10 | M1 | Premissa aplicada: o REAL continua no laboratório, agora pelo executor próprio na página `/laboratorio-wl`. |
| 2026-12-10 | M4 | Levantamento para M4: desde o `main`, três mudanças valem no clássico **mesmo com o laboratório desligado**: (1) papel liquida no tick seguinte com o payout real da proposta, e não no dígito do gatilho com 0,94 fixo (`220d735`); (2) TradeLog do papel grava o sym da pendência (`f223d4a`); (3) contrato real que passa do timeout de 30 s é contabilizado quando o resultado chega, por até 10 min (`9263ea1`, `2af201f`). As três corrigem resultado errado; reverter devolve os bugs. **Decisão: manter as três** (pedido de 2026-12-10). Na Fase 4 elas continuam no clássico, cobertas por `bearBot2PaperNextTick.test.ts` e pelos testes de contrato tardio. |

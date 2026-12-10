# Bear Bot Ultra 2 (v10.0 Refatorado) — Guia Técnico e Manual de Referência Completo

Este documento é o manual técnico definitivo sobre a arquitetura, modelos matemáticos, algoritmos estatísticos, máquina de estados, regras de negócio e integração do **Bear Bot Ultra 2 (v10.0 Refatorado)** no ecossistema `bot-trader`. 

Ele foi estruturado com rigor para que **Inteligências Artificiais** e **desenvolvedores** possam consultar, manter, depurar e evoluir o sistema com precisão cirúrgica sem introduzir regressões ou quebrar invariantes de trading.

---

## 1. Visão Geral e Inovações do Bear Bot Ultra 2

O **Bear Bot Ultra 2** representa uma reformulação arquitetural completa em relação à versão legada. Seu objetivo central é oferecer uma plataforma de alta performance para operações baseadas em dígitos em índices sintéticos da corretora [Deriv](https://deriv.com), combinando inteligência probabilística multi-mercado em tempo real, proteção avançada de capital e execução ultra-rápida.

### Principais Inovações em Relação à Versão 1:
1. **Engine 100% Desacoplada (`BearBot2Engine.ts`)**: Lógica de trading e cálculos matemáticos isolados em TypeScript puro, completamente desacoplados do ciclo de vida e renderização do React 19.
2. **Radar de Dígitos Dinâmicos (Score Composto de 4 Pilares)**: Análise estocástica a cada tick que seleciona dinamicamente o dígito estatisticamente mais seguro para operações `DIFFER`, avaliando 4 sub-modelos concorrentes (Frequência Ponderada Multi-Janela 40%, Cadeia de Markov Inversa 30%, Trigramas Inversos 15% e Resistência à Anomalia 15%).
3. **Dígito Dinâmico com Suporte Pleno a Loss Virtual**: Rastreamento contínuo de perdas virtuais contra o dígito dinâmico calculado a cada tick, suportando regimes Consecutivo e Acumulado em janela deslizante.
4. **Dígito Automático no Modo Differ (`differAutoDigit`)**: Algoritmo que detecta repetições consecutivas ou picos de frequência em janela deslizante gerados pelo Loss Virtual, adotando o dígito perdedor como alvo automático para aposta em `DIFFER`.
5. **Inteligência Probabilística Cross-Market (Score de Oportunidade 0–100)**: Avaliação contínua dos 7 mercados sintéticos baseada em 4 pilares com pesos parametrizáveis pelo perfil de IA (**Conservador**, **Equilibrado** ou **Agressivo**).
6. **Modo Dual-Leg Combo (OVER + UNDER Simultâneo)**: Execução coordenada de duas pernas independentes com liquidação unificada de PnL e suporte a degradação elegante (*demotion*) em caso de falha de uma das pernas.
7. **Prevenção Robusta de Travamentos e Stale Closures**: Substituição de closures estagnadas por listeners desacoplados, além de *Safety Timeouts* de 30s que destravam a engine automaticamente em caso de perdas de pacote no WebSocket.
8. **PropKeeper e Quick Buy (Sub-10ms)**: Manutenção proativa de propostas abertas no WebSocket (`proposal: 1, subscribe: 1`), permitindo compras imediatas pelo `proposal.id` em 1 tick.
9. **Contagem sob Foco (`vlFocusOnly`)**: Isolamento estrito de contagem de perdas virtuais e repetições apenas para o mercado ativo em foco, impedindo compras acidentais por acúmulos fantasmas fora de visão.
10. **Paper Trading Nativo**: Simulação local determinística com avaliação de resultado por tick e contabilidade de PnL e Martingale sem risco de capital.
11. **Proteções Pós-Loss Configuráveis**: Modos alternáveis entre **Recuperação Ativa** (disparos rápidos com Martingale) e **Análise Estocástica** (cooldown obrigatório e reavaliação de filtros estatísticos).

---

## 2. Estrutura de Arquivos e Arquitetura

O módulo segue o padrão arquitetural de **Separação de Responsabilidades (SoC)**:

```
src/
├── app/
│   ├── (withSidebar)/
│   │   └── bear-bot-ultra-2/
│   │       ├── page.tsx                         # Rota Next.js e verificação de autenticação
│   │       ├── bearBotUltra2.tsx                # Orquestrador visual principal (UI / Layout)
│   │       └── components/
│   │           ├── DynamicDigitPanel.tsx        # Painel Dedicado do Radar de Dígitos Dinâmicos
│   │           ├── IntelPanel.tsx               # Painel de IA do Mercado Ativo & Ranking
│   │           ├── MarketGrid.tsx               # Grid dos 7 Mercados & Indicadores Cross-Market
│   │           └── TradeLog.tsx                 # Console de Logs & Exportação CSV
│   ├── hooks/
│   │   └── useBearBot2.ts                       # Hook Bridge (React <-> Deriv WebSocket <-> Engine)
│   └── services/
│       ├── BearBot2Engine.ts                    # Motor de Trading Puro (TypeScript sem React)
│       └── bearbot2.types.ts                    # Tipos, Interfaces e Constantes do Domínio
└── __tests__/
    ├── bearBot2AutoDigit.test.ts                # Testes Unitários do Dígito Automático no Differ
    ├── bearBot2AutoDigitFocus.test.ts           # Testes de Dígito Automático sob Foco (vlFocusOnly)
    ├── bearBot2Combo.test.ts                    # Testes do Modo Combo Dual-Leg
    ├── bearBot2DynamicDigit.test.ts             # Testes do Radar de Dígitos Dinâmicos (Score Composto)
    ├── bearBot2DynamicDigitVL.test.ts           # Testes de Dígitos Dinâmicos integrados com Loss Virtual
    ├── bearBot2FocusVirtualLossGate.test.ts     # Testes do gate de Loss Virtual sob foco e da barreira congelada
    ├── bearBot2Engine.test.ts                   # Testes Centrais do Motor de Trading
    ├── bearBot2EnginePostLoss.test.ts           # Testes da Máquina de Pós-Loss
    ├── bearBot2PatternAB.test.ts                # Testes de Padrões de Markov A -> B
    ├── bearBot2QuickBuy.test.ts                 # Testes de Proposals e Compra Rápida Sub-10ms
    ├── bearBotUltra.test.tsx                    # Testes de Regressão da Versão Ultra 1
    ├── bearBotUltra2.test.tsx                   # Testes de Integração da Página React do Bear Bot 2
    ├── bearBotUltra2AutoDigitUI.test.tsx        # Testes de Interface dos Controles do Dígito Automático
    ├── bearBotUltra2ComboUI.test.tsx            # Testes de Interface do Modo Combo
    ├── bearBotUltra2PageAccess.test.tsx         # Testes de Acesso e Guard de Autenticação
    └── bearBotUltra2PostLoss.test.tsx           # Testes de Interface dos Controles de Pós-Loss
```

### Diagrama de Fluxo de Dados:

```mermaid
flowchart TD
    subgraph Deriv_WebSocket ["Deriv WebSocket Server"]
        WS_Ticks["Market Public WS (Ticks 1s)"]
        WS_Trade["Trading WS (Buy / Proposals / POC)"]
    end

    subgraph Hook_Layer ["Hook Bridge (useBearBot2.ts)"]
        PropKeeper["PropKeeper (Proposal Cache)"]
        SafeTimer["Safety Timeout (30s Lock Release)"]
        AudioSynth["Audio Context WebAPI"]
    end

    subgraph Engine_Layer ["Core Engine (BearBot2Engine.ts)"]
        TickBuffer["Tick Buffer (120 ticks/sym)"]
        MarkovTri["Markov & Trigram Analyzers"]
        IntelBrain["Opportunity Score & 4 Pillars"]
        DynDigit["Dynamic Digit Composite Engine (4 Sub-scores)"]
        AutoDigitEngine["Auto Digit Repetition & Frequency Detector"]
        VLSystem["Virtual Loss System (Consec / Accum / Dynamic / Focus)"]
        GaleManager["Martingale & Capital Control (Mult / Parc)"]
        PostLossSM["Post-Loss State Machine (Recover / Analyze)"]
    end

    subgraph UI_Layer ["React 19 Presentation (bearBotUltra2.tsx)"]
        MGrid["MarketGrid (7 Mercados)"]
        IPanel["IntelPanel (Score & Pilares)"]
        DynPanel["DynamicDigitPanel (Radar & Breakdown)"]
        TLog["TradeLog (Logs & CSV)"]
        Controls["Strategy & Risk Controls"]
    end

    WS_Ticks -->|deriv.tick| Hook_Layer
    Hook_Layer -->|processTick| Engine_Layer
    Engine_Layer -->|subscribe notify| Hook_Layer
    Hook_Layer -->|state / config| UI_Layer
    UI_Layer -->|updateConfig / startBot / manualFire| Hook_Layer
    Engine_Layer -->|triggerAutoTrade| Hook_Layer
    Hook_Layer -->|send buy payload / proposalId| WS_Trade
    WS_Trade -->|proposal_open_contract| Hook_Layer
    Hook_Layer -->|settleContract| Engine_Layer
```

---

## 3. Mercados Suportados e Precisão de Dígitos

O robô opera sobre **7 índices sintéticos contínuos** da Deriv. Como o último dígito é a base de todas as tomadas de decisão, a precisão de casas decimais (*pip size*) de cada índice deve ser rigorosamente respeitada:

| Símbolo (`sym`) | Nome do Índice (`nm`) | Pip Size (Casas Decimais) | Exemplo de Preço | Último Dígito Extraído |
| :--- | :--- | :---: | :---: | :---: |
| `R_100` | Volatilidade 100 | **2** | `1234.56` | **6** |
| `R_75` | Volatilidade 75 | **4** | `8543.2198` | **8** |
| `R_50` | Volatilidade 50 | **4** | `3421.5672` | **2** |
| `R_25` | Volatilidade 25 | **3** | `1987.654` | **4** |
| `R_10` | Volatilidade 10 | **3** | `6543.210` | **0** |
| `RDBEAR` | Bear Market Index | **4** | `4321.8765` | **5** |
| `RDBULL` | Bull Market Index | **4** | `7890.1234` | **4** |

### Algoritmo de Extração de Dígito (`extractLastDigit`):
```typescript
export function extractLastDigit(price: number, symbol: string): number | null {
  const pipSizes: Record<string, number> = {
    R_100: 2, R_75: 4, R_50: 4, R_25: 3, R_10: 3,
    RDBEAR: 4, RDBULL: 4,
  };
  const pip = pipSizes[symbol];
  if (pip === undefined) return null;
  const priceStr = price.toFixed(pip);
  return Number(priceStr.slice(-1));
}
```

---

## 4. Modos de Operação e Condições de Vitória

O Bear Bot Ultra 2 suporta 4 modalidades fundamentais de contrato com barreiras matemáticas distintas:

```mermaid
classDiagram
    class ContractMode {
        <<enumeration>>
        OVER
        UNDER
        DIFFER
        COMBO
    }
```

### 4.1 Modo OVER (`DIGITOVER`)
* **Condição de Vitória:** O último dígito final $r > \text{digit}$.
* **Conjunto de Perdedores:** $\{0, 1, \dots, \text{digit}\}$.
* **Taxa de Acerto Teórica:** $\frac{9 - \text{digit}}{10} \times 100\%$.

### 4.2 Modo UNDER (`DIGITUNDER`)
* **Condição de Vitória:** O último dígito final $r < \text{digit}$.
* **Conjunto de Perdedores:** $\{\text{digit}, \text{digit}+1, \dots, 9\}$.
* **Taxa de Acerto Teórica:** $\frac{\text{digit}}{10} \times 100\%$.

### 4.3 Modo DIFFER (`DIGITDIFF`)
* **Condição de Vitória:** O último dígito final $r \neq \text{digit}$.
* **Conjunto de Perdedores:** $\{\text{digit}\}$ (apenas o dígito alvo).
* **Taxa de Acerto Teórica:** $90\%$.

O modo `DIFFER` conta com **4 modalidades de seleção de dígito alvo**:

| Modalidade | Chave de Configuração | Requisitos | Descrição Operacional |
| :--- | :--- | :--- | :--- |
| **Manual Fixo** | Padrão | N/A | O operador seleciona manualmente um dígito de $0$ a $9$ nos botões. |
| **Dígito Dinâmico** | `differDynamicDigit: true` | N/A (opcional `vlOn`) | Avalia 4 sub-modelos a cada tick e seleciona o dígito estatisticamente mais frio/seguro. Suporta Loss Virtual nativo. |
| **Dígito Automático** | `differAutoDigit: true` | Exige `vlOn: true` e `differDynamicDigit: false` | Detecta repetições consecutivas ou acúmulos por janela do Loss Virtual e seleciona o dígito perdedor como alvo. |
| **Padrão $A \to B$** | `patTrigger: true` | Exige `differDynamicDigit: false` e `differAutoDigit: false` | Monitora transições probabilísticas armadas. Quando sai o dígito $A$, entra em Differ contra o dígito $B$. |

> [!NOTE]
> **Regra de Exclusão Mútua na Interface:**
> Ao ativar o toggle `differDynamicDigit`, o sistema automaticamente desativa `differAutoDigit` e `patTrigger`. Da mesma forma, os seletores manuais de dígito fixo (0 a 9) ficam desabilitados/opacos para evitar inconsistências de estado.

### 4.4 Modo COMBO (Dual-Leg Simultâneo)
O modo **COMBO** adquire simultaneamente duas pernas independentes de proteção:
* Perna 1: `DIGITOVER` com barreira `comboOver` (Padrão: 5).
* Perna 2: `DIGITUNDER` com barreira `comboUnder` (Padrão: 4).
* **Condição de Vitória:** $r < \text{comboUnder} \lor r > \text{comboOver}$.
* **Zona de Perda:** $\min(\text{comboUnder}, \text{comboOver}) \le r \le \max(\text{comboUnder}, \text{comboOver})$.
* **Mecânica de Execução e Degradação Elegante (*Demotion*):**
  * O bot submete duas ordens `buy` com stakes individuais.
  * Se ambas as ordens forem aceitas, o bot aguarda a liquidação das duas pernas (`comboPending.legs = 2`), somando os lucros líquidos. O trade só é considerado `LOSS` se ambas as pernas perderem.
  * Se uma perna for aceita e a outra for rejeitada pela corretora (ex: erro de saldo ou cotação), a engine aciona `demoteComboToSingle()`, rebaixando o trade imediatamente para uma operação de perna única sem quebrar o controle de Martingale ou travar a aplicação.

---

## 5–9. Score de Oportunidade e seleção de dígito

O Score de Oportunidade (0–100, a cada 3 ticks, nos 7 índices) combina pressão de perdedores, força do padrão A → B, progresso do Loss Virtual e sincronia entre mercados, e libera ou barra a entrada pelo AI Gate. No Differ, o dígito sai do radar de dígitos dinâmicos ou do dígito automático guiado pelo Loss Virtual; χ² e padrões A → B validam o desvio.

Detalhe completo, fórmulas e invariantes: [SCORE_E_SELECAO_DE_DIGITO.md](SCORE_E_SELECAO_DE_DIGITO.md).

---

## 10–14. Loss Virtual, capital e execução

O Loss Virtual conta perdas simuladas (consecutivas ou acumuladas, com contagem sob foco opcional) antes de liberar a entrada real. Martingale e pós-loss controlam a stake; o PropKeeper mantém propostas assinadas e compra pelo `proposal.id` sem esperar cotação; travas de taxa, timeouts e concorrência impedem ordem duplicada; os módulos ligam em etapas conforme os ticks chegam.

Detalhe completo: [RISCO_E_EXECUCAO.md](RISCO_E_EXECUCAO.md).

---

## 15. Suíte de Testes Automatizados (Vitest)

O Bear Bot Ultra 2 possui cobertura massiva de **15 suítes de testes unitários e de integração com 151 cenários validados**:

### Comandos de Execução dos Testes:
```bash
# Executar todas as 15 suítes de testes do Bear Bot 2
npx vitest run src/__tests__/bearBot*

# Executar testes específicos de Dígitos Dinâmicos
npx vitest run src/__tests__/bearBot2DynamicDigit.test.ts
npx vitest run src/__tests__/bearBot2DynamicDigitVL.test.ts
npx vitest run src/__tests__/bearBot2FocusVirtualLossGate.test.ts

# Executar testes específicos de Dígito Automático
npx vitest run src/__tests__/bearBot2AutoDigit.test.ts
npx vitest run src/__tests__/bearBot2AutoDigitFocus.test.ts

# Executar testes de Interface React
npx vitest run src/__tests__/bearBotUltra2.test.tsx
npx vitest run src/__tests__/bearBotUltra2AutoDigitUI.test.tsx
```

---

## 16. Guia Rápido de Consulta para Agentes de IA

Ao realizar manutenções, melhorias ou alterações no Bear Bot Ultra 2, obedeça rigorosamente às seguintes diretrizes:

1. **Nunca quebre o desacoplamento da Engine:** Toda lógica matemática, cálculo de probabilidade, controle de PnL e gestão de estado de trading pertence exclusivamente a `src/app/services/BearBot2Engine.ts`. Componentes React devem apenas exibir o estado retornado por `getState()`.
2. **Respeite a sincronização de `config.digit`:** Tanto no Dígito Dinâmico (`differDynamicDigit`) quanto no Dígito Automático (`differAutoDigit`), `config.digit` e os mapas de estado (`autoDigitBySym`) devem ser sincronizados continuamente para garantir coerência entre UI, proposals e submissão de ordens.
3. **Não altere contratos sem atualizar `buildLoserSet` e `isWinCheck`:** Essas duas funções em `bearbot2.types.ts` são a referência única de verdade para definir se um dígito é vencedor ou perdedor em qualquer modo.
4. **Isolamento de Contagem em Loss Virtual:** Sempre utilize `ticksSinceReset[sym]` ao calcular janelas de Loss Virtual para evitar falsos disparos com dados históricos defasados.
5. **Respeite o destravamento seguro (`abortPendingTrade`):** Em caso de erros de API ou abortos manuais, sempre utilize `abortPendingTrade()` para liberar a trava `tradeLock` sem registrar falsas derrotas ou avançar o Martingale indevidamente.
6. **Mantenha os testes verdes:** Toda nova funcionalidade deve vir acompanhada de testes em `src/__tests__/` e aprovada via `npx vitest run src/__tests__/bearBot*`.

---

## Persistência de Operações Reais (tabela `Operation`)

Todo contrato **real** comprado por este robô é gravado na tabela `Operation` ao ser liquidado, igual à tela de operação manual (`home`). A gravação usa `persistBotOperation(poc, accountInfo)` em `src/app/services/botOperationPersistence.ts`, que reaproveita `buildOperationRecord` e `saveOperation` (`POST /api/operation`).

- **Só conta real:** o tipo de conta vem do token ativo (`accountInfo.activeToken`). Conta demo, Paper Trading ou conta não identificada não são gravadas.
- **Só contratos do próprio robô:** POCs de outros módulos ou reenviados na reconexão do WebSocket são ignorados. Cada perna do Combo é gravada como uma operação.
- **Sem duplicidade:** o robô grava cada `contract_id` uma vez, e a rota rejeita `operationId` repetido.
- **Falha não trava o robô:** erro de rede ou POC incompleto vai para o console. PnL, martingale e trava de trade seguem normalmente.

## Laboratório de Padrões W/L (em desenvolvimento)

Aba **Laboratório W/L** da tela do Ultra 2, módulo isolado em `src/app/services/patternLab/` (sem React, sem `window`) com ponte em `hooks/useBearPatternLab.ts`. Fica atrás da chave `labOn` (padrão **desligado**): desligado, não abre IndexedDB, não pede histórico, não escuta ticks e não coleta payout; o bot clássico não muda.

- **Spec do cliente:** [LABORATORIO_PADROES.md](LABORATORIO_PADROES.md). **Plano e decisões:** [exec-plans/active/2026-11-28-laboratorio-padroes-wl.md](../exec-plans/active/2026-11-28-laboratorio-padroes-wl.md).
- **Fase 1 (entregue): coleta e leitura, sem operar.**
  - Buffer da janela próprio de 508 dígitos por volatilidade (o buffer de 120 do `BearBot2Engine` não muda). A varredura da janela olha até `maxLen` dígitos antes dela: padrão que começa antes da janela conta se a entrada cair dentro (a taxa natural e a fita seguem só com os `windowSize` dígitos) e histórico longo de 5.000 (até 20.000) em IndexedDB com epoch, com fallback em memória.
  - Histórico via `ticks_history` paginado (5.000 por página) e preenchimento só da lacuna na reconexão.
  - Fita W/L por contrato (Over/Under/Differ, até 6 ativos; Differ todos não conta no limite), métricas da janela rotuladas "margem estimada (não validada)", payout real por proposals sem subscribe (exige conta), painel Saúde do RNG (qui-quadrado + autocorrelação lag 1).
- **Fase 2 (entregue): ranking, papel com saldo próprio, controle e menor custo. Só opera em PAPEL.**
  - Ranking exploratório da janela (ordem: margem, vantagem, estouros, loss máx., tamanho, custo, validação), padrões manuais com etiqueta `[manual]` e filtro por contrato. A margem segue "estimada".
  - Papel operacional (`decision.ts`, `ledger.ts`): "Operar em papel" trava volatilidade × contrato × padrão; uma operação por vez, liquida no tick seguinte com o payout real, gale espera o padrão se formar de novo (sem sobreposição), stop win/loss sobre o saldo de papel próprio ($100 por padrão), ZERAR PAPEL. Não usa o saldo nem o PnL do bot clássico, e o `BearBot2Engine` não é tocado.
  - Menor custo (`cost.ts`): custo por $1 de cada volatilidade × contrato com a taxa teórica, margem da casa e custo do ciclo de gale.
  - Grupo de controle (`control.ts`): entradas aleatórias com a mesma frequência, stake virtual $1, nunca envia ordem; comparado com os padrões operados.
  - Log com os campos do item 18 e CSV próprio do laboratório (aba Log). O saldo e o log de papel ficam em IndexedDB.
- **Fase 3 (entregue): descoberta e validação fora da amostra. Continua só em PAPEL.**
  - Descoberta (`discovery.ts`, Web Worker com fallback síncrono): testa os padrões de 4 a 8 resultados por volatilidade × contrato contra o p0 teórico e filtra com Benjamini-Hochberg (FDR 5% por padrão). Roda com a descoberta automática ligada (a cada 50 ticks) ou no GERAR AGORA. Quem passa vira CANDIDATO e grava o ponto de corte: o último tick que a descoberta viu.
  - Validação sombra (`validation.ts`): só ticks depois do corte valem. Cada disparo é uma entrada de $1 virtual (com o gale configurado) e alimenta o SPRT (δ 0,03, α 5%, β 20%, piso de 100 entradas, teto de 1.000). Ao ficar EM PROVA o padrão mostra a barra do placar; APROVADO exige LLR ≥ +2,77 e estouros dentro do limite; REPROVADO (LLR ≤ −1,56 ou teto) entra em quarentena por `historyMax` ticks.
  - Ciclo de vida (`lifecycle.ts`): CANDIDATO → EM PROVA → APROVADO → EM QUEDA → SUSPENSO, janela móvel fora da amostra (Wilson abaixo do empate, 3 reavaliações seguidas suspendem), queda de 15 pts da assertividade de aprovação suspende, Reativar volta a EM PROVA com LLR 0. Fixado nunca é removido.
  - Aba **Gerados**: rodada atual (N testes, FDR, aprovados pelo BH), filtro por status, margem validada em verde/vermelho, exportar/importar JSON (importa tudo como CANDIDATO com corte novo) e LIMPAR HISTÓRICO por volatilidade, contrato ou tudo (fixados ficam; por contrato, o REPROVADO fica até o fim da quarentena). Se o worker da descoberta falhar, a descoberta automática é pausada com aviso (GERAR AGORA segue); desligar e ligar o laboratório tenta de novo. A caixa "validar" dos padrões manuais cria uma prova por volatilidade × contrato. Com um gerador justo, quase nada chega a APROVADO: isso é o esperado.
- **Fase 4 (entregue): automático, REAL e pausa.**
  - **Modo próprio e efêmero:** o laboratório nasce em PAPEL a cada carga (nunca é gravado). REAL exige conta conectada, Paper Trading do clássico desligado e robô clássico parado, e pede `Você vai operar com dinheiro real. Confirmar?`. Pedida no meio de um ciclo de gale, a troca só vale quando o ciclo termina.
  - **Execução real pelo engine clássico** (`hooks/useLabExecution.ts`): o laboratório decide o que e quando; a ponte chama `executeExternal` (`BearBot2Engine.fireExternal`), que compra o contrato pedido **sem alterar a tela do clássico** (`activeSym`/`mode`/`digit`). **Stake, gale, stop win/loss e taxa são os do bot clássico**; o resultado volta pelo `TradeLog` real. Estouro de gale (`maxGales` do laboratório) zera o gale do clássico (`BearBot2Engine.resetGale`). O stake/gale/stop da aba Papel valem só para o papel.
  - **Automático** (`autoSelect.ts`): escolhe entre os padrões que dispararam no tick. No REAL só entra APROVADO com margem validada positiva (regra fixa); no papel também aceita EM PROVA. Filtros: Top 1/3 por volatilidade, vantagem mínima, estouros, loss seguido, só um contrato, só os N de menor custo, priorizar menor custo no empate. Sem padrão aprovado o status é `Aguardando padrão validado` (esperado com RNG justo).
  - **Manual no REAL** com padrão não validado pede `Padrão sem validação fora da amostra. Expectativa estimada: −X¢ por $1. Confirmar?`.
  - **Pausa por volatilidade** (`pause.ts`): depois de um estouro (ou N losses seguidos) a volatilidade sai do automático por 1–60 min, com contagem e "Liberar". Com o gatilho por losses a pausa vale também no meio do gale (o ciclo espera e retoma no mesmo nível). No manual só avisa.
  - O log e o CSV do laboratório incluem as entradas REAL (sem saldo de papel).
  - **Contrato que passa do timeout de 30 s:** o hook espera o POC por até 10 min e contabiliza o resultado tardio (PnL, log, gale e banco; combo vira um trade só com o líquido). Enquanto ele puder liquidar, o laboratório não manda outra ordem real. O resultado segue o ciclo do laboratório só se o ciclo não mudou (REAL, mesmo gale); depois de Encerrar ciclo ou trocar de modo, entra só no registro do real.
  - **Casamento pelo `contract_id`:** `executeExternal` devolve o `contract_id` comprado e o `TradeLog` real de uma perna o carrega (`contractId`). A ponte do laboratório só aceita como resultado (normal ou tardio) o trade desse contrato; sem o id, cai na identidade do trade mais novo e no sym/barreira.
  - O ciclo do papel (seleção, gale, estouros) sobrevive a recarregar a página; totais e resultado por padrão são cumulativos. Aba Log: papel por padrão, real por padrão e real por contrato (hoje e total). No CSV o `id` é texto com prefixo do tipo: `P` papel, `R` real, `C` controle (ex.: `P12`). Dois botões: "Baixar CSV" (vírgula, ponto decimal) e "CSV para Excel (pt-BR)" (ponto e vírgula, vírgula decimal). `posicao_ranking` é a posição no ranking completo do par, sem o corte do topN nem o filtro da tela, e pode diferir da vista no card. Ela vem do último ranking calculado (o da última atualização da tela, no máximo alguns ticks atrás); wilson, margem e expectativa são da janela no tick da entrada.
- **Loss virtual por padrão** (`virtualLoss.ts`, plano [2026-12-10](../exec-plans/active/2026-12-10-loss-virtual-laboratorio-wl.md)): antes de abrir um ciclo, o padrão precisa acumular N losses virtuais. Um loss virtual é uma formação do padrão sem entrada (porta fechada) cujo tick seguinte dá LOSS. As regras são as do Loss Virtual do clássico: consecutivo (win zera) ou acumulado (losses nas últimas `vlWindow` formações). O contador é por volatilidade × contrato × padrão, então R_100 e R_75 nunca se misturam. "Depois de entrar": **Voltar a analisar** zera o contador quando o ciclo abre; **Continuar operando** mantém a porta aberta até um estouro. O gale nunca é bloqueado. Vale no manual e no automático, em papel e REAL. A seção "Loss virtual" fica no painel Execução, o card mostra "Loss virtual X/N" e o CSV ganhou a coluna `loss_virtual`. Desligado (padrão), nada muda. Validação sombra, SPRT e ranking não são afetados. Os contadores não são gravados.
- **Estatística pura** em `patternLab/stats.ts` (Wilson, normal, qui-quadrado, BH, SPRT), testada contra valores de referência. Testes `src/__tests__/lab*.test.ts`.


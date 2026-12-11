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

## Laboratório de Padrões W/L

O laboratório saiu da tela do Ultra 2 e virou módulo próprio, na rota `/laboratorio-wl`, com REAL próprio (stake, gale e stops dele) e trava de REAL entre os dois módulos. No Ultra 2 ficou só um aviso com link. Documentação em [doc_laboratorio_wl/README.md](../doc_laboratorio_wl/README.md).

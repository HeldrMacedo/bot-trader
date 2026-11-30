# Bear Bot Ultra 2 — Loss Virtual, capital e execução

Seções 10 a 14 do [README](README.md): Loss Virtual e contagem sob foco, gerenciamento de capital e martingale, execução de baixa latência (PropKeeper), proteções de taxa e concorrência, cronograma de ativação por ticks.

---

## 10. Sistema de Loss Virtual (VL) e Contagem sob Foco

O Loss Virtual simula perdas fictícias em background para filtrar momentos desfavoráveis do mercado.

### 10.1 As 3 Modalidades de Rastreamento de Loss Virtual:
1. **Loss Virtual Tradicional (OVER, UNDER, COMBO e DIFFER Fixo):**
   * Avalia os dígitos perdedores definidos por `buildLoserSet(mode, digit)`.
2. **Loss Virtual com Dígito Automático (`differAutoDigit`):**
   * Rastreia repetições do mesmo dígito ou picos de frequência em janela deslizante.
3. **Loss Virtual com Dígito Dinâmico (`differDynamicDigit`):**
   * Avalia a cada tick se o dígito emitido foi idêntico ao dígito dinâmico recomendado calculado com base nos ticks anteriores (`vlLossHistory`).

### 10.2 Isolamento Pré-Início (`ticksSinceReset`)
Para garantir que ticks anteriores ao acionamento do robô não causem falsas entradas imediatas:
* Ao iniciar o robô (`startBot`), trocar configurações ou liquidar uma operação, a variável `ticksSinceReset[sym]` é zerada.
* A janela ativa calculada é estritamente:
  $$\text{WindowSize} = \min(\text{ticksSinceReset}[sym], \text{vlWindow})$$
* A fatia de ticks utilizada previne a armadilha do `slice(-0)` do JavaScript:
  $$\text{slice} = \text{WindowSize} > 0 \;?\; \text{digits.slice}(-\text{WindowSize}) : []$$

### 10.3 Contagem sob Foco (`vlFocusOnly`)
Quando ativado no modo Multi-Mercado (`multiOn = true`):
* Apenas o mercado em foco acumula perdas virtuais.
* Ao trocar de mercado (manual ou automaticamente), os contadores do mercado anterior e do novo mercado são resetados a zero, garantindo que o trader só opere após a maturação das condições sob observação ativa.

---

## 11. Gerenciamento de Capital, Martingale e Pós-Loss

### 11.1 Modos de Martingale
1. **Multiplicador Clássico (`galeMode: 'mult'`):**
   $$\text{Stake}_{\text{next}} = \text{Stake}_{\text{initial}} \times \text{Gale}^{\text{GaleLevel}}$$
   * Após vitória: $\text{GaleLevel} = 0$, retorna ao stake base.
2. **Martingale Parcelado (`galeMode: 'parc'`):**
   * Divide o prejuízo acumulado $\text{LossAcum}$ pelo número de parcelas configuradas $\text{galeParcels}$ (ex: 2 a 5 parcelas):
     $$\text{Stake}_{\text{next}} = \text{Stake}_{\text{initial}} + \frac{\text{LossAcum} / \text{ParcelsLeft}}{\text{Payout}}$$
   * Cada vitória deduz o lucro auferido de $\text{LossAcum}$ e consome uma parcela (`parcelsLeft--`). Quando $\text{LossAcum} \le 0$, o sistema retorna ao stake inicial.

### 11.2 Modos Pós-Loss (`postLossMode`)
Configurável via toggle `postLossOn`:

```mermaid
stateDiagram-v2
    [*] --> OperacaoNormal
    OperacaoNormal --> LossDetectado: Resultado LOSS
    
    state postLossMode {
        LossDetectado --> ModoRecover: postLossMode === 'recover'
        LossDetectado --> ModoAnalyze: postLossMode === 'analyze'
        
        ModoRecover --> DisparoRecuperacao: Delay expirado & Tentativas > 0
        DisparoRecuperacao --> OperacaoNormal: WIN (Reset Gale)
        DisparoRecuperacao --> ModoRecover: Novo LOSS (Tentativas--)
        ModoRecover --> OperacaoNormal: Tentativas Esgotadas (Reset)
        
        ModoAnalyze --> CooldownTimer: Aguarda cooldownSec (ex: 5s a 60s)
        CooldownTimer --> ResetVL: Zera Loss Virtual e Ticks
        ResetVL --> OperacaoNormal: Reavalia filtros estatísticos
    }
```

1. **Modo Recuperar (`recover`):**
   * Executa até `recoverMaxAttempts` disparos consecutivos após um intervalo de `recoverDelay` ms.
   * **Bypass de Score:** Durante a recuperação, o AI Gate é aberto para permitir a recuperação imediata.
2. **Modo Analisar (`analyze`):**
   * Pausa todas as operações durante `cooldownSec` segundos.
   * Ao expirar o tempo, reseta os contadores de Loss Virtual e exige que as condições estatísticas ideais se formem novamente.

---

## 12. Execução de Baixa Latência: PropKeeper e Pre-opened Proposals

Para atingir execução de ordens com latência inferior a **10ms**, o Bear Bot Ultra 2 mantém propostas abertas e ativas em tempo real no WebSocket da Deriv:

1. **Subscrição Contínua (`ensureProposal`):**
   * O hook calcula os contratos necessários para o setup atual através de `engine.getRequiredProposals()` (ex: `DIGITDIFF` na barreira calculada pelo dígito dinâmico, ou `DIGITOVER 5` + `DIGITUNDER 4`).
   * Envia `{ proposal: 1, subscribe: 1, amount: curStake, ... }` com uma chave passthrough única (`sym|contract_type|barrier|stake`).
2. **Execução Instantânea por `proposal.id`:**
   * Quando o sinal de compra é disparado, a engine envia o payload de compra rápida:
     $$\text{Payload} = \{ \text{buy}: \text{proposalId}, \text{price}: \text{stake} \}$$
   * A corretora processa o preenchimento no próximo tick disponível sem recálculo de preço.
3. **PropKeeper (Manutenção Cíclica):**
   * Um temporizador a cada 4 segundos (`useEffect`) valida se as propostas continuam prontas e renova propostas consumidas ou invalidadas após alterações de stake ou mercado.

---

## 13. Proteções de Taxa, Timeouts e Concorrência

| Mecanismo de Segurança | Arquivo de Implementação | Descrição |
| :--- | :--- | :--- |
| **`tradeLock`** | [`BearBot2Engine.ts`](../../src/app/services/BearBot2Engine.ts) | Trava atômica que impede abertura de novas ordens enquanto houver uma operação em andamento ou pendente de liquidação. |
| **`maxTradesHour`** | [`BearBot2Engine.ts`](../../src/app/services/BearBot2Engine.ts) | Limita a quantidade máxima de trades em uma janela deslizante de 60 minutos (1 a 500 trades/h). |
| **`tradeCooldownMs`** | [`BearBot2Engine.ts`](../../src/app/services/BearBot2Engine.ts) | Impõe intervalo mínimo obrigatório entre o fim de uma operação e o início da próxima (0 a 600.000 ms). |
| **`SAFETY_TIMEOUT_MS` (30s)** | [`useBearBot2.ts`](../../src/app/hooks/useBearBot2.ts) | Se a Deriv não enviar a confirmação de encerramento (`proposal_open_contract`) em 30 segundos, o bot destrava automaticamente chamando `abortPendingTrade`, sem afetar PnL ou Martingale. |
| **Anti-Flicker Switch (3s)** | [`BearBot2Engine.ts`](../../src/app/services/BearBot2Engine.ts) | Trava temporal de 3 segundos entre trocas automáticas de mercado na tela para evitar fadiga visual e oscilações concorrentes. |

---

## 14. Cronograma de Ativação Progressiva por Ticks

O robô inicializa suas análises estocásticas de forma progressiva à medida que os ticks chegam do WebSocket:

```
[0 ticks]    Início da coleta
  │
  ├─► [3 ticks]   ⚡ Atualização do Score de IA (Ciclos de 3 em 3 ticks)
  │
  ├─► [5 ticks]   🎯 Radar de Dígitos Dinâmicos inicializa cálculo do Score Composto
  │
  ├─► [8 ticks]   🔍 Detecção de Padrões A -> B de Markov ativada
  │
  ├─► [10 ticks]  📊 Taxa Observada de Win Rate exibida no painel
  │
  ├─► [12 ticks]  ⚠️ Anomalia de Mercado recente (Janela de 25 ticks)
  │
  ├─► [30 ticks]  📐 Teste de Bondade de Ajuste Qui-Quadrado (χ²)
  │
  └─► [50 ticks]  🎯 ANÁLISE COMPLETA CONCLUÍDA (Status "coletando dados" -> Liberação Plena)
```

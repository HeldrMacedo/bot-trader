# Bear Bot Ultra 2 — Score de Oportunidade e seleção de dígito

Seções 5 a 9 do [README](README.md): Score de Oportunidade e AI Gate, radar de dígitos dinâmicos, dígito automático com Loss Virtual no Differ, comparativo dos modos de seleção e os testes estatísticos (χ² e padrões A → B).

---

## 5. Cérebro de Inteligência Artificial: Score de Oportunidade e os 4 Pilares

O **Score de Oportunidade** ($0$ a $100$) é a métrica mestra calculada a cada 3 ticks para todos os 7 índices simultaneamente. Ele decide se o robô tem permissão para operar automaticamente e qual mercado deve receber o foco de operações.

### 5.1 A Fórmula de Cálculo
$$\text{OpportunityScore} = (100 - \text{Pressure}) \times w_{\text{Pressure}} + \text{PatternStrength} \times w_{\text{Pattern}} + \text{VLProgress} \times w_{\text{VL}} + \text{SyncScore} \times w_{\text{Sync}}$$

### 5.2 Ponderação por Perfil de IA (`aiMode`)
Os pesos dos 4 pilares adaptam-se dinamicamente conforme o perfil selecionado pelo trader:

| Perfil de IA | Pressão ($w_{\text{Pressure}}$) | Padrão ($w_{\text{Pattern}}$) | Loss Virtual ($w_{\text{VL}}$) | Sincronia ($w_{\text{Sync}}$) | Foco Principal |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Conservador** | **0.45 (45%)** | 0.20 (20%) | 0.25 (25%) | 0.10 (10%) | Máxima aversão a anomalias e excesso de perdedores |
| **Equilibrado** *(Padrão)* | **0.35 (35%)** | 0.25 (25%) | 0.25 (25%) | 0.15 (15%) | Balanceamento ideal de todos os fatores |
| **Agressivo** | **0.25 (25%)** | **0.30 (30%)** | 0.20 (20%) | **0.25 (25%)** | Aproveitamento de padrões fortes e confirmação cruzada |

---

### 5.3 Os 4 Pilares Detalhados

#### Pilar 1: Pressão de Perdedores (`100 - pressure`)
Avalia a concentração recente de dígitos perdedores comparando 3 janelas deslizantes (10, 25 e 50 ticks) contra a fração teórica esperada $E = \frac{|\text{Losers}|}{10}$:
$$\text{Excess}_n = \frac{f_n - E}{\max(E, 0.05)}$$
$$\text{Pressure} = \text{clamp}\left(0, 100, \text{round}\left(\frac{\text{Excess}_{10} + \text{Excess}_{25} + \text{Excess}_{50}}{3} \times 100\right)\right)$$
* Se dígitos perdedores saíram em excesso, a pressão é alta (ex: 70%), derrubando a segurança do mercado para $100 - 70 = 30\%$.

#### Pilar 2: Força do Padrão $A \to B$ (`patternStrength`)
Mede a consistência estocástica de repetição do par $A \to B$:
* Se o padrão estiver armado (`armed = true`): Pontuação base de **40%**.
* **Bônus Adicionais:**
  * Força Condicional $P(B \mid A) \ge 0.50$: **+20%**
  * Limite Inferior de Wilson $LB \ge 0.30$: **+15%**
  * Lift Estatístico $\frac{P(B \mid A)}{P(B)} \ge 1.50$: **+15%**
  * Estabilidade Temporal $\ge 3$ ticks consecutivos: **+10%**
* Pontuação máxima: **100%**.

#### Pilar 3: Progresso de Loss Virtual (`vlProgress`)
Mede a proximidade de abertura do gatilho de Loss Virtual configurado (`vlQty`):
$$\text{VLProgress} = \min\left(100, \text{round}\left(\frac{\text{Count}}{\text{vlQty}} \times 100\right)\right)$$
* Se o Loss Virtual estiver desativado ou o gatilho atingido, contribui com **100%**.

#### Pilar 4: Sincronia Cross-Market (`syncScore`)
Mede a ocorrência simultânea do mesmo par $A \to B$ nos outros 6 mercados monitorados:
$$\text{SyncScore} = \min\left(100, \text{round}\left(\frac{\text{Outros Mercados com o mesmo } A \to B}{3} \times 100\right)\right)$$

---

### 5.4 Classificação e Portão de IA (AI Gate)

| Faixa do Score | Classificação (`recommendation`) | Rótulo Visual | Ação Recomendada |
| :---: | :---: | :---: | :--- |
| **80 a 100** | `strong_buy` | ⭐ **COMPRA FORTE** | Condições ideais. IA autoriza entrada plena. |
| **60 a 79** | `buy` | ✓ **COMPRA** | Mercado favorável. Operação segura. |
| **40 a 59** | `neutral` | ◌ **NEUTRO** | Condições medianas. Entrada permitida no limite inferior. |
| **20 a 39** | `avoid` | ✕ **EVITAR** | **Bloqueio de Entrada.** Anomalias ou pressão alta. |
| **0 a 19** | `strong_avoid` | ⛔ **EVITAR FORTE** | **Bloqueio Rigoroso.** Risco extremo de perda. |

> [!IMPORTANT]
> **Regra do AI Gate:**
> No modo automático, o robô exige `OpportunityScore === aiMinScore` para abrir ordens reais: só entra com o score exatamente igual ao mínimo, acima ou abaixo dele a ordem é abortada. O `aiMinScore` é editável no campo **Score mín.** do painel IA Cross-Market (0 a 100, padrão 40); `0` desliga o veto. A exceção é o modo pós-loss `recover`; o Loss Virtual é exigido à parte, em conjunto com o score. No modo Múltiplos Mercados, o mercado em foco só segura o foco contra um candidato de score maior enquanto estiver exatamente no score mínimo (ou ainda coletando histórico).

---

## 6. Radar de Dígitos Dinâmicos (Score Composto e Integração com Loss Virtual)

O **Radar de Dígitos Dinâmicos** (`differDynamicDigit`) é um motor estatístico avançado projetado para superar a vulnerabilidade da escolha de dígitos estáticos no modo `DIFFER`. A cada novo tick recebido, ele avalia individualmente todos os dígitos de $0$ a $9$ através de **4 sub-modelos estocásticos**, identificando o dígito com menor probabilidade estatística de sair no próximo tick.

```mermaid
graph LR
    D[Dígitos 0 a 9] --> F[Frequência Multi-Janela 40%]
    D --> M[Markov Inverso 30%]
    D --> T[Trigrama Inverso 15%]
    D --> A[Resistência Anomalia 15%]
    F --> C[Score Composto 0-100]
    M --> C
    T --> C
    A --> C
    C --> B[Melhor Dígito Escolhido]
    B --> VL[Avaliação de Loss Virtual]
    VL --> O[Disparo de Ordem DIFFER]
```

### 6.1 Os 4 Sub-Scores do Modelo Composto

Para cada dígito candidato $d \in \{0, 1, \dots, 9\}$:

1. **Score de Frequência Multi-Janela ($S_F$ — Peso 40%):**
   Combina as frequências de $d$ nas últimas 10, 25 e 50 rodadas:
   $$f_{\text{pond}} = 0.5 \times f_{10}(d) + 0.3 \times f_{25}(d) + 0.2 \times f_{50}(d)$$
   $$S_F(d) = \text{clamp}\left(0, 100, \text{round}\left(100 \times \left(1 - \frac{f_{\text{pond}}}{0.30}\right)\right)\right)$$

2. **Score de Markov Inverso ($S_M$ — Peso 30%):**
   Calcula a probabilidade de transição empírica do dígito do último tick ($\text{lastDigit}$) para o candidato $d$:
   $$P_{\text{Markov}}(d \mid \text{lastDigit}) = \frac{\text{Ocorrências de } (\text{lastDigit} \to d)}{\text{Total de Ocorrências de } \text{lastDigit}}$$
   $$S_M(d) = \text{clamp}\left(0, 100, \text{round}\left(100 \times \left(1 - \frac{P_{\text{Markov}}}{0.30}\right)\right)\right)$$

3. **Score de Trigramas Inversos ($S_T$ — Peso 15%):**
   Calcula a probabilidade de transição considerando o par de dígitos anterior $(\text{prevDigit}, \text{lastDigit}) \to d$ nos últimos 50 ticks:
   $$P_{\text{Tri}}(d \mid \text{prev}, \text{last}) = \frac{\text{Ocorrências de } (\text{prev}, \text{last} \to d)}{\text{Total de Ocorrências de } (\text{prev}, \text{last})}$$
   $$S_T(d) = \text{clamp}\left(0, 100, \text{round}\left(100 \times \left(1 - \frac{P_{\text{Tri}}}{0.40}\right)\right)\right)$$

4. **Score de Resistência à Anomalia ($S_A$ — Peso 15%):**
   Mede o desvio estocástico do candidato $d$ em relação à média esperada ($10\%$) na janela de 25 ticks:
   $$\text{Excess}(d) = \frac{f_{25}(d) - 0.10}{0.10}$$
   $$S_A(d) = \text{clamp}(0, 100, \text{round}(50 - \text{Excess}(d) \times 50))$$

### 6.2 O Score Composto Final e Critérios de Desempate
$$S_C(d) = \text{round}(0.40 S_F(d) + 0.30 S_M(d) + 0.15 S_T(d) + 0.15 S_A(d))$$

**Regra de Seleção do Dígito Vencedor:**
1. Dígito com **maior $S_C(d)$**.
2. Em caso de empate: dígito com **menor contagem bruta nos últimos 50 ticks** (`rawCount50`).
3. Em caso de novo empate: dígito de **menor valor nominal** ($0 < 1 < \dots < 9$).

---

### 6.3 Integração do Dígito Dinâmico com Loss Virtual (`vlOn`)

Quando o Loss Virtual está ativado juntamente com o Radar de Dígitos Dinâmicos:

1. **Cálculo da Perda Virtual Dinâmica por Tick:**
   * A cada tick recebido com dígito $d_t$, a engine calcula qual era o dígito dinâmico recomendado com base no histórico imediatamente anterior:
     $$\text{dynDigit} = \text{computeDynamicDifferDigit}(\text{sym}, \text{digits}_{< t}).\text{digit}$$
   * Uma perda virtual é registrada se e somente se o dígito do tick for igual ao dígito dinâmico:
     $$\text{isLoser} = (d_t == \text{dynDigit})$$
   * O resultado binário ($1$ para perda, $0$ para vitória) é empurrado para o buffer `vlLossHistory[sym]`.

2. **Modo Consecutivo (`vlMode: 'consec'`) — coerência de alvo obrigatória:**
   * O dígito previsto que sofreu a perda é memorizado em `vlLossDigit[sym]`.
   * Se $\text{isLoser} = \text{true}$ e $\text{dynDigit} = \text{vlLossDigit}[\text{sym}] \implies \text{vlCount} = \text{vlCount} + 1$.
   * Se $\text{isLoser} = \text{true}$ e $\text{dynDigit} \ne \text{vlLossDigit}[\text{sym}] \implies \text{vlCount} = 1$ e `vlLossDigit[sym] = dynDigit` (a sequência recomeça, porque perdas consecutivas só se somam contra o **mesmo** dígito de previsão).
   * Se $\text{isLoser} = \text{false} \implies \text{vlCount} = 0$ e `vlLossDigit[sym] = null`.

3. **Modo Acumulado (`vlMode: 'accum'`):**
   * Avalia a janela deslizante de tamanho $\text{windowSize} = \min(\text{ticksSinceReset}[\text{sym}], \text{vlWindow})$.
   * Conta a quantidade de perdas no slice `vlLossHistory[sym].slice(-windowSize)`:
     $$\text{vlCount} = \sum_{x \in \text{slice}} x$$
   * `vlLossDigit[sym]` guarda o dígito previsto da perda virtual mais recente da janela e é limpo quando a janela zera.

4. **Portão de disparo (`vlDynGateOpen`) — as três condições obrigatórias:**
   O gate do Dígito Dinâmico só abre quando **todas** as condições abaixo são verdadeiras, e é reavaliado no instante exato do disparo (não no instante do registro do candidato):
   * $\text{vlCount} \ge \text{vlQty}$ — perdas virtuais suficientes;
   * $\text{ticksSinceReset}[\text{sym}] \ge \text{vlQty}$ — as perdas foram observadas de fato **sob foco**, já que `ticksSinceReset` é zerado em toda troca de foco (`vlResetM`);
   * $\text{vlLossDigit}[\text{sym}] \ne \text{null}$ — existe um dígito perdedor identificado.

5. **Barreira congelada no dígito perdedor (`lockedDigit`):**
   * Ao abrir o gate, `lockDynamicDigit(sym)` grava `config.digit = vlLossDigit[sym]` e congela esse valor em `lockedDigit`.
   * `prepareTrade()` e `getRequiredProposals()` passam a resolver a barreira por `resolveDynamicBarrier()`, que devolve `lockedDigit` enquanto ele existir, em vez de recalcular o radar. Isso é indispensável porque o hook chama `prepareTrade` em `setTimeout(0)` e novos ticks podem chegar antes da compra: sem o congelamento, a ordem real era enviada contra um dígito que nunca sofreu perda virtual.
   * O congelamento é liberado em `settleContract()`, `abortPendingTrade()`, `abortOp()`, `resetStats()`, `startBot()` e na troca entre conta real e Paper Trading.
   * Único bypass legítimo do gate: a **Recuperação Ativa** pós-loss (`postLossOn` com `postLossMode: 'recover'`), que opera com o dígito dinâmico corrente.

6. **Sincronização Contínua e Modo Manual:**
   * `config.digit` é atualizado em tempo real para o dígito dinâmico a cada tick apenas enquanto não houver barreira congelada, para que a UI nunca mostre um alvo diferente do que será comprado.
   * No modo manual, `tryManualFire()` valida o gate e, com Loss Virtual ativo, exige `vlLossDigit` definido — a compra manual usa o dígito perdedor, não o dígito dinâmico recalculado.

---

## 7. Dígito Automático com Loss Virtual no Modo Differ (`differAutoDigit`)

O **Dígito Automático** (`differAutoDigit`) é uma estratégia estocástica voltada para o modo `DIFFER` combinada com o **Loss Virtual** (`vlOn: true`). Em vez de o trader fixar manualmente um dígito, o bot monitora dinamicamente repetições ou picos de frequência que geraram perdas virtuais e adota esse dígito perdedor como o alvo da operação `DIFFER`.

```mermaid
flowchart TD
    Tick["Novo Tick Recebido (dig)"] --> CheckMode{"Modo Differ + differAutoDigit + vlOn?"}
    CheckMode -->|Sim| CheckVLMode{"vlMode"}
    
    CheckVLMode -->|consec| EvalStreak["Avalia Repetição Consecutiva do Dígito dig"]
    EvalStreak --> CheckConsecQty{"Repetições >= vlQty?"}
    CheckConsecQty -->|Sim| TargetConsec["Define targetDigit = dig e Abre vlGate"]
    CheckConsecQty -->|Não| SyncConsec["Sincroniza autoDigitActive = dig e Atualiza vlCount"]
    
    CheckVLMode -->|accum| EvalWindow["Calcula Histograma na Janela vlWindow"]
    EvalWindow --> CheckAccumQty{"maxCount >= vlQty?"}
    CheckAccumQty -->|Sim| TargetAccum["Define targetDigit = maxDigit e Abre vlGate"]
    CheckAccumQty -->|Não| SyncAccum["Sincroniza autoDigitActive = maxDigit e Atualiza vlCount"]
    
    TargetConsec --> CheckExec{"execMode"}
    TargetAccum --> CheckExec
    
    CheckExec -->|auto| FireAuto["Reseta Contadores e Dispara Ordem DIFFER ≠ targetDigit"]
    CheckExec -->|manual| EnableManual["Atualiza config.digit = targetDigit e Libera tryManualFire"]
```

### 7.1 Lógica no Modo Consecutivo (`vlMode: 'consec'`)

* **Gatilho de Entrada:** O robô monitora a repetição consecutiva do mesmo dígito a partir do momento em que o bot foi iniciado ou resetado (`ticksSinceReset`).
* **Exemplo Prático:** Com `vlQty = 3`, se a sequência de ticks for `3, 4, 2, 4, 2, 4, 7, 7, 7`:
  1. No primeiro `7`: `vlCount = 1`, `autoDigitActive = 7`, `config.digit = 7`.
  2. No segundo `7`: `vlCount = 2`, `autoDigitActive = 7`, `config.digit = 7`.
  3. No terceiro `7`: `vlCount = 3`, `autoDigitTarget = 7`, `config.digit = 7` $\implies$ **Disparo de trade `DIFFER ≠ 7`**.
* **Prevenção de Disparos em Cascata (Anti-Cascade Reset):**
  * Imediatamente após a ordem ser disparada, `ticksSinceReset`, `autoDigitTarget` e `vlCount` são zerados.
  * Se o próximo tick for novamente `7` (4º '7' consecutivo), o bot não dispara uma nova ordem, pois exige uma nova sequência completa de `vlQty` repetições a partir do ponto de reset.

### 7.2 Lógica no Modo Acumulado (`vlMode: 'accum'`)

* **Gatilho de Entrada:** Avalia a janela deslizante de tamanho $\text{windowSize} = \min(\text{ticksSinceReset}[\text{sym}], \text{vlWindow})$.
* **Cálculo da Frequência:**
  * Computa a frequência de cada dígito $d \in \{0, \dots, 9\}$ dentro do slice recente de ticks.
  * Determina o dígito com maior frequência ($\text{maxDigit}$ com contagem $\text{maxCount}$).
* **Exemplo Prático:** Com `vlQty = 4` e `vlWindow = 15`:
  * Sequência de ticks: `1, 2, 5, 6, 2, 6, 7, 2, 2` (4 ocorrências do dígito $2$ dentro de 9 ticks sob a janela de 15).
  * No 9º tick, $\text{maxCount} = 4 \ge \text{vlQty} \implies$ `targetDigit = 2`, `config.digit = 2` $\implies$ **Disparo de trade `DIFFER ≠ 2`**.
* **Isolamento de Janela:** A janela avaliada é estritamente limitada por `ticksSinceReset`, prevenindo que dados antigos anteriores ao início da estratégia causem falsos disparos.

### 7.3 Sincronização em Tempo Real (`autoDigitBySym` e `config.digit`)

Durante o processamento de cada tick, mesmo antes de a meta `vlQty` ser atingida:
* A engine atualiza o mapa `autoDigitBySym[sym]` com o dígito perdedor detectado até aquele momento.
* `config.digit` do mercado ativo é atualizado continuamente, permitindo que a interface gráfica exiba o dígito alvo provável em tempo real.

### 7.4 Integração com Contagem sob Foco (`vlFocusOnly`)

Quando `multiOn = true` e `vlFocusOnly = true`:
* **Isolamento de Mercados:** Apenas o mercado em foco acumula repetições e perdas virtuais.
* **Migração de Foco:** Se o robô ou usuário alternar o mercado ativo (ex: de `R_100` para `R_50`), o contador do mercado anterior e do novo mercado são resetados a zero.
* **Maturidade sob Foco:** O disparo do trade só ocorre quando a sequência de repetições do dígito for formada inteiramente sob o campo de foco do mercado ativo.

---

## 8. Comparativo dos Modos de Seleção de Dígito no Differ

| Característica | Manual Fixo | Padrão $A \to B$ (`patTrigger`) | Dígito Automático (`differAutoDigit`) | Radar Dinâmico (`differDynamicDigit`) |
| :--- | :--- | :--- | :--- | :--- |
| **Origem do Dígito** | Escolha do usuário (0–9) | Probabilidade condicional $P(B \mid A)$ | Dígito repetido que causou perdas virtuais | Score Composto multi-estocástico (4 sub-scores) |
| **Exige Loss Virtual?** | Opcional | Opcional | **Obrigatório (`vlOn: true`)** | Opcional (suporte nativo a Consecutivo e Acumulado) |
| **Freq. de Atualização** | Estático até alteração manual | Atualiza quando $A \to B$ é detectado | Atualiza a cada repetição ou tick na janela | Atualiza a cada novo tick recebido |
| **Painel Visual Dedicado** | Seletor de botões 0–9 | Indicador de Força/Lift no IntelPanel | Tag "DÍGITO AUTO ATIVO" no Seletor | `DynamicDigitPanel` com Ranking 0–9 e 4 Pilares |
| **Melhor Cenário** | Mercados simétricos | Mercados com forte correlação sequencial | Mercados com anomalias pontuais de repetição | Mercados voláteis com assimetrias multi-janela |

---

## 9. Modelos Estatísticos Adicionais: Qui-Quadrado ($\chi^2$) e Padrões $A \to B$

### 9.1 Teste de Aderência Qui-Quadrado ($\chi^2$)
Executado nos últimos 50 ticks (mínimo de 30 ticks) para validar se a distribuição dos 10 dígitos diverge significativamente da distribuição uniforme teórica ($E = \frac{N}{10}$):
$$\chi^2 = \sum_{d=0}^{9} \frac{(O_d - E)^2}{E}$$
* $\chi^2 \ge 21.7 \implies \text{Nível Alto}$ ($p < 0.01$ — Anomalia extrema de distribuição).
* $\chi^2 \ge 16.9 \implies \text{Nível Médio}$ ($p < 0.05$ — Assimetria estatística moderada).
* $\chi^2 < 16.9 \implies \text{Nível Normal}$ (Distribuição uniforme saudável).

### 9.2 Validação Rigorosa de Padrões $A \to B$
A detecção do par $A \to B$ utiliza 4 filtros probabilísticos simultâneos para evitar falsos positivos:
1. **Probabilidade Condicional:** $P(B \mid A) \ge \frac{\text{patMinForce}}{100}$ (Padrão: $30\%$).
2. **Intervalo de Confiança Wilson Lower Bound:**
   $$LB = \frac{p + \frac{z^2}{2n} - z \sqrt{\frac{p(1-p) + z^2/(4n)}{n}}}{1 + \frac{z^2}{n}} \quad (\text{com } z = 1.96)$$
   Exige $LB \ge \max(0.15, \text{minForce} \times 0.7)$.
3. **Lift Estatístico:** $\text{Lift} = \frac{P(B \mid A)}{P(B)} \ge 1.15$ (Obriga correlação real superior à probabilidade marginal).
4. **Estabilidade Temporal:** Exige persistência do padrão por pelo menos 2 ticks consecutivos (`stable >= 2`).

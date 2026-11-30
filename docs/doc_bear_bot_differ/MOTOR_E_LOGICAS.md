# Bear Bot Differ — Motor 2.0 e as 17 lógicas (`BearDifferEngine.ts`)

Seção 4 do [README](README.md): as 17 lógicas de análise, a pontuação composta (`scoreAll`), os modos de resolução de lógica, a fonte do sinal, o alvo recomendado e o manual, e os três caminhos de entrada.

---

## 4. O Motor 2.0 e as 17 Lógicas de Análise (`BearDifferEngine.ts`)

O coração operacional do módulo é a classe [`BearDifferEngine`](../../src/app/services/BearDifferEngine.ts).

### 4.1. Arquitetura das 17 Lógicas
O sistema subdivide sua inteligência analítica em 3 categorias:

#### A. 10 Lógicas Base:
1. **L1 — Frequência Mínima (Fmin):** Seleciona o dígito menos sorteado na janela analisada.
2. **L2 — Inércia de Markov (M-Inertia):** Avalia a menor probabilidade de transição a partir do último dígito observado na matriz de Markov $10 \times 10$.
3. **L3 — Transição Anti-Persistente (Anti-Persist):** Penaliza sequências que tentam continuar tendências lineares consecutivas.
4. **L4 — Divergência de Paridade (Even-Odd Bias):** Explora desequilíbrios estatísticos significativos entre números pares e ímpares.
5. **L5 — Assimetria High/Low (High-Low Asymmetry):** Explora anomalias entre a metade inferior ($0..4$) e superior ($5..9$).
6. **L6 — Gap de Reversão (Max-Gap):** Identifica o dígito com maior intervalo de ausência (maior número de ticks sem sair).
7. **L7 — Cluster de Repetição (Cluster-Rejection):** Rejeita dígitos que entraram em agrupamentos anômalos recentes.
8. **L8 — Anti-Momentum de Velocidade (Anti-Momentum):** Calcula a aceleração de frequência recente em janela curta vs. longa.
9. **L9 — Saturação de Entropia (Entropy-Sat):** Mede a entropia de Shannon da distribuição local de dígitos.
10. **L10 — Pivô Residual (Residual-Pivot):** Analisa a dispersão dos resíduos modulares dos últimos 3 ticks.

#### B. 6 Variantes de Janela:
- **L11 — Bloco Par:** Agrupa dígitos pares $\{0, 2, 4, 6, 8\}$.
- **L12 — Bloco Ímpar:** Agrupa dígitos ímpares $\{1, 3, 5, 7, 9\}$.
- **L13 — Bloco Inferior:** Agrupa $\{0, 1, 2, 3, 4\}$.
- **L14 — Bloco Superior:** Agrupa $\{5, 6, 7, 8, 9\}$.
- **L15 — Resíduos Módulo 3:** Agrupa dígitos congruentes módulo 3.
- **L16 — Números Primos:** Agrupa o conjunto de dígitos primos $\{2, 3, 5, 7\}$.

#### C. 1 Lógica de Exaustão:
- **L17 — Exaustão Extrema:** Monitora o esgotamento probabilístico de cadeias repetitivas após picos de desvio padrão.

**Todas as 17 competem sempre.** As seis variantes de janela já foram condicionadas a um seletor de "varredura ampla" que as excluía da medição, do ranking e da vigilância. Isso produzia três defeitos: escolher uma variante no seletor não gerava palpite algum, a líder do ranking nunca podia ser uma variante, e — o mais grave — o Benjamini-Hochberg passava a controlar falsa descoberta sobre um subconjunto escolhido na tela, que é precisamente o viés de seleção que ele deveria eliminar. O custo medido de avaliar as 17 a cada tick é de 0,19 ms, idêntico ao de avaliar 11, de modo que o filtro não economizava nada.

Como consequência correta, a família do FDR passou de 11 para 17 lógicas, e a da vigilância para mercados × 17: o corte de significância ficou mais duro, que é o preço devido por testar mais hipóteses.

### 4.2. Pontuação Composta do Motor 2.0 (`scoreAll`)
A cada novo tick, o motor calcula um score para cada dígito $d \in \{0..9\}$ baseado em 4 fatores ponderados pelo genoma da estratégia:
$$S(d) = w_{\text{gap}} \cdot \text{NormGap}(d) + w_{\text{freq}} \cdot \text{NormFreq}(d) + w_{\text{markov}} \cdot \text{NormMarkov}(d) + w_{\text{parity}} \cdot \text{NormParity}(d)$$
O dígito que obtiver o maior score global composto torna-se o **Dígito Alvo da Barreira Diferente** (ou seja, o dígito que o robô aposta que NÃO vai sair).

### 4.3. Modos de Resolução de Lógicas (`resolveLogic`)
- `'manual'`: Segue estritamente a lógica fixada pelo usuário.
- `'auto'`: Escolhe dinamicamente a lógica aprovada no FDR com maior score ponderado no instante do tick.
- `'rotate'`: Alterna ciclicamente entre as lógicas que mantêm assertividade acima do limiar estatístico.
- `'recent'`: Seleciona a lógica com melhor taxa de acerto na janela recente deslizante ($50$ ticks).

### 4.4. Fonte do Sinal (`autoSource`)

A fonte do sinal rege **tanto o modo automático quanto as entradas manuais**: os dois caminhos leem o mesmo alvo, para que a recomendação na tela nunca divirja da que seria operada. Selecionável na aba **Operação** e persistida em `DifferConfig.autoSource`:

| Valor | Comportamento |
| :--- | :--- |
| `'motor2'` | Alvo pelo score composto do Motor 2.0, exigindo `score ≥ minScore`. As 17 lógicas seguem apenas medindo sinais virtuais, e o seletor de lógica fica desabilitado na tela. |
| `'logic'` | Alvo pelo palpite da lógica resolvida a partir de `onceLogic`, exigindo `conf ≥ onceMinConf`. O `minScore` do motor deixa de valer. |
| `'both'` (padrão) | Confirmação dupla: exige `score ≥ minScore`, `conf ≥ onceMinConf` **e** que as duas fontes apontem o mesmo dígito. |

### 4.4.1. Modos de escolha da lógica

Quando a fonte envolve lógica, `onceLogic` decide qual:

| Modo | Critério | Garantia |
| :--- | :--- | :--- |
| `'auto'` | A líder **aprovada** no Benjamini-Hochberg | Evidência estatística de vantagem |
| `'top'` | A líder por **acerto medido** (rótulo: "maior acerto da tabela"), exigindo amostra mínima e acerto acima do empate técnico (`1/payout`) | Nenhuma — é a medição bruta, avisada em nota na tela |
| `'rotate'` | Rodízio entre lógicas com amostra mínima, avançando a cada entrada | Nenhuma |
| `'recent'` | Melhor acerto nos últimos 60 sinais | Nenhuma |
| id fixo | A lógica escolhida à mão | Nenhuma |

O modo `'auto'` costuma não devolver nada em índices sintéticos, e isso é o funcionamento correto: com gerador honesto nenhuma lógica bate o empate técnico com significância. Um ranking real observado em produção ilustra a diferença — a líder tinha 92,52% de acerto em 254 sinais, acima do empate técnico de 90,91%, mas com p = 0,2166: uma chance em cinco de o resultado vir do acaso. O `'auto'` recusa; o `'top'` opera, e o operador sabe que está agindo sobre medição sem prova.

**Atenção ao rótulo do p-valor:** a aba Lógicas mostra o p **bruto** do teste binomial. O Benjamini-Hochberg produz uma decisão de aprovação, não um p ajustado.

### 4.5. `resolveTarget` — o alvo recomendado

`resolveTarget(sym?)` é a única definição de alvo do módulo. Sem símbolo, varre os mercados ligados e devolve o melhor; com símbolo, avalia só aquele mercado — que é como o `processTick` a usa. O retorno é sempre um `ResolvedTarget`:

```typescript
interface ResolvedTarget {
  reason: string | null;   // null quando há alvo
  key: string;             // causa sem números voláteis, para deduplicar log
  sym: string | null;
  digit: number | null;
  logicId: string;         // 'motor2' ou o id da lógica
  conf: number | null;
  score: number | null;
  stage: number;           // quão longe no funil este mercado chegou
}
```

O funil por mercado, na ordem: amostra mínima (`minTicks`) → fonte do sinal → trava de viés (`gateBias`) → filtro de exaustão (`exFilter`), que julga o dígito que será efetivamente operado. Quando nenhum mercado libera, a explicação devolvida é a do mercado com maior `stage` — "falta amostra" em seis mercados esconderia o sétimo que só esbarrou na exaustão.

**Desempate entre mercados liberados:** maior `score`, com `conf` decidindo apenas o empate. Somar as duas métricas inventaria uma escala não validada.

A lógica resolvida é memorizada por até 5 segundos, para não refazer o ranking FDR a cada tick de cada mercado. O modo `'rotate'` é exceção: a escolha vale até sair uma entrada, de modo que o rodízio ocorra entre operações e não entre ticks.

### 4.6. `manualTarget` — o alvo do clique do operador

`manualTarget()` é `resolveTarget()` mais as travas do robô inteiro que valem para um clique: operação em aberto (`tradeLock`), travas de segurança (`checkGuards`) e a trava de testes da lógica do alvo (`gateBlockReason`, chave `'gate'`). Duas diferenças propositais em relação ao caminho automático:

- **O intervalo mínimo (`cooldown`) não barra o clique** — existe para frear o robô, não o operador. Mas toda ordem enviada, manual ou automática, chama `noteEntryFired(logicId)`, então a entrada manual conta para o intervalo do automático: as duas vão para a mesma conta.
- **Uma trava de segurança apenas recusa a entrada**, sem desligar o automático. No caminho automático, a mesma trava faz `autoOn = false`.

`noteEntryFired` também avança o rodízio de lógicas, mas só quando a entrada saiu por uma lógica (`logicId !== 'motor2'`).

As entradas reais **não** alimentam `lStats`: a medição das lógicas segue puramente virtual. Misturar nela ordens disparadas nos momentos em que o operador achou que ia dar certo contaminaria o ranking com viés de seleção.

Toda entrada carrega o identificador da fonte (`'motor2'` ou o id da lógica) até a liquidação, aparecendo com atribuição correta na tabela de resultados.

### 4.7. Os três caminhos de entrada

| Caminho | Alvo | Proposta pré-cotada |
| :--- | :--- | :--- |
| "Analisar mercados" → "Confirmar entrada" | Congelado na tela até a confirmação | Sim (`setWarmTarget`) |
| Botão no card do alvo ao vivo | Recalculado no clique | Não |
| Automático | Avaliado a cada tick | Sim, quando `fastExec` |

O botão direto não usa proposta pré-cotada porque o alvo ao vivo muda a cada tick: mantê-lo cotado trocaria latência por um fluxo constante de mensagens e propostas que vencem sem uso. A trava de ticks vencidos (`maxStale`) protege os dois caminhos manuais.

Com `vlossOn` ligado, os dois botões manuais armam o Loss Virtual em vez de comprar, e o repick no disparo segue a fonte do sinal configurada.

### 4.8. Trava de testes antes de operar (`gateEnabled`)

Com `gateEnabled` ligado, cada lógica precisa fechar uma janela de operações simuladas antes de poder mandar ordem real. A trava **não bloqueia o robô**: ela decide, operação a operação, se a ordem sai em papel ou na conta real. Bloquear em `checkGuards` impediria as próprias entradas simuladas que fecham a janela.

**Estrutura.** `gateWindows: Map<logicId, { ops, wins }>` guarda o progresso e `gateReleased: Set<logicId>` guarda as aprovações. A chave é o `logicId` do alvo — `'motor2'` na fonte homônima, o id da lógica resolvida nas demais. Em `both` o alvo só nasce com motor e lógica concordando no mesmo dígito, e o `logicId` gravado é o da lógica: a janela já mede o par, sem precisar de uma segunda janela para o motor.

**Ciclo de uma janela** (`noteGateResult`). Lote fixo: a janela acumula até `gateOps` e só então é julgada. Acerto ≥ `gateAcc` aprova a lógica; abaixo disso a janela volta a `{ ops: 0, wins: 0 }`. Avaliar a cada operação deixaria uma sequência de sorte liberar o real antes da amostra combinada estar completa. `gateOps <= 0` libera de imediato — é o jeito legítimo de dizer "sem teste".

**Papel ou real** (`prepareTrade`). Com a trava ligada, `isPaper = !isLogicReleased(logicId)`. Uma lógica aprovada não arrasta as outras: com A liberada e B medindo, o alvo de B sai em papel. O hook passa o `logicId` do alvo, não o da lógica que estiver liderando no instante da compra.

**A aprovação prende a escolha de lógica** (`pendingReleasedLogic`). Enquanto existe liberação não consumida, `autoLogicId()` devolve a lógica aprovada e curto-circuita o ranking, o rodízio e o cache de liderança. Sem esse travamento, o `AUTO_LOGIC_TTL` de 5s ou o próximo giro do rodízio trocavam a lógica ativa logo depois da aprovação, `gateTesting` voltava a valer e `syncGateMode` devolvia `opMode` para `'sim'` — a janela era medida e descartada sem nenhuma ordem real.

**Uma ordem por aprovação** (`consumeGateRelease`). A liquidação de uma operação real apaga a lógica de `gateReleased` e zera a janela dela. O consumo acontece na liquidação, não no envio: gastar a aprovação ao mandar a ordem queimaria a janela quando a compra falhasse na corretora, sem nenhuma ordem ter saído.

**Espelho no seletor** (`syncGateMode`). `config.opMode` reflete a lógica ativa: vira `'real'` quando ela está aprovada e volta a `'sim'` quando a aprovação é consumida ou quando a liderança passa para uma lógica ainda não medida. A aprovação de cada lógica sobrevive à troca de liderança, então o progresso congela e é retomado.

**Liquidação** (`settleContract`). O que decide o livro é `pendingPaper`, gravado no preparo, não o `opMode` do momento: entre o envio e a liquidação o modo pode ter virado real. Em operação simulada o martingale é zerado e a stake volta à base, e os stops não são conferidos — ver 4.9.

**O que zera** (`resetGate`): `resetSession()`, troca de `autoSource` ou `onceLogic`, e desmarcar `gateEnabled`. Desligar a trava não mexe no `opMode`: o seletor continua sendo do operador.

**Entradas automáticas no modo manual.** `processTick` dispara o `onAutoTrade` quando `autoOn || gateTesting`, com `gateTesting = gateEnabled && !isLogicReleased(activeLogicId())`. A janela é do robô, não do operador: exigir dezenas de cliques em papel para destravar o botão inverteria o propósito da trava.

### 4.9. Martingale e travas de risco sob a trava de testes

O martingale (normal e parcelado) e os limites `stopLoss`/`stopWin` só correm quando a operação liquidada foi real. Uma liquidação de papel **não toca** o estado do martingale: não avança e não zera. Zerar apagaria a dívida de uma perda real anterior — a lógica volta a medir logo depois da ordem real, e a primeira liquidação de papel devolvia `curStake` à base, deixando toda perda real irrecuperável enquanto a trava estivesse ligada. Avançar inflaria a stake da próxima ordem real por prejuízo que nunca existiu. `prepareTrade` devolve `config.stake` em papel e `curStake` no real, então o nível pendente atravessa o intervalo de teste sem afetar a medição.

`checkGuards` também muda de livro com a trava ligada: `maxLoss` e `minAcc` passam a olhar apenas `realStats`. Sobre o livro de papel elas viravam armadilha — `guard` é parada dura (`autoOn = false`), então quatro perdas simuladas seguidas desligavam o automático e com ele as próprias entradas de papel que limpariam a sequência, congelando a janela até `resetSession()`.

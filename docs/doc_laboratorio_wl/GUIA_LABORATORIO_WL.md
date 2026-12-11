# Guia do Laboratório W/L (Bear Bot Ultra 2): como funciona e como usar

Guia de uso para quem opera. A spec do cliente está em [LABORATORIO_PADROES.md](LABORATORIO_PADROES.md); o histórico de entregas por fase, no [README do Ultra 2](README.md); loss virtual e modo por dígitos em detalhe, em [LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md](LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md).

## 1. O que é, em uma frase

O laboratório transforma cada dígito de cada volatilidade em **W** (o contrato ganharia) ou **L** (perderia), procura sequências de W/L ("padrões") que antecedem mais vitórias do que o normal e **só confia num padrão depois que ele prova resultado em ticks que nunca viu**. Ele tem dois modos de análise:

| Modo | O que analisa | Opera? |
|------|---------------|--------|
| **W/L** | Padrões de 4 a 8 resultados W/L por volatilidade × contrato | Sim: papel (simulado) ou REAL |
| **Dígitos** | Sequências de 3 dígitos crus (ex.: `5 2 2`) seguidas de entrada num contrato | Não: só análise |

As volatilidades são analisadas **separadas**: R_100, R_75, R_50, R_25, R_10, RDBEAR e RDBULL têm, cada uma, seus padrões e seu ranking, também separados por contrato.

## 2. Ligar e desligar

1. Abra o laboratório pelo menu **Laboratório W/L** (página própria): papel e REAL, sem o bot clássico; no REAL valem o stake, o gale e os stops do próprio laboratório. A antiga aba **Laboratório W/L** dentro do Bear Bot Ultra 2 saiu; lá fica só um link para a página.

   Histórico, padrões, saldo e log de papel ficam no navegador. Use uma aba do navegador por vez: duas abas com o laboratório ligado gravam no mesmo histórico.
2. Clique em **Ativar laboratório**.
   - O laboratório baixa o histórico das volatilidades (5.000 ticks por padrão, até 20.000) e guarda no navegador (IndexedDB). Se o IndexedDB não estiver disponível, aparece um aviso amarelo e o histórico fica só na memória da sessão.
   - Enquanto o histórico não chega, cada card mostra `Coletando X/Y`.
3. **Conecte a conta Deriv.** Sem conta não há payout. Sem payout não existe ponto de empate, margem, custo nem lucro simulado, e o papel ignora as entradas (contadas em "entradas ignoradas por falta de payout").
4. Para desligar: **Desativar laboratório**. Desligado, o laboratório não abre IndexedDB, não pede histórico, não escuta ticks e não toca no bot clássico.

## 3. Conceitos que aparecem na tela

Cada `?` da tela explica o campo ao lado. O essencial:

- **Contrato → W/L.** Over 1 ganha com dígito 2–9; Under 7 com 0–6; Differ 5 com qualquer dígito menos 5. Cada contrato ativo gera a sua própria fita W/L a partir do mesmo dígito.
- **Taxa natural.** Quanto o contrato ganha sozinho, sem padrão (Over 1 ≈ 80%, Under 7 ≈ 70%, Differ ≈ 90%). Um padrão só interessa se superar essa taxa **e** o ponto de empate.
- **Payout e ponto de empate.** Payout = lucro por $1, lido da proposta da Deriv. Empate = 1 ÷ (1 + payout): abaixo dessa assertividade o contrato perde dinheiro a longo prazo.
- **Assertividade bruta × segura.** Bruta = acertos ÷ ocorrências. Segura = limite inferior de Wilson (95%), que desconta a incerteza de amostra pequena. A **margem** é segura − empate.
- **Dentro × fora da amostra.** "Dentro" = o padrão foi achado olhando o passado: pode ser sorte. "Fora" = o padrão foi testado só nos ticks que chegaram **depois** de ser descoberto. Só o "fora" prova vantagem. Por isso o card diz `margem estimada (não validada)` para os números da janela.
- **Estouro.** A sequência de losses passou do ciclo de gale (entrada + gales configurados).
- **Gerador justo.** Os ticks da Deriv vêm de um gerador de números aleatórios. Se ele for justo, **quase nenhum padrão chega a APROVADO**. Isso é o resultado esperado, não um defeito do laboratório.

## 4. Modo W/L

### 4.1 Tela

- **Cabeçalho:** selo `MODO PAPEL` / `MODO REAL`, campo **Janela** (120–500 dígitos usados no ranking da janela; confirme com Enter ou saindo do campo) e **Desativar laboratório**.
- **Faixa de melhores:** o TOP 1 validado de cada volatilidade e o contrato de **menor custo agora**.
- **Coluna lateral:**
  - **Contratos analisados:** até 6 ativos, tipo (Over/Under/Differ) e dígito. Over 9 e Under 0 não existem na Deriv. A chave "Differ: testar todos os dígitos" adiciona Differ 0–9 sem contar no limite.
  - **Padrões manuais:** digite uma sequência de W e L (ex.: `WWWL`) e escolha o contrato. O padrão entra no ranking com a etiqueta `manual`. Marcando **validar**, ele passa pela prova fora da amostra (SPRT) em cada volatilidade.
  - **Execução:** papel × real, manual × automático, filtros do automático, loss virtual e pausa (seção 4.4).
  - **Papel operacional:** stake, gales, multiplicador do gale, stop win/loss e saldo inicial do papel (US$ 100 por padrão). Valem **só para o papel**.
  - **Configurações avançadas:** tamanho mínimo/máximo do padrão, ocorrências mínimas, z, parâmetros do SPRT (δ, α, β, entradas mínimas/máximas), reavaliação e suspensão, tamanho do histórico. Os valores padrão servem para a maioria dos casos.
- **Seletor W/L | Dígitos** no topo da área principal (seção 5). Trocar o modo muda só a tela: a coleta, a validação e o operador W/L continuam rodando.
- **Abas do modo W/L:**

| Aba | Para que serve |
|-----|----------------|
| **Ranking** | Um card por volatilidade: fita dos últimos 60 resultados por contrato, taxa natural, empate, aviso `⚡ PADRÃO FORMANDO`, ranking exploratório da janela (TOP 5/10, filtro por contrato) e lista dos padrões validados. Cada linha tem o botão **Operar em papel** / **Operar em real**. |
| **Gerados** | Padrões criados pela descoberta automática: status, p-valor, barra do SPRT, acerto validado, margem validada, estouros. Ações: fixar, remover, reativar, exportar/importar JSON, **GERAR AGORA** e **LIMPAR HISTÓRICO** (por volatilidade, contrato ou tudo; os fixados ficam). |
| **Menor custo** | Quanto a casa cobra por $1 em cada volatilidade × contrato, com a taxa teórica e a medida. Não depende de padrão. |
| **Controle** | Entradas aleatórias com a mesma frequência dos padrões operados (nunca enviam ordem). Se os padrões não batem o controle, a "vantagem" é sorte. |
| **Log** | Todas as entradas (papel, real e controle), resumo por padrão e real por contrato (hoje e total). **Baixar CSV** e **CSV para Excel (pt-BR)**. |
| **Saúde do RNG** | Frequência de cada dígito (esperado ≈ 10%), qui-quadrado e autocorrelação. O selo "desvio detectado" indica p < 0,01; com 7 volatilidades, ~1 falso alarme a cada 100 cards é esperado. |

### 4.2 De onde vêm os padrões

1. **Janela (exploratório).** A cada tick o laboratório mede todos os padrões de `Tamanho mínimo` a `Tamanho máximo` nos últimos `Janela` dígitos. Isso alimenta o ranking do card, sempre como "margem estimada".
2. **Descoberta automática (aba Gerados).** Liga em **Descoberta** ou roda no **GERAR AGORA**. Testa todos os padrões de 4 a 8 resultados no histórico longo contra a taxa teórica e filtra com **Benjamini-Hochberg** (FDR 5%), que controla quantos falsos positivos passam quando se testam milhares de padrões de uma vez. Quem passa vira **CANDIDATO** e grava o **ponto de corte** (último tick que a descoberta viu).
3. **Manuais com "validar".** Entram como candidatos em cada volatilidade × contrato.

### 4.3 Ciclo de vida de um padrão gerado

```
CANDIDATO ──(primeira entrada depois do corte)──► EM PROVA ──(SPRT aprova)──► APROVADO
                                                     │                          │
                                         (SPRT reprova ou teto)        (janela móvel cai)
                                                     ▼                          ▼
                                                 REPROVADO                  EM QUEDA ──(3 quedas seguidas
                                              (quarentena)                               ou −15 pts)──► SUSPENSO
                                                                                                         │
                                                                                          Reativar ──► EM PROVA
```

- A **validação sombra** só usa ticks depois do corte. Cada disparo vira uma entrada virtual de $1 (com o gale configurado) e alimenta o **SPRT**, um teste sequencial que decide assim que a evidência basta.
- **APROVADO** exige LLR ≥ +2,77, pelo menos 100 entradas de validação e estouros dentro do limite. **REPROVADO**: LLR ≤ −1,56 ou 1.000 entradas sem decidir; fica em quarentena.
- Depois de aprovado, o padrão continua sendo reavaliado numa janela móvel. Se a assertividade segura cai abaixo do empate em 3 reavaliações seguidas, ou cai 15 pontos desde a aprovação, ele é **SUSPENSO**. **Reativar** devolve para EM PROVA com o placar zerado.
- **Fixar** impede que o padrão seja removido pela limpeza ou pelo limite de padrões ativos.

### 4.4 Operar

#### Como uma entrada W/L acontece

Cada contrato tem a sua fita: cada tick vira W (o contrato ganharia) ou L (perderia). Um padrão como `WWL` é uma sequência dessa fita, do resultado mais antigo para o mais recente.

1. **Formação (tick t).** Os últimos L resultados da fita batem com o padrão. Nesse mesmo tick o laboratório abre a entrada, com o stake do nível atual do gale.
2. **Resultado (tick t+1).** O contrato de 1 tick é decidido pelo dígito do tick seguinte: W dá lucro = stake × payout; L dá prejuízo = stake.
3. **Gale.** Com L, o próximo nível é stake × multiplicador (ex.: 1 → 2,1 → 4,41). A próxima entrada só sai quando o padrão se forma de novo (não é automática no tick seguinte). W zera o gale. Com L depois do último gale permitido, é estouro: o ciclo recomeça no nível 0.
4. **Intervalo.** Depois de cada resultado, o padrão precisa de L ticks novos antes de poder formar de novo. Assim a mesma ocorrência não abre duas entradas.
5. **Sem payout, sem entrada.** Sem payout do contrato a entrada é ignorada (contada em "entradas ignoradas por falta de payout"). Stop win/loss bloqueia novas entradas.

Quando a loss virtual está ligada, a formação com a porta fechada não gera entrada: vira uma formação virtual, decidida pelo tick seguinte e contada no contador (seção 4.4, "Loss virtual").

#### Papel manual (comece por aqui)

1. Deixe **Execução = Manual** e o selo em `MODO PAPEL`.
2. No card da volatilidade, clique em **Operar em papel** na linha do padrão. Isso trava volatilidade × contrato × padrão.
3. Quando o padrão se forma (tick t), a entrada sai com o stake do papel nesse tick e o resultado vem do tick seguinte (t+1), com o payout real.
4. Loss abre gale (stake × multiplicador). O gale **espera o padrão se formar de novo**. Passar do número de gales = estouro, e o ciclo recomeça na entrada inicial.
5. Stop win / stop loss valem sobre o saldo de papel. **Zerar papel** limpa saldo e log de papel.

#### Automático

Escolha **Execução = Automático**. A cada tick o laboratório escolhe entre os padrões que dispararam:
- no **papel**, aceita APROVADO e EM PROVA;
- no **REAL**, só APROVADO com margem validada positiva (regra fixa, sem exceção).

Filtros: Top 1 ou Top 3 por volatilidade, vantagem mínima (pts), máximo de estouros, máximo de loss seguido, só um contrato, priorizar menor custo, só os N contratos de menor custo. Sem padrão aprovado o status fica `Aguardando padrão validado`, o que é o normal com gerador justo.

#### REAL

1. Requisitos:
   - conta conectada e nenhum outro módulo operando REAL. Se o bot clássico estiver operando real em outra aba, o REAL do laboratório não liga e mostra o motivo; com o laboratório em REAL, o clássico não liga o robô, não dispara manual nem troca de conta.
2. Clique em **Operar no real** e confirme `Você vai operar com dinheiro real. Confirmar?`.
3. No manual, travar um padrão que não é APROVADO com margem > 0 pede uma segunda confirmação com a expectativa estimada por $1.
4. Quem envia a ordem: o próprio laboratório, com o stake, o gale e os stops do painel **Operação (papel e REAL)**. Os stops olham o resultado REAL do dia. A operação é gravada no histórico (`/operations`) com a conta em que foi comprada.
5. O modo REAL **não é gravado**: toda carga da página volta para PAPEL. Trocar de modo no meio de um ciclo de gale só vale quando o ciclo terminar (ou use **Encerrar ciclo**).
6. Se o contrato passar do timeout de 30 s, o laboratório espera o resultado por até 10 min e não manda outra ordem real enquanto isso.

#### Loss virtual (opcional)

Na seção **Loss virtual** do painel Execução. Antes de abrir um ciclo, o padrão precisa "perder sem entrar" N vezes: cada vez que ele se forma com a porta fechada e o tick seguinte dá loss.
- **Consecutivo:** um win zera o contador. **Acumulado:** conta os losses nas últimas `Janela (formações)`.
- **Depois de entrar:** **Voltar a analisar** zera o contador quando o ciclo abre; **Continuar operando** mantém a porta aberta até um estouro.
- O contador é por volatilidade × contrato × padrão. O gale nunca é bloqueado. O card mostra `Loss virtual X/N`. Os contadores não sobrevivem a recarregar a página.

#### Pausa por volatilidade (opcional)

Na seção **Pausar volatilidade depois de**. Gatilho: estouro do gale ou N losses seguidos. A volatilidade sai do automático por 1–60 min, em todos os contratos, com contagem regressiva e botão **Liberar**. No manual a pausa só avisa.

## 5. Modo Dígitos

### 5.1 O que mede

Em vez de W/L, o modo testa as **1.000 sequências de 3 dígitos crus** (`000` a `999`) × cada contrato ativo, no histórico do laboratório. Para cada par sequência → contrato simula um **ciclo**:

1. A sequência fecha no tick `t`.
2. **Entrada** de US$ 1 no tick `t+1`. Ganhou: **win direto**.
3. Perdeu: **recuperação** no tick `t+2` com stake US$ 1 × multiplicador (2,1 por padrão). Ganhou: **recuperado**. Perdeu: **loss duplo**.

Ciclos da mesma sequência × contrato não se sobrepõem, e um ciclo que ficaria sem os ticks de que precisa (fim do trecho) não conta.

Lucro do ciclo: win direto = +payout; recuperado = multiplicador × payout − 1; loss duplo = −(1 + multiplicador).

**Exemplo** (Over 1, payout 0,80 por $1, multiplicador 2,1). A sequência `5 2 2` fecha no tick `t`:

| Tick t+1 | Tick t+2 | Resultado | Lucro |
|----------|----------|-----------|-------|
| dígito 2–9 (Over 1 ganha) | — | win direto | +0,80 |
| dígito 0–1 | dígito 2–9 | recuperado | 2,1 × 0,80 − 1 = +0,68 |
| dígito 0–1 | dígito 0–1 | loss duplo | −(1 + 2,1) = −3,10 |

Regra de sobreposição: enquanto um ciclo da sequência × contrato está aberto (entrada ou recuperação ainda não resolvidas), a mesma sequência não abre outro ciclo naquele contrato. Outras sequências não são afetadas. Um ciclo cujo tick de recuperação cairia depois do fim do trecho não conta.

### 5.2 Três períodos

O histórico é cortado em **três partes cronológicas iguais**: **Descoberta**, **Seleção** e **Validação** (a sobra vai para a última). Cada parte é simulada em separado.

- Entra no ranking quem tem pelo menos `Ciclos mínimos` ciclos no histórico inteiro **e** lucro > 0 na Descoberta.
- A **ordem** é o lucro na Seleção.
- A **Validação** é o resultado decisivo: é o único trecho que a escolha não viu.
- Etiquetas: **consistente** (lucro nos três) e **caiu na validação** (lucro na Seleção, prejuízo na Validação).

### 5.3 Tela

1. Clique em **Dígitos** no seletor do topo.
2. Escolha a **Volatilidade**.
3. Ajuste, se quiser: **Ciclos mínimos** (10), **Recalcular a cada (ticks)** (200), **Multiplicador da recuperação** (2,1), **Payout fixo %** (0 = usa o payout real de cada contrato).
4. Leia:
   - **cards de destaque:** até 4 sequências do ranking com Validação positiva. Mostram assertividade por ciclo, número de ciclos, limite de Wilson, lucro do histórico inteiro e o lucro da Validação;
   - **tabela "Outros padrões lucrativos na amostra":** até 10 outras com Seleção positiva. Assertividade e lucro mostrados são do histórico inteiro;
   - **consistência financeira:** barras de lucro nos três períodos para os 5 primeiros do ranking;
   - **rodapé:** a base da simulação (US$ 1, multiplicador e payout usado).
5. **Analisar agora** força o recálculo. Ele também acontece sozinho a cada `Recalcular a cada` ticks, na carga do histórico, no LIMPAR e quando o payout aparece ou some.

### 5.4 Cuidado com a amostra

Cada sequência de 3 dígitos aparece cerca de uma vez a cada 1.000 ticks. Com 20.000 ticks de histórico são **uns 20 ciclos por sequência no total**, e uns 7 por período. Com 1.000 sequências × vários contratos testados, dezenas vão parecer lucrativas **por sorte**. O que vale é a coluna da Validação e a etiqueta **consistente**. Mesmo assim, este modo é um filtro de ideias, não uma prova. Para provar, cadastre a ideia equivalente como padrão manual com "validar" no modo W/L, quando fizer sentido.

## 6. Receitas rápidas

**"Quero só olhar, sem risco."** Ative o laboratório, conecte a conta, deixe a descoberta ligada e acompanhe as abas Ranking, Gerados e Saúde do RNG. Nada é operado até você clicar em Operar.

**"Quero testar um padrão meu."** Padrões manuais → digite `WWL`, escolha o contrato, marque **validar**. Acompanhe a barra do SPRT na aba Gerados. Enquanto isso, opere em papel no card.

**"Quero o automático no papel."** Execução = Automático, Top 1, máximo de estouros 0. Compare o resultado com a aba **Controle** depois de algumas centenas de entradas.

**"Quero ir para o real."** Só com padrão **APROVADO** e margem validada positiva. Revise o stake, o gale e os stops do painel **Operação (papel e REAL)**, confira que o bot clássico não está operando real em outra aba (a trava de REAL recusa e mostra o motivo) e então clique em **Operar no real**.

## 7. Perguntas frequentes

**Nenhum padrão aprova. Está quebrado?** Provavelmente não. Com gerador justo, isso é o esperado. A aba Saúde do RNG mostra se há algum desvio mensurável.

**O ranking da janela mostra margem positiva. Posso confiar?** Não. É "dentro da amostra". Só a margem **validada** (aba Gerados, coluna Margem) conta.

**Por que o REAL voltou para PAPEL?** O modo REAL nunca é gravado: recarregar a página volta para PAPEL, de propósito.

**O stake do real é o do painel do laboratório?** Sim (painel Operação). O bot clássico não entra mais no REAL do laboratório.

**Recarreguei a página. O que se perde?** Saldo e log de papel, histórico de ticks e padrões gerados ficam no navegador. Modo REAL e contadores de loss virtual são zerados.

## 8. Onde está no código

| Parte | Arquivo |
|-------|---------|
| Motor do laboratório (puro) | `src/app/services/patternLab/PatternLabEngine.ts` |
| Estatística (Wilson, BH, SPRT, qui-quadrado) | `src/app/services/patternLab/stats.ts` |
| Descoberta e ciclo de vida | `patternLab/discovery.ts`, `validation.ts`, `lifecycle.ts` |
| Operador (papel, gale, decisão) | `patternLab/decision.ts`, `ledger.ts` |
| Automático, pausa, loss virtual | `patternLab/autoSelect.ts`, `pause.ts`, `virtualLoss.ts` |
| Modo Dígitos | `src/app/services/digitLab/` |
| Ponte com React / Deriv | `src/app/hooks/useBearPatternLab.ts`, `useLabMarketFeed.ts` (ticks e conta na página própria), `useLabRealExecution.ts` (REAL próprio) |
| REAL próprio e trava entre módulos | `patternLab/realExecutor.ts`, `hooks/useLabRealExecution.ts`, `services/tradingLock.ts`, `hooks/useClassicTradingLock.ts` |
| Página | `src/app/(withSidebar)/laboratorio-wl/LaboratorioWL.tsx` (rota `/laboratorio-wl`) |
| Tela | `src/app/(withSidebar)/laboratorio-wl/components/` (`PatternLabPanel.tsx` monta as abas; `digits/DigitModePanel.tsx` é o modo Dígitos) |

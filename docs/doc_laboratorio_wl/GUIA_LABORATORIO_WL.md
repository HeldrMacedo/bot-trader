# Guia do Laboratório W/L (Bear Bot Ultra 2): como funciona e como usar

Guia de uso para quem opera. A spec do cliente está em [LABORATORIO_PADROES.md](LABORATORIO_PADROES.md); o histórico de entregas por fase, no [README do Ultra 2](README.md); loss virtual e modo por dígitos em detalhe, em [LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md](LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md).

## 1. O que é, em uma frase

O laboratório transforma cada dígito de cada volatilidade em **W** (o contrato ganharia) ou **L** (perderia), procura sequências de W/L ("padrões") que antecedem mais vitórias do que o normal e **só confia num padrão depois que ele prova resultado em ticks que nunca viu**. Ele tem dois modos de análise:

| Modo | O que analisa | Opera? |
|------|---------------|--------|
| **W/L** | Padrões de 4 a 8 resultados W/L por volatilidade × contrato | Sim: papel (simulado) ou REAL |
| **Dígitos** | Sequências de 3 dígitos crus (ex.: `5 2 2`) seguidas de entrada num contrato | Sim: papel; REAL só para sequência APROVADA com margem validada > 0 |

As volatilidades são analisadas **separadas**: R_100, R_75, R_50, R_25, R_10, RDBEAR e RDBULL têm, cada uma, seus padrões e seu ranking, também separados por contrato.

## 2. Ligar e desligar

1. Abra o laboratório pelo menu **Laboratório W/L** (página própria): papel e REAL, sem o bot clássico; no REAL valem o stake, o gale e os stops do próprio laboratório. A antiga aba **Laboratório W/L** dentro do Bear Bot Ultra 2 saiu; lá fica só um link para a página.

   Histórico, padrões, saldo e log de papel ficam no navegador. Prefira uma aba por vez: duas abas com o laboratório ligado gravam no mesmo histórico de ticks e de papel. O resultado REAL não corre esse risco: cada contrato é gravado uma vez por conta, seja qual for a aba.
2. Clique em **Ativar laboratório**.
   - O laboratório baixa o histórico das volatilidades (5.000 ticks por padrão, até 20.000) e guarda no navegador (IndexedDB). Se o IndexedDB não estiver disponível, aparece um aviso amarelo e o histórico fica só na memória da sessão.
   - Se a conexão cair ou o computador suspender com o laboratório ligado, ele busca sozinho os ticks que faltaram. Nenhuma entrada sai por tick recuperado: o padrão precisa se formar de novo ao vivo.
   - Enquanto o histórico não chega, cada card mostra `Coletando X/Y`.
3. **Conecte a conta Deriv.** Sem conta não há payout. Sem payout não existe ponto de empate, margem, custo nem lucro simulado, e o papel ignora as entradas (contadas em "entradas ignoradas por falta de payout").
4. Para desligar: **Desativar laboratório**. Desligado, o laboratório não abre IndexedDB, não pede histórico, não escuta ticks e não toca no bot clássico.

## 3. Conceitos que aparecem na tela

Cada `?` da tela explica o campo ao lado. O essencial:

- **Contrato → W/L.** Over 1 ganha com dígito 2–9; Under 7 com 0–6; Differ 5 com qualquer dígito menos 5. Cada contrato ativo gera a sua própria fita W/L a partir do mesmo dígito.
- **Taxa natural.** Quanto o contrato ganha sozinho, sem padrão (Over 1 ≈ 80%, Under 7 ≈ 70%, Differ ≈ 90%). Um padrão só interessa se superar essa taxa **e** o ponto de empate.
- **Payout e ponto de empate.** Payout = lucro por $1, lido da proposta da Deriv. Empate = 1 ÷ (1 + payout): abaixo dessa assertividade o contrato perde dinheiro a longo prazo.
- **Assertividade bruta × segura.** Bruta = acertos ÷ ocorrências. Segura = limite inferior de Wilson (95%), que desconta a incerteza de amostra pequena. A **margem** é segura − empate.
- **Vantagem: cada número diz a sua base.** Na tabela da janela, `Vantagem × medida` = bruta − taxa natural **medida** na mesma janela (a do topo do card). Na tabela dos validados, `Vantagem × teórica` = assertividade fora da amostra − taxa **teórica** do contrato (Over 1 = 80%), a mesma conta do filtro do automático.
- **Dentro × fora da amostra.** "Dentro" = o padrão foi achado olhando o passado: pode ser sorte. "Fora" = o padrão foi testado só nos ticks que chegaram **depois** de ser descoberto. Só o "fora" prova vantagem. Por isso o card diz `margem estimada (não validada)` para os números da janela.
- **Estouro.** A sequência de losses passou do ciclo de gale (entrada + gales configurados).
- **Gerador justo.** Os ticks da Deriv vêm de um gerador de números aleatórios. Se ele for justo, **quase nenhum padrão chega a APROVADO**. Isso é o resultado esperado, não um defeito do laboratório.

## 4. Modo W/L

### 4.1 Tela

- **Cabeçalho:** selo `MODO PAPEL` / `MODO REAL`, selo da conta Deriv desta aba (`CONTA VIRTUAL` ou `CONTA REAL`), campo **Janela** (120–500 dígitos usados no ranking da janela; confirme com Enter ou saindo do campo) e **Desativar laboratório**.
- **Faixa de melhores:** o TOP 1 validado de cada volatilidade e o contrato de **menor custo agora**.
- **Coluna lateral** (o botão `«` / `»` no topo da área principal esconde e mostra a coluna; escondida, os cards de volatilidade ocupam a largura toda; não fica salvo ao recarregar):
  - **Contratos analisados:** até 6 ativos, tipo (Over/Under/Differ) e dígito. Over 9 e Under 0 não existem na Deriv. A chave "Differ: testar todos os dígitos" adiciona Differ 0–9 sem contar no limite.
  - **Padrões manuais:** digite uma sequência de W e L (ex.: `WWWL`) e escolha o contrato. O padrão entra no ranking com a etiqueta `manual`. Marcando **validar**, ele passa pela prova fora da amostra (SPRT) em cada volatilidade.
  - **Execução:** papel × real, manual × automático, filtros do automático, loss virtual e pausa (seção 4.4).
  - **Papel operacional:** stake, gales, multiplicador do gale, stop win/loss e saldo inicial do papel (US$ 100 por padrão). Stake, gales, multiplicador e stops valem para o papel e para o REAL; o saldo inicial é só do papel.
  - **Configurações avançadas:** tamanho mínimo/máximo do padrão, ocorrências mínimas, z, parâmetros do SPRT (δ, α, β, entradas mínimas/máximas), reavaliação e suspensão, tamanho do histórico. Os valores padrão servem para a maioria dos casos.
- **Som:** cada resultado novo (papel ou REAL) toca o mesmo som de WIN/LOSS do Bear Bot Ultra 2. O histórico carregado ao abrir a página não toca.
- **Seletor W/L | Dígitos** no topo da área principal (seção 5). Escolhe a família de padrões que opera; a coleta, a análise e a validação das duas famílias continuam rodando. A troca é recusada com ciclo de gale aberto.
- **Abas do modo W/L:**

| Aba | Para que serve |
|-----|----------------|
| **Ranking** | Um card por volatilidade: fita dos últimos 60 resultados por contrato, taxa natural, empate, aviso `⚡ PADRÃO FORMANDO`, ranking exploratório da janela (TOP 5/10, filtro por contrato) e lista dos padrões validados. Cada linha tem o botão **Operar em papel** / **Operar em real**. Na coluna do padrão, ● amarela = falta 1 resultado para formar; ● verde = entrada aberta neste padrão, esperando o resultado (papel ou real). |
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
- **APROVADO** exige LLR ≥ +2,77, pelo menos 100 entradas de validação e estouros dentro do limite (o configurado ou, numa prova longa, o número que um padrão no empate teria nos mesmos ciclos; com limite 0, nenhum). **REPROVADO**: LLR ≤ −1,56 ou 1.000 entradas sem decidir; fica em quarentena.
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

No modo Dígitos as entradas seguem o mesmo fluxo, com a sequência de 3 dígitos no lugar do padrão W/L (seção 5).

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

Cada volatilidade manda o seu tick numa mensagem própria. Quando padrões de mercados diferentes se formam quase juntos, entra o da primeira mensagem; a maior margem decide entre os padrões do mesmo mercado (com **priorizar menor custo** ligado, margens a menos de 1 ponto uma da outra contam como empate e entra o contrato mais barato).

A troca manual × automático é recusada com ciclo aberto (`Ciclo em andamento: termine ou encerre o ciclo antes de trocar a execução.`).

Filtros: Top 1 ou Top 3 por volatilidade, vantagem mínima × teórica (pts; a mesma da tabela dos validados), máximo de estouros, máximo de loss seguido, só um contrato, priorizar menor custo, só os N contratos de menor custo. Sem padrão aprovado o status fica `Aguardando padrão validado`, o que é o normal com gerador justo.

#### REAL

1. Requisitos:
   - conta conectada e nenhum outro módulo operando REAL. Se o bot clássico estiver operando real em outra aba, o REAL do laboratório não liga e mostra o motivo; com o laboratório em REAL, o clássico não liga o robô, não dispara manual nem troca de conta. Se o robô do clássico já estava ligado em REAL (a trava dele expirou), ele é desligado e não abre ordem REAL enquanto o laboratório segura a trava.
   - página aberta em HTTPS ou `localhost`: a trava exclusiva entre abas é do navegador (Web Locks) e não existe fora disso. Sem ela o REAL do laboratório não liga e a tela diz o motivo. Duas abas do laboratório também não operam REAL juntas: a segunda volta ao papel.
2. Escolha o dinheiro no painel **Execução**: **Operar com dinheiro virtual** (conta demo da Deriv; confirme `Você vai enviar ordens à Deriv com dinheiro virtual (conta demo). Confirmar?`) ou **Operar no real** (confirme `Você vai operar com dinheiro real. Confirmar?`). Se a conta da aba for a outra, o painel oferece a troca antes da confirmação. Nos dois casos o modo é `REAL`: a ordem vai para a Deriv e valem as mesmas regras; o selo diz se o dinheiro é virtual ou real.
3. No manual, travar um padrão que não é APROVADO com margem > 0 pede uma segunda confirmação com a expectativa estimada por $1. Ela só vale para padrão **da janela** ou **manual** que ainda não provou nada, e não muda o status dele. Não há confirmação para padrão **gerado** sem aprovação (`Padrão gerado só opera no REAL APROVADO com margem validada positiva: a prova não pode ser pulada.`) nem para padrão EM QUEDA, SUSPENSO ou REPROVADO, mesmo fixado (`Padrão em queda, suspenso ou reprovado não opera no REAL, nem fixado.`), nem para padrão APROVADO cuja margem deixou de ser positiva (`Padrão aprovado sem margem validada positiva agora: não opera no REAL até a margem voltar.`). Um padrão que é manual e gerado ao mesmo tempo segue a origem com que entrou no livro.
4. Quem envia a ordem: o próprio laboratório, com o stake, o gale e os stops do painel **Operação (papel e REAL)**. Os stops olham o resultado REAL do dia. O stop loss conta também o stake da entrada: se perdê-la passaria do limite, ela não sai, e um gale que não cabe encerra o ciclo com o motivo no painel **Execução**. A operação é gravada no histórico (`/operations`) com a conta em que foi comprada, só quando ela é uma conta **real**: a da conta virtual fica no log, no CSV e no resumo do laboratório.
5. O modo REAL **não é gravado**: toda carga da página volta para PAPEL. Trocar de modo no meio de um ciclo de gale só vale quando o ciclo terminar (ou use **Encerrar ciclo**). Exceção: voltar de REAL para PAPEL entre dois níveis do gale, sem ordem aberta, encerra o ciclo na hora. A confirmação do REAL vale só para a conta em que foi feita: trocar ou desconectar a conta desliga o REAL (`A conta mudou: confirme o REAL de novo nesta conta.`). A ordem aberta liquida na conta dela, o gale não continua e é preciso confirmar de novo, inclusive a segunda confirmação do item 3. Se só o canal de trading cair, as ordens ficam seguras até ele voltar, sem nova confirmação.
6. Se o contrato passar do timeout de 30 s, o laboratório espera o resultado por até 10 min e não manda outra ordem real enquanto isso. Se nessa espera você trocar de família (W/L | Dígitos), desativar o contrato ou soltar o padrão, o resultado entra no log e no stop, mas o gale não continua. Com o gale já aberto (nível 1 ou mais) o ciclo segue, mesmo com o contrato desativado, e termina como começou.
7. Compra recusada pela Deriv (saldo insuficiente, stake abaixo do mínimo, mercado fechado) não conta entrada nem gale e aparece no painel **Execução** como `Compra recusada pela Deriv: <texto da Deriv>`.
8. Sair da página, recarregar, desligar o laboratório ou perder a conexão com um contrato REAL aberto não perde a operação. Cada ordem é registrada no navegador antes da compra. Na volta o laboratório consulta a Deriv, soma o resultado no dia da compra (o stop o vê) e só então libera o REAL; até lá aparece `Carregando o resultado REAL desta conta.` ou `Conferindo N ordem(ns) anterior(es) na Deriv antes de operar.`. A conferência se repete a cada 15 s enquanto houver ordem sem resposta.
9. O resultado REAL é **por conta**: trocar de conta mostra o log e o PnL da outra. Sem conta conectada o resultado REAL não é carregado; as entradas REAL anteriores a esta versão, que não guardavam a conta, aparecem em todas (no stop do dia, o lucro delas não compensa perda da conta; o prejuízo conta). **LIMPAR HISTÓRICO** e **ZERAR PAPEL** não apagam o REAL. Sem armazenamento durável no navegador (algumas janelas privadas) o REAL não envia ordens: `Sem armazenamento durável neste navegador: REAL indisponível.`.
10. A cada ordem, inclusive no gale, o laboratório confere de novo a aprovação e a margem. No automático e em Dígitos, o padrão que deixa de ser APROVADO com margem validada > 0 encerra o ciclo e o motivo aparece no painel **Execução**. No W/L manual, o ciclo aberto com a sua confirmação segue até o fim, a não ser que o padrão caia para EM QUEDA, SUSPENSO ou REPROVADO: aí ele também é encerrado. O mesmo vale para o padrão que operava sem confirmação, por estar aprovado, e perde a margem ou é removido do livro. A conferência se repete no instante do envio, junto com os stops e com o payout: sem o payout atual do contrato a ordem não sai (`Sem o payout atual do contrato: nenhuma ordem sai até ele voltar.`).

#### Loss virtual (opcional)

Na seção **Loss virtual** do painel Execução. Antes de abrir um ciclo, o padrão precisa "perder sem entrar" N vezes: cada vez que ele se forma com a porta fechada e o tick seguinte dá loss.
- **Consecutivo:** um win zera o contador. **Acumulado:** conta os losses nas últimas `Janela (formações)`.
- **Depois de entrar:** **Voltar a analisar** zera o contador quando o ciclo abre; **Continuar operando** mantém a porta aberta até um estouro.
- O contador é por volatilidade × contrato × padrão. O gale nunca é bloqueado. O card mostra `Loss virtual X/N`. Os contadores não sobrevivem a recarregar a página.

#### Pausa por volatilidade (opcional)

Na seção **Pausar volatilidade depois de**. Gatilho: estouro do gale ou N losses seguidos. A volatilidade sai do automático por 1–60 min, em todos os contratos, com contagem regressiva e botão **Liberar**. No manual a pausa só avisa.

## 5. Modo Dígitos

Especificação: [SPEC_DIGITOS_COM_ENTRADAS.md](SPEC_DIGITOS_COM_ENTRADAS.md). Estado: fases 1 (papel) e 2 (REAL para sequência APROVADA) implementadas; os gates manuais estão pendentes.

### 5.1 O que mede

Em vez de W/L, o modo testa as **1.000 sequências de 3 dígitos crus** (`000` a `999`) × cada contrato ativo, nas **7 volatilidades**. A análise roda sempre, nos dois modos; o seletor só decide qual família opera.

Cada par sequência × contrato é simulado com o **gale do laboratório** (o mesmo do W/L):

1. **Formação (tick t).** Os 3 últimos dígitos formam a sequência. A entrada sai nesse tick, com o stake do nível atual (US$ 1 × multiplicador^nível).
2. **Resultado (tick t+1).** WIN fecha o ciclo. LOSS sobe um nível e **espera a sequência se formar de novo** (cerca de uma vez a cada 1.000 ticks). LOSS no último gale (`maxGales`) é estouro.
3. **Intervalo.** Depois do resultado a sequência precisa de 3 ticks novos antes de poder disparar outra vez.
4. Ciclo ainda aberto no fim do trecho não conta.

**Exemplo** (Over 1, gale 2×, 1 gale). Dígitos `5 2 2 7 5 2 2 0 1 5 2 2 9`: `522` forma no 3º tick e o 7 ganha (ciclo 1, WIN). Forma de novo no 7º tick e o 0 perde (nível 1). Forma no 12º tick e o 9 ganha no gale (ciclo 2). São 2 ciclos, 3 entradas e 2 wins.

### 5.2 Três períodos e indicação

O histórico inteiro (`historyMax`) é cortado em **três partes cronológicas iguais**: **Descoberta**, **Seleção** e **Validação**. Cada parte é simulada em separado; a ordem é o lucro na Seleção.

A cada recálculo, até **4 sequências por volatilidade** são indicadas como **CANDIDATO** no livro de padrões, se:

- forem **consistentes** (lucro > 0 nos três períodos);
- tiverem pelo menos `Ciclos mínimos` ciclos no histórico inteiro;
- o payout for o real (com payout fixo a indicação fica desligada);
- houver vaga na cota **Máx. padrões de dígito no livro** (40 por padrão).

Isso ainda é dentro da amostra. Quem decide é a **validação sombra** (SPRT só com ticks depois do corte), a mesma do W/L: CANDIDATO → EM PROVA → APROVADO, ou REPROVADO.

### 5.3 Operar

- O seletor **W/L | Dígitos** escolhe a família que opera. A troca é recusada com ciclo de gale aberto ("Ciclo em andamento: termine o gale antes de trocar de modo.").
- **Manual:** botão **Operar em papel** na linha da sequência; com o REAL ligado ele vira **Operar em real**, e as sequências que não podem operar no real mostram **Não aprovada** (desabilitado). A entrada sai na próxima formação. Se o modo mudou entre o desenho da tela e o clique, o clique é recusado.
- **Automático:** escolhe só entre os padrões da família do modo ativo, pelas mesmas regras do W/L.
- **Loss virtual e pausa por volatilidade** valem igual ao W/L.
- **Log e CSV:** a entrada de uma sequência de dígito grava as métricas do último ranking de dígitos: `posicao_ranking` é a posição no ranking da volatilidade, `wilson`, `margem` (sempre `estimada` antes da validação) e `expectativa_por_1` vêm do histórico inteiro analisado, e `janela` é o número de ticks desse histórico. Com a sequência validada, valem as métricas validadas, como no W/L.
- **REAL:** o modo Dígitos pode ligar o REAL, mas uma sequência de dígito só opera no real quando está APROVADA com margem validada > 0, no manual e no automático. Diferente do W/L, não há confirmação para operar sem validação: travar a sequência no REAL, ligar o REAL com ela travada ou disparar uma entrada manual com ela fora de APROVADO é recusado com "Sequência de dígito no REAL só quando APROVADA com margem validada positiva." O REAL usa a conta Deriv ativa (virtual ou real); a troca de conta é feita fora desta página e desliga o REAL do laboratório (seção 4.4).

### 5.4 Tela

1. Clique em **Dígitos** no seletor do topo.
2. Ajuste, se quiser: **Ciclos mínimos** (10), **Recalcular a cada (ticks)** (200), **Payout fixo %** (0 = payout real) e **Máx. padrões de dígito no livro** (40). O stake base, o multiplicador e o número de gales vêm da configuração do laboratório.
3. Cada card de volatilidade mostra os padrões de dígito do livro: **Ação** (**Operar em papel**, **Operar em real** ou **Não aprovada**, conforme o modo), **Contrato**, **Sequência** (● = falta 1 dígito para formar), **Status**, **Ciclos**, **Lucro D / S / V**, **Validação** (entradas · assertividade), **Loss virtual** (com ela ligada) e **Resultado papel**.
4. Card sem padrões diz o motivo: aguardando a primeira análise, payout fixo, histórico curto, cota cheia ou nenhuma sequência consistente.
5. **Analisar agora** recalcula as 7 volatilidades. O recálculo também acontece sozinho a cada `Recalcular a cada` ticks, na carga do histórico e quando o payout aparece ou some. LIMPAR por volatilidade ou tudo apaga a análise, e a nova vem com o próximo tick; LIMPAR por contrato não mexe nos ticks nem na análise.

### 5.5 Cuidado com a amostra

Cada sequência aparece cerca de uma vez a cada 1.000 ticks e um ciclo de gale leva cerca de 1.300 ticks. Com 20.000 ticks são uns 15 ciclos por sequência no total. Com 1.000 sequências × vários contratos, dezenas parecem lucrativas **por sorte**: o ranking só indica candidatos. A prova é a validação sombra, e mesmo ela leva horas ou dias para aprovar uma sequência de dígitos.

## 6. Receitas rápidas

**"Quero só olhar, sem risco."** Ative o laboratório, conecte a conta, deixe a descoberta ligada e acompanhe as abas Ranking, Gerados e Saúde do RNG. Nada é operado até você clicar em Operar.

**"Quero testar um padrão meu."** Padrões manuais → digite `WWL`, escolha o contrato, marque **validar**. Acompanhe a barra do SPRT na aba Gerados. Enquanto isso, opere em papel no card.

**"Quero o automático no papel."** Execução = Automático, Top 1, máximo de estouros 0. Compare o resultado com a aba **Controle** depois de algumas centenas de entradas.

**"Quero ir para o real."** Com padrão **APROVADO** e margem validada positiva: é a única forma no automático e em Dígitos. No W/L manual há a exceção da confirmação, só para padrão sem prova (seção 4.4, REAL, item 3). Revise o stake, o gale e os stops do painel **Operação (papel e REAL)**, confira que o bot clássico não está operando real em outra aba (a trava de REAL recusa e mostra o motivo) e então clique em **Operar no real**.

## 7. Perguntas frequentes

**Nenhum padrão aprova. Está quebrado?** Provavelmente não. Com gerador justo, isso é o esperado. A aba Saúde do RNG mostra se há algum desvio mensurável.

**O ranking da janela mostra margem positiva. Posso confiar?** Não. É "dentro da amostra". Só a margem **validada** (aba Gerados, coluna Margem) conta.

**Por que o REAL voltou para PAPEL?** O modo REAL nunca é gravado: recarregar a página volta para PAPEL, de propósito.

**O stake do real é o do painel do laboratório?** Sim (painel Operação). O bot clássico não entra mais no REAL do laboratório.

**Recarreguei a página. O que se perde?** Saldo e log de papel, histórico de ticks e padrões gerados ficam no navegador. O resultado REAL também fica, e uma ordem REAL que estava aberta é conferida na Deriv. Modo REAL e contadores de loss virtual são zerados.

## 8. Onde está no código

| Parte | Arquivo |
|-------|---------|
| Motor do laboratório (puro) | `src/app/services/patternLab/PatternLabEngine.ts` (estado, caches e operação) e `labViews.ts` (tipos e montadores das views, funções puras) |
| Workers e onde são ligados | `patternLab/discoveryRunner.ts` e `discovery.worker.ts` (descoberta), `digitLab/digitRunner.ts` e `digit.worker.ts` (dígitos); o `patternLab/labRuntime.ts` injeta os dois no engine (`LabDeps.discovery`, `LabDeps.digitCompute`) |
| Estatística (Wilson, BH, SPRT, qui-quadrado) | `src/app/services/patternLab/stats.ts` |
| Descoberta e ciclo de vida | `patternLab/discovery.ts`, `validation.ts`, `lifecycle.ts` |
| Operador (papel, gale, decisão) | `patternLab/decision.ts`, `ledger.ts` |
| Automático, pausa, loss virtual | `patternLab/autoSelect.ts`, `pause.ts`, `virtualLoss.ts` |
| Modo Dígitos | `src/app/services/digitLab/` |
| Ponte com React / Deriv | `src/app/hooks/useBearPatternLab.ts`, `useLabMarketFeed.ts` (ticks e conta na página própria), `useLabRealExecution.ts` (REAL próprio) |
| Registro durável e conferência das ordens REAL | `patternLab/realJournal.ts` (diário) e `realTradeStore.ts` (banco `bb2_lab_real`) |
| REAL próprio e trava entre módulos | `patternLab/realExecutor.ts`, `hooks/useLabRealExecution.ts`, `services/tradingLock.ts`, `hooks/useClassicTradingLock.ts` |
| Página | `src/app/(withSidebar)/laboratorio-wl/LaboratorioWL.tsx` (rota `/laboratorio-wl`) |
| Som de resultado | `hooks/useLabResultSound.ts` (papel e REAL próprio) e `hooks/resultTones.ts` (mesmos tons do Bear Bot Ultra 2) |
| Tela | `src/app/(withSidebar)/laboratorio-wl/components/` (`PatternLabPanel.tsx` monta as abas; `digits/DigitToolbar.tsx` e `digits/DigitPatternTable.tsx` são o modo Dígitos nos cards) |

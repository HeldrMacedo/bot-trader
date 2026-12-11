> Especificação do cliente, convertida de `Laboratorio_Padroes_Bear_Bot.docx` (recebida em 2026-11-28). Substitui [NOVA_TASK.md](../doc_bear_bot_ultra_2/NOVA_TASK.md). Plano: [../exec-plans/active/2026-11-28-laboratorio-padroes-wl.md](../exec-plans/active/2026-11-28-laboratorio-padroes-wl.md).

# Bear Bot Ultra 2 — Módulo “Laboratório de Padrões W/L por Volatilidade”

Fala! Segue a especificação do módulo novo. É uma versão revisada da ideia original do “Ranking de Padrões W/L”. A estrutura continua a mesma (fitas, ranking, métricas, papel/real), mas a forma de criar e aprovar padrões mudou, para que o bot só confie num padrão que provou resultado em ticks que ele nunca viu.

Antes de começar: o módulo precisa ser isolado. Não mexer em PatternState, patReps, nem no contrato Combo. Se tiver dúvida em qualquer ponto, me chama antes, pra não quebrar o que já funciona.

## 0) Por que mudou (contexto rápido)

Os dígitos da Deriv vêm de um gerador aleatório. Cada tick é, em princípio, independente do anterior.

Testar centenas de padrões × vários contratos × 7 volatilidades gera milhares de testes. Com essa quantidade, dezenas de padrões vão parecer ótimos só por sorte.

A janela de 300 dígitos é pequena demais para provar vantagem. Exemplo: L W W L em Over 1 aparece ~8 vezes em 300. Mesmo acertando 8 de 8, o Wilson dá ~68% seguro, abaixo dos ~83% do ponto de empate.

Por isso, a regra nova é: um padrão só é considerado bom se for descoberto num trecho do histórico e confirmado depois, nos ticks futuros (fora da amostra). Se o gerador da Deriv for justo, o laboratório vai mostrar isso de forma clara. Se existir algum viés real, ele detecta de verdade.

Ferramentas estatísticas usadas nesta versão:

Benjamini-Hochberg na descoberta: filtra os falsos positivos causados por testar milhares de padrões (item 6).

Teste sequencial (SPRT) na validação: reprova padrão ruim cedo e só aprova com evidência suficiente (item 5.3).

Ranking de menor custo: mostra qual volatilidade + contrato cobra a menor margem da casa (item 9B).

## 1) Contratos analisados (igual ao original)

Painel “Contratos analisados”:

Cada linha tem checkbox, tipo (Over / Under / Differ) e dígito (0 a 9).

Permite mais de um do mesmo tipo. Limite: 6 ativos.

Bloquear Over 9 e Under 0, com aviso.

Opção “Differ: testar todos os dígitos” (Differ 0 a 9 como 10 contratos). Mostrar um aviso de que isso multiplica o número de testes por 10 e deixa a correção estatística mais rígida (item 6).

Salvar a lista nas configurações. Combo não entra.

Cada contrato tem a própria fita, o próprio ranking, os próprios padrões e o próprio payout.

## 2) Conversão dígito → W/L (igual ao original)

Usar o isWinCheck() que já existe:

OVER X: dígito > X = W

UNDER X: dígito < X = W

DIFFER X: dígito ≠ X = W

Guardar sempre o dígito cru e converter para W/L por contrato na hora da análise.

## 3) Tamanho do padrão (igual ao original)

Mínimo 4 ou 5 (padrão 4). Máximo até 8.

Validar em todos os lugares: janela, gerador, campo manual e importação.

Mensagem no campo manual: “Padrão muito curto. Mínimo de X resultados.”

## 4) Buffers de dados

Buffer da janela: aumentar de 120 para 508 dígitos por volatilidade (janela máxima de 500 + padrão máximo de 8).

Histórico longo: até 5.000 dígitos por volatilidade (configurável, sugestão de até 20.000), num buffer separado do loop principal.

Persistir em IndexedDB, com timestamp/epoch de cada tick. Isso é obrigatório para a separação entre descoberta e validação (item 5).

Ao ligar o bot, puxar ticks_history de cada volatilidade para preencher os buffers.

## 5) NOVO: Descoberta × Validação (walk-forward)

Esse é o coração da mudança.

### 5.1 Descoberta (dentro da amostra)

A cada X ticks novos (padrão 50, configurável), rodar a análise no histórico acumulado, num Web Worker.

Testar todos os padrões de 4 a 8 (496 por volatilidade e por contrato).

O padrão que passar no filtro de descoberta (item 6, Benjamini-Hochberg) vira CANDIDATO.

Ao virar candidato, gravar o epoch do tick de criação. Esse é o “ponto de corte”.

### 5.2 Validação (fora da amostra)

A partir do ponto de corte, o candidato só é avaliado com ticks que chegaram DEPOIS da criação.

As estatísticas fora da amostra ficam em campos separados das estatísticas de descoberta. Nunca misturar, nunca recalcular a validação usando ticks anteriores ao corte.

Na validação, o padrão opera só em PAPEL, inclusive com o modo REAL ligado.

### 5.3 Aprovação por teste sequencial (SPRT)

Em vez de esperar um número fixo de entradas, a prova usa o teste sequencial de razão de verossimilhança (SPRT). A cada entrada de validação (fora da amostra), o bot atualiza um placar e decide: aprova, reprova ou continua. Padrão ruim é descartado cedo; padrão bom só passa quando a evidência for suficiente.

Hipóteses (por entrada, usando o ponto de empate do payout daquele momento):

H0 (sem vantagem): p0 = ponto de empate

H1 (com vantagem): p1 = ponto de empate + δ

δ = vantagem mínima de interesse, configurável (padrão 3 pontos = 0,03)

Placar (LLR), somado a cada entrada:

Se deu W: LLR += ln(p1 ÷ p0)

Se deu L: LLR += ln((1 − p1) ÷ (1 − p0))

Limites (α = 5% de falso positivo, β = 20% de falso negativo, ambos configuráveis):

Limite de aprovação A = ln((1 − β) ÷ α) ≈ +2,77

Limite de reprovação B = ln(β ÷ (1 − α)) ≈ −1,56

Decisão:

LLR ≥ A e no mínimo 100 entradas de validação → APROVADO (piso de 100 configurável, nunca abaixo de 50)

LLR ≤ B → REPROVADO (descartado, ou volta a CANDIDATO se estiver fixado)

Entre os dois → continua EM PROVA

Teto: se chegar a 1.000 entradas sem decidir → REPROVADO (configurável)

Além do SPRT, para aprovar também é exigido: estouros de gale dentro do limite configurado.

Não existe opção de “pular a prova” para padrões gerados.

### 5.4 Reavaliação contínua

Padrão aprovado continua sendo medido numa janela móvel fora da amostra (ex.: últimas 300 entradas de papel + real).

Se o Wilson inferior cair abaixo do empate → EM QUEDA (para de operar real).

Se continuar assim por X reavaliações (padrão 3) → SUSPENSO.

Cadeado (FIXADO) impede a remoção, mas não libera operação real se o padrão estiver abaixo do empate.

### 5.5 Status

CANDIDATO (cinza): descoberto, ainda sem dado futuro

EM PROVA (azul): validando no papel

APROVADO (verde): pode operar real

EM QUEDA (amarelo)

SUSPENSO (vermelho)

FIXADO (cadeado)

Em todo padrão em prova, mostrar uma barra do placar SPRT, indo do limite de reprovação (−1,56, vermelho) ao de aprovação (+2,77, verde), com o ponto atual e o número de entradas. Ex.: “LLR +1,32 · 87 entradas”.

## 6) NOVO: Correção para múltiplos testes (Benjamini-Hochberg)

Na descoberta são milhares de testes ao mesmo tempo, então o filtro precisa levar isso em conta. Usar o procedimento Benjamini-Hochberg (BH), que controla a proporção de falsos positivos entre os candidatos (FDR) sem ser rígido demais a ponto de barrar um viés real.

Passo a passo, a cada rodada do gerador:

N = número de padrões testados na rodada (padrões × contratos ativos × volatilidades). Só entram padrões com o mínimo de ocorrências no histórico (padrão 30).

Para cada padrão, calcular o p-valor unilateral contra a taxa natural do contrato (p0):

z = (p̂ − p0) ÷ √(p0 × (1 − p0) ÷ n)

p-valor = 1 − Φ(z), onde Φ é a normal acumulada

p̂ = assertividade bruta no histórico, n = ocorrências

Ordenar os N p-valores do menor para o maior: p(1) ≤ p(2) ≤ … ≤ p(N).

Achar o maior k tal que p(k) ≤ (k ÷ N) × q, com q = FDR alvo (padrão 5%, configurável de 1% a 10%).

Os padrões de posição 1 até k viram CANDIDATOS. Se nenhum k satisfizer, nenhum candidato nessa rodada.

Mostrar no topo da aba: “Rodada atual: N = 10.416 testes · FDR 5% · candidatos aprovados pelo BH: 3”.

Obs.: o BH só decide quem entra na prova. Quem decide se o padrão vai pro dinheiro real é o SPRT fora da amostra (item 5.3).

## 7) Métricas por padrão (mantidas, com rótulos honestos)

Para cada volatilidade × contrato × padrão:

Ocorrências, acertos, erros, assertividade bruta

Taxa natural medida (W ÷ total do contrato na janela) e vantagem = assertividade − taxa natural

Assertividade segura (Wilson inferior). Reaproveitar a fórmula do campo wilson do PatternState, sem acoplar ao PatternState.

Ponto de empate = 1 ÷ (1 + payout), com o payout atual da proposal de cada contrato em cada volatilidade

Margem = segura − empate

NOVO — Expectativa por $1: segura × payout − (1 − segura). Mostrar em centavos, ex.: “−3,1¢ por $1”.

Loss seguido: máximo, mínimo e média, e a maior sequência crua de L do contrato

Estouros de gale: “Gale 2 → estourou 1x em 300 dígitos”

NOVO — Entradas necessárias: estimativa de quantas entradas seriam precisas para provar a vantagem atual: n ≈ (1,96 × √(p(1−p)) ÷ (p − empate))². Se p ≤ empate, mostrar “não comprovável”.

Rótulos:

Métricas da janela e da descoberta: “margem estimada (não validada)”, em cinza

Métricas fora da amostra: “margem validada”, em verde ou vermelho

## 8) NOVO: Painel “Saúde do RNG” (por volatilidade)

Um card simples por volatilidade, usando o histórico longo:

Frequência de cada dígito (0 a 9) contra os 10% esperados, com barra

Teste qui-quadrado (9 graus de liberdade) com p-valor

Autocorrelação W/L de lag 1 para cada contrato ativo (se o tick anterior influencia o próximo)

Selo: “Sem desvio detectável” ou “Desvio detectado (p < 0,01)”

Isso mostra se existe algum viés real para explorar.

## 9) NOVO: Grupo de controle (papel)

Para cada contrato ativo, rodar no papel uma estratégia de controle que entra em ticks aleatórios (mesma frequência de entradas dos padrões, mesmo contrato, mesmo gale).

Mostrar lado a lado: “Padrões aprovados: X% / $Y” × “Controle aleatório: X% / $Y”

Se os padrões não baterem o controle de forma consistente, é sinal de que não existe vantagem.

## 9B) NOVO: Ranking de menor custo (por volatilidade × contrato)

Independente de padrão. Mostra qual combinação de volatilidade + contrato cobra a menor margem da casa naquele momento. Isso não cria lucro, mas reduz o custo de operar, e é uma vantagem concreta (não estatística).

Para cada volatilidade × contrato ativo:

Probabilidade teórica de W (Over X = (9 − X) ÷ 10; Under X = X ÷ 10; Differ = 0,9)

Taxa natural medida no histórico longo (só como conferência)

Payout atual da proposal

Ponto de empate = 1 ÷ (1 + payout)

Custo por $1 = probabilidade teórica × payout − (1 − probabilidade teórica). Mostrar em centavos, ex.: “−2,4¢ por $1”.

Margem da casa = ponto de empate − probabilidade teórica, em pontos

Custo com gale: perda esperada por ciclo completo, com o gale e o multiplicador configurados

Usar a probabilidade teórica no cálculo do custo (é a estimativa mais precisa se o RNG for justo). A medida fica ao lado para conferência; se as duas divergirem muito, o painel Saúde do RNG (item 8) deve sinalizar.

Tela:

Aba “Menor custo” com a tabela ordenada do menor custo para o maior, atualizada sempre que um payout mudar

Destaque “Menor custo agora: R_50 · Under 8 · −1,9¢ por $1” no resumo do topo

Cor: verde para os 3 de menor custo, cinza para o resto

Uso no automático (opcional, configurável):

[ Priorizar menor custo ]: quando dois ou mais padrões aprovados baterem no mesmo tick com margem validada parecida (diferença menor que 1 ponto), entrar no de menor custo

## 10) Ranking (por volatilidade, separado por contrato)

Duas seções em cada card de volatilidade:

A) Validados (único lugar de onde o automático REAL pode tirar entradas):

Maior margem validada

Maior vantagem

Menos estouros de gale

Menor loss máximo seguido

Padrão mais longo

Menor custo por $1 (item 9B)

Mais entradas de validação

B) Exploratório (janela + candidatos + manuais): mesma ordem, usando a margem estimada, com a etiqueta “não validado”.

Etiquetas de origem: [janela] [gerado] [manual]

Etiqueta de contrato com cor: Over azul, Under laranja, Differ roxo

Filtro por contrato

Recalcular a cada tick, e quando mudar o payout ou a janela

## 11) Tela

Selo fixo no topo: MODO REAL (vermelho) / MODO PAPEL (cinza/azul)

“Janela: 300 dígitos”, com atalho para alterar (120 a 500, recalcula na hora)

Resumo “Melhores padrões validados agora”, com o TOP 1 validado de cada volatilidade. Se não houver nenhum, mostrar “Nenhum padrão validado nesta volatilidade”.

Card por volatilidade com:

Taxa natural, payout e empate de cada contrato

Fita W/L (uma linha por contrato)

TOP 5/10

Indicador “PADRÃO FORMANDO”

Contador de pausa

Colunas da tabela: Posição | Contrato | Padrão | Tamanho | Origem | Status | Ocorr. | Bruta | Segura | Vantagem | Margem (estimada/validada) | Expectativa/$1 | Loss máx. | Estouros | Prova (LLR / entradas) | Custo/$1 do contrato | Resultado real | Resultado papel

Abas: Ranking · Padrões Gerados (lista do item 5, com filtros e dígitos acumulados por volatilidade) · Menor custo · Saúde do RNG · Controle

Botão “?” (HelpTip) em cada métrica, incluindo a explicação de “dentro × fora da amostra”

## 12) Padrões manuais

Campo para digitar o padrão (com validação de tamanho) e escolher o contrato (um ou todos)

Entram no ranking exploratório com a etiqueta [manual]

Podem passar pela mesma validação fora da amostra, se eu marcar “validar”

No modo MANUAL de operação, posso operar real com um padrão não validado, mas com um aviso forte: “Padrão sem validação fora da amostra. Expectativa estimada: −X¢ por $1. Confirmar?”

## 13) Modo AUTOMÁTICO / MANUAL

Automático:

REAL: só usa padrões APROVADOS (seção Validados) com margem validada positiva. Regra fixa, não pode ser desligada.

PAPEL: pode usar aprovados + em prova.

Se nenhum padrão estiver aprovado, o automático real não opera, e mostra: “Aguardando padrão validado”.

Escolhe pela maior margem validada entre todas as volatilidades/contratos que bateram no mesmo tick.

Uma operação por vez (opção de simultâneas, desligada de fábrica).

Troca de volatilidade/contrato reaproveitando a lógica do multiOn / topOpportunityCandidate.

Nunca trocar volatilidade, contrato, padrão ou modo no meio de um gale.

Filtros: vantagem mínima, máximo de estouros, loss máximo, Top 1 / Top 3, só contrato X, priorizar menor custo, operar só nos N de menor custo (item 9B).

Manual: igual ao original (escolho o padrão e a volatilidade, travar/destravar), com o aviso do item 12.

Stop win, stop loss, gale e stake continuam os que já existem, somando todos os contratos.

## 14) Modo REAL / PAPEL

Reaproveitar o paperMode.

No papel, nenhuma ordem vai para a Deriv. O resultado sai do dígito real e do payout real da proposal naquele momento.

Saldo simulado próprio (configurável, ex.: $100) e botão ZERAR PAPEL.

Log marcado [PAPEL].

A validação dos padrões (item 5) roda sempre no papel, em paralelo, em qualquer modo.

Trocar de PAPEL para REAL pede confirmação. A troca não acontece no meio de um gale.

## 15) Pausa por volatilidade (igual ao original)

Liga/desliga. Pausar quando: estourar o ciclo de gale / tomar X losses seguidos.

Tempo de pausa de 1 a 60 min (padrão 10).

Bloqueia a volatilidade em todos os contratos e mostra o contador “volta em 07:32”.

Botão para liberar antes do tempo.

No manual, só avisa, sem bloquear. Funciona em real e papel.

## 16) Resultado e suspensão

Por padrão × volatilidade × contrato: entradas, wins, losses e $. Real e papel sempre separados.

Resumo do dia por contrato (real e papel).

Suspensão automática se o resultado fora da amostra ficar 15 pontos abaixo do esperado depois de no mínimo 30 entradas (configurável). Aviso no log e botão para reativar. Reativar volta o padrão para EM PROVA com o placar SPRT zerado, e não direto para APROVADO.

## 17) Botões extras

GERAR AGORA · LIMPAR HISTÓRICO (volatilidade / contrato / tudo) · EXPORTAR / IMPORTAR.

Importante: padrão importado entra como CANDIDATO, com um ponto de corte novo. A validação que ele tinha antes não vale, porque não dá para garantir que foi fora da amostra.

## 18) Log de operações

Registrar em cada entrada:

REAL/PAPEL, volatilidade, contrato + dígito, padrão, tamanho, origem, status, posição no ranking

Assertividade segura, margem (e se é estimada ou validada), expectativa/$1, payout, janela

Nº de entradas de validação e placar SPRT (LLR) do padrão no momento

Custo por $1 do contrato e posição dele no ranking de menor custo

Se a entrada é de padrão ou de controle

## 19) Ordem de implementação (para não quebrar nada)
- Fase 1 — Coleta e leitura: buffers, IndexedDB, fitas W/L, métricas, painel Saúde do RNG. Sem operar.
- Fase 2 — Ranking + papel: ranking exploratório, ranking de menor custo, modo papel, grupo de controle, log.
- Fase 3 — Gerador walk-forward: descoberta com Benjamini-Hochberg, candidatos, validação por SPRT, status, reavaliação, exportar/importar.
- Fase 4 — Real: liberar o automático real só para APROVADOS, com confirmações, pausa e integração com stop win/loss e gale existentes.

Cada fase deve ser testada separadamente, com o módulo atrás de uma chave liga/desliga, sem alterar o comportamento atual do bot quando a chave estiver desligada.

Qualquer dúvida, me chama antes de começar.

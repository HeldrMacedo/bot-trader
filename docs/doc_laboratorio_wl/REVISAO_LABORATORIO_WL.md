# Revisão do Laboratório W/L frente à especificação do cliente

**Parecer de 14/12/2026 — corrigir os riscos de execução REAL antes do merge.** O botão de Dígitos pode indicar PAPEL e selecionar uma sequência para operar no REAL. Também foram reproduzidas reentradas após perda de elegibilidade e sobrescrita do resultado diário por outra instância. A prioridade é garantir que cada compra esteja autorizada e que cada liquidação seja contabilizada uma única vez.

## Escopo e evidências

- Branch `feat/laboratorio-padroes-wl`, de `origin/main` localmente disponível em `fbbe076` até `09bcb40`. São 99 commits, 180 arquivos, 25.045 linhas adicionadas e 1.601 removidas. Inclui os 20 commits que a `main` local já tinha sobre essa base e os dois commits ainda locais da feature.
- Documento original **Laboratorio_Padroes_Bear_Bot.docx**, SHA-256 `a75a62446387b4f185d51185dff717b45c2d8f2b6cbbf16848dca53cee364a27`. Extraí os 213 parágrafos. O texto, na ordem original, coincide com a [especificação versionada](LABORATORIO_PADROES.md) após excluir o primeiro título repetido e o preâmbulo editorial do Markdown, normalizar maiúsculas e desconsiderar espaços e pontuação. A comparação não verifica a apresentação visual.
- Fontes complementares incluem o [plano inicial e decisões](../exec-plans/active/2026-11-28-laboratorio-padroes-wl.md), o [plano do módulo próprio](../exec-plans/active/2026-12-10-modulo-proprio-laboratorio.md), a [especificação de dígitos](SPEC_DIGITOS_COM_ENTRADAS.md), o [complemento de loss virtual](LABORATORIO_LOSS_VIRTUAL_E_DIGITOS.md) e o [guia](GUIA_LABORATORIO_WL.md).
- **Reproduzido** indica simulação local com motor, ponte ou armazenamento em memória. **Inspeção** indica um caminho identificado no código sem reprodução integral. **Decisão** identifica uma interpretação que exige alinhamento de produto. As prioridades são recomendações desta revisão.

## P0 — Bloquear a liberação do REAL

### R01 — A troca de conta pode transferir um gale para outra conta

**Reproduzido no motor, com troca de conta simulada pelo pedido de PAPEL.** O [hook de execução](../../src/app/hooks/useLabRealExecution.ts#L137) reage à mudança da conta com uma troca de modo comum. O [motor](../../src/app/services/patternLab/PatternLabEngine.ts#L974) adia a troca enquanto há entrada aberta. No cenário testado, a ordem de US$ 1 perdeu e o próximo sinal enviou US$ 2,10 com PAPEL ainda pendente. O executor consulta a conta ativa a cada compra. A mudança entre contas na corretora não foi executada.

**Correção e aceite.** Vincular a confirmação do REAL à conta confirmada. Invalidá-la na troca ou desconexão, inclusive se o REAL estiver pendente. Liquidar a ordem anterior na conta original, encerrar o ciclo e exigir nova confirmação. Testar troca com entrada aberta, entre níveis e durante uma transição de PAPEL para REAL. Nenhuma nova compra pode sair com a autorização anterior.

### R02 — Reentradas podem ocorrer sem aprovação ou margem positiva

**Reproduzido no manual de dígitos.** Após a primeira perda da sequência 587 em Over 1, remover o padrão do livro ou reduzir o payout de 0,20 para 0,01 tornou `realSafe` falso. Nos dois ensaios a próxima formação disparou US$ 2,10. O [manual](../../src/app/services/patternLab/PatternLabEngine.ts#L938) dispensa o teste no gale. No [automático](../../src/app/services/patternLab/PatternLabEngine.ts#L836), o motor confere o status, mas a reentrada dispensa a margem. Ver itens 5.4 e 13 do DOCX e D8 de Dígitos.

**Correção e aceite.** Antes de cada compra, exigir aprovação e margem positiva no automático REAL e em qualquer entrada REAL de dígitos. Encerrar ou bloquear o ciclo inelegível com motivo visível, sem substituir o alvo. Cobrir remoção, suspensão, queda e margem zero ou negativa. Preservar a exceção autorizada para W/L manual dentro do escopo definido em R15.

### R03 — Outra aba pode apagar o PnL REAL persistido

**Reproduzido com dois motores no mesmo armazenamento em memória.** A aba B carregou o estado antigo. A salvou uma perda de US$ 1. B, ainda em PAPEL, salvou seu [snapshot conjunto](../../src/app/services/patternLab/PatternLabEngine.ts#L391). Após recarregar, o resumo passou de uma entrada e −US$ 1 para zero entradas e US$ 0. A [gravação](../../src/app/services/patternLab/PatternLabEngine.ts#L264) substitui a chave inteira. A trava de compra não protege esses dados.

**Correção e aceite.** Separar as liquidações REAL do snapshot de PAPEL. Gravar por conta e contrato em transação idempotente, migrar o histórico existente e atualizar o saldo observado por outras abas. Repetir em IndexedDB com duas abas, gravações em ordem inversa e evento terminal duplicado. A perda deve aparecer uma vez e continuar contando para o stop após recarga.

### R04 — O stop consulta uma visualização atrasada

**Inspeção.** A [página](../../src/app/%28withSidebar%29/laboratorio-wl/LaboratorioWL.tsx#L23) fornece ao [executor](../../src/app/services/patternLab/realExecutor.ts#L94) o PnL da interface. O [hook](../../src/app/hooks/useBearPatternLab.ts#L124) agenda a atualização com intervalo de 250 ms. Depois de uma liquidação que atinge o stop, outro mercado pode disparar antes da renderização.

**Correção e aceite.** Consultar o resultado diário atualizado diretamente no motor antes do envio. Com relógio simulado, liquidar exatamente no stop win e no stop loss e disparar outro mercado antes de 250 ms. A segunda compra deve ser recusada nos dois casos.

### R05 — Dígitos mostra “Operar em papel” quando o REAL está ativo

**Inspeção.** O [botão e seu nome acessível](../../src/app/%28withSidebar%29/laboratorio-wl/components/digits/DigitPatternTable.tsx#L53) são fixos. O [card](../../src/app/%28withSidebar%29/laboratorio-wl/components/VolatilityCard.tsx#L182) passa a seleção ao modo vigente. Com REAL manual ativo e sequência aprovada, o clique pode preparar uma compra REAL na próxima formação. O clique por si só não compra.

**Correção e aceite.** Propagar o modo para a tabela, alinhar texto visível e acessível e sinalizar sequências inelegíveis. Testar PAPEL, REAL, troca pendente e retorno ao PAPEL. Uma ação rotulada como PAPEL jamais deve armar uma ordem REAL.

## P1 — Corrigir antes da homologação operacional

| ID | Evidência e impacto | Correção e teste de aceite |
|---|---|---|
| R06 | **Inspeção.** Ao desmontar a página, o [executor](../../src/app/services/patternLab/realExecutor.ts#L166) chama a persistência geral, mas retorna em `detached` antes de atualizar o laboratório. O stop pode ignorar a perda. | Persistir contratos pendentes e reconciliar por conta e contrato fora do ciclo de vida da página. Sair durante a compra, liquidar, voltar e verificar log, PnL e stop uma única vez. Cobrir também recarga e evento tardio. |
| R07 | **Inspeção.** No [timeout do clássico](../../src/app/hooks/useBearBot2.ts#L60), se uma perna já liquidou, sobra apenas uma no mapa. O [motor](../../src/app/services/BearBot2Engine.ts#L1586) descarta a agregação parcial. Com +US$ 0,90 antes e −US$ 1 depois, o fluxo tardio contabiliza −US$ 1 e perde o líquido de −US$ 0,10. O preâmbulo do DOCX pede preservar o Combo. | Isolar a mudança do clássico ou preservar o acumulado das duas pernas no timeout. Testar ambas as ordens de chegada, duas tardias, abertura parcial e duplicatas. Esperar um resultado líquido, um passo de gale e uma persistência por contrato. |
| R08 | **Inspeção.** A [trava](../../src/app/services/tradingLock.ts#L38) lê e grava separadamente, aceita falha de armazenamento e o [hook](../../src/app/hooks/useLabRealExecution.ts#L127) ignora o retorno da aquisição. Duas abas podem disputar a exclusividade. | Exigir aquisição exclusiva confirmada antes do REAL e validar a posse antes de cada envio. Bloquear novas compras se a posse for perdida. Testar duas abas simultâneas, clássico × laboratório, expiração, aba suspensa e armazenamento indisponível. |
| R09 | **Inspeção.** O [ledger](../../src/app/services/patternLab/ledger.ts#L76) calcula o dia e o dia por contrato usando apenas os últimos 2.000 registros. Os totais cumulativos não corrigem esses resumos. Elevei a prioridade pela dependência do stop. | Persistir acumuladores diários por conta, modo e par de mercado e contrato. Testar 2.001 liquidações no dia, recarga e meia-noite local. Conferir o primeiro resultado mesmo depois de sair da lista visível. |
| R10 | **Inspeção.** O [executor](../../src/app/services/patternLab/realExecutor.ts#L177) devolve payout nulo no LOSS e omite a base. O [operador](../../src/app/services/patternLab/decision.ts#L377) usa o stake efetivo como base também no [resultado tardio](../../src/app/services/patternLab/decision.ts#L416). Isso afeta log, CSV e resultado normalizado. Item 18. | Manter o payout cotado na abertura separado do retorno efetivo e usar a base congelada da pendência. Com base US$ 1 e gale US$ 2,10, conferir os dois valores e a cotação no log e CSV para WIN, LOSS e resultado tardio. |
| R11 | **Inspeção.** O [seletor de execução](../../src/app/%28withSidebar%29/laboratorio-wl/components/ExecPanel.tsx#L119) permite alternar automático e manual durante o ciclo. O [motor](../../src/app/services/patternLab/PatternLabEngine.ts#L156) aplica a mudança imediatamente. A pausa obrigatória do automático vira aviso no manual. Itens 13 e 15. | Bloquear ou adiar essa mudança também no motor. Durante a pausa de um gale automático, solicitar manual e repetir o padrão. Nenhuma entrada deve contornar a pausa. |

## P2 — Conformidade, clareza e manutenção

| ID | Achado | Recomendação e aceite |
|---|---|---|
| R12 | **Inspeção.** A [limpeza](../../src/app/services/patternLab/PatternLabEngine.ts#L477) preserva a última análise em `digitViews`. Alterações de parâmetros também podem aguardar o próximo tick. | Invalidar a apresentação e agendar o recálculo na carga, limpeza e mudança relevante. Sem ticks novos, conferir que os dados antigos desaparecem e que uma resposta atrasada do worker não os restaura. |
| R13 | **Inspeção.** A [página](../../src/app/%28withSidebar%29/laboratorio-wl/LaboratorioWL.tsx#L14) ativa o [feed](../../src/app/hooks/useLabMarketFeed.ts#L32) mesmo com `labOn` desligado. A página solicita os sete mercados quando conectada. O runtime de análise permanece desligado. Item 19. | Condicionar as assinaturas à ativação. Verificar zero novas assinaturas com a chave desligada e preservar as compartilhadas com outros módulos ao sair. |
| R14 | **Decisão.** O item 13 pede a maior margem entre volatilidades no mesmo tick. O [motor](../../src/app/services/patternLab/PatternLabEngine.ts#L846) escolhe por mensagem de um símbolo. Se “mesmo tick” significar o mesmo epoch, a primeira mensagem pode vencer mesmo com margem menor. | Definir a unidade de disputa. Se for epoch, agrupar sinais com prazo compatível com o envio e testar dois símbolos na ordem inversa. Se for evento, registrar essa interpretação no guia e nos testes. |
| R15 | **Decisão.** O item 12 admite confirmação de W/L manual sem prova. Os itens 5.3 e 5.4 vedam pular a prova dos gerados e liberar um fixado abaixo do empate pelo cadeado. A [seleção](../../src/app/services/patternLab/PatternLabEngine.ts#L343) permite confirmar W/L sem distinguir origem ou suspensão. | Especificar a precedência quando o mesmo padrão é manual e gerado. Recomendo restringir a exceção aos manuais elegíveis e testar gerado em prova, fixado em queda, suspenso e manual puro. A confirmação nunca deve promover o status. |
| R16 | **Inspeção.** A [janela](../../src/app/services/patternLab/labViews.ts#L247) usa taxa natural medida. Os [validados](../../src/app/services/patternLab/ranking.ts#L125) e o filtro automático usam a teórica. O item 7 descreve vantagem sobre a medida. | Identificar a base em cada coluna e filtro. Testar uma janela cuja taxa medida difira da teórica e conferir se o usuário consegue reproduzir o filtro. Preservar o cálculo teórico de custo do item 9B. |
| R17 | **Inspeção.** Comentários de [RealBridge](../../src/app/services/patternLab/PatternLabEngine.ts#L42) e do [operador](../../src/app/services/patternLab/decision.ts#L141) atribuem ao clássico responsabilidades já migradas. | Atualizar comentários, guia e referências a decisões substituídas. Conferir quem compra, calcula gale, aplica stops e registra o resultado em cada modo. |
| R18 | **Inspeção.** A branch altera [dependências e scripts](../../package.json), [configuração do Next](../../next.config.mjs), arquivos auxiliares e retira do versionamento o banco local `prisma/dev.db`. | Separar ou justificar mudanças globais no PR. Validar instalação limpa, geração do Prisma, inicialização em banco descartável, build e demais robôs. Preservar dados locais já existentes. |

## Comparação com o DOCX original

A tabela identifica a implementação encontrada e os pontos que ainda exigem verificação. A presença de código e testes não equivale a homologação em produção.

| Itens do cliente | Implementação e avaliação |
|---|---|
| Preâmbulo e 0 — isolamento | Núcleo separado em [patternLab](../../src/app/services/patternLab) e [digitLab](../../src/app/services/digitLab). A branch também modifica o clássico, inclusive Combo. Revisar R07, R13 e R18. |
| 1 a 3 — contratos, fita e tamanho | [Contratos](../../src/app/services/patternLab/contracts.ts) e [matemática](../../src/app/services/patternLab/patternMath.ts) tratam Over, Under, Differ e padrões W/L de 4 a 8. As sequências numéricas de três dígitos pertencem à extensão posterior. |
| 4 — histórico e buffers | [Carga paginada](../../src/app/services/patternLab/historyLoader.ts) e [IndexedDB](../../src/app/services/patternLab/tickStore.ts) com alternativa em memória. Verificar aviso de perda de persistência, recarga e lacunas em navegador. |
| 5 e 6 — descoberta, corte, prova e reavaliação | [Descoberta](../../src/app/services/patternLab/discovery.ts), [validação sombra](../../src/app/services/patternLab/validation.ts) e [ciclo de vida](../../src/app/services/patternLab/lifecycle.ts) separam a amostra, usam BH, SPRT e janela móvel. Aplicar R02 e esclarecer R15. |
| 7 e 8 — métricas e RNG | [Métricas](../../src/app/services/patternLab/labViews.ts) e [saúde do RNG](../../src/app/services/patternLab/rngHealth.ts) incluem Wilson, expectativa, frequências, qui-quadrado e autocorrelação. Ver R16. |
| 9 e 9B — controle e custo | [Controle](../../src/app/services/patternLab/control.ts) e [custo](../../src/app/services/patternLab/cost.ts) implementados. O comparativo considera o papel operado, que pode incluir padrões em prova e manuais. Manter esse universo explícito na tela. |
| 10 e 11 — ranking e tela | [Ranking](../../src/app/services/patternLab/ranking.ts), cards, abas e indicadores de modo. Corrigir R05 e verificar R12 e R16. |
| 12 a 15 — seleção, operação, confirmação e pausa | [Decisão](../../src/app/services/patternLab/decision.ts), [automático](../../src/app/services/patternLab/autoSelect.ts) e [pausas](../../src/app/services/patternLab/pause.ts) presentes. R01 a R05, R08, R11, R14 e R15 afetam o cumprimento dessas regras. |
| 16 a 18 — resultados, suspensão, importação e log | [Livro de padrões](../../src/app/services/patternLab/lifecycle.ts) e [ledger](../../src/app/services/patternLab/ledger.ts) separam resultados e controlam a reativação. Manter teste de importação com corte novo e SPRT zerado. Resolver R03, R06, R09 e R10. |
| 19 — fases e chave geral | A entrega segue as quatro fases no histórico. Refazer os testes por fase após as correções, incluindo o clássico com o laboratório desligado. Ver R07 e R13. |

### Mudanças documentadas depois do pedido inicial

- **BH.** O item 6 descreve aproximação normal. A decisão D15 registra aprovação do cliente em 30/11/2026 para usar a cauda binomial exata. Preservar a alteração e os testes com contratos de baixa taxa natural.
- **Prova e controle.** D33 usa a validação sombra para evitar duplicar disparos na janela móvel. D40 e D41 comparam o controle com os pares e a frequência do papel operacional. D5 exclui operações simultâneas desta entrega.
- **Módulo próprio.** O plano de 10/12 separa a página, o executor e os parâmetros do laboratório. Isso substitui partes da integração inicial com o clássico. A separação aumenta a importância da trava entre abas e da reconciliação de liquidações.
- **Loss virtual e Dígitos.** São extensões posteriores. A fase 2 de Dígitos exige aprovação e margem positiva no REAL, inclusive manual. A exceção de W/L manual não se estende a essa família.

## Validação e ordem proposta para o PR

Na revisão de `09bcb40`, `npm test -- --maxWorkers=4` passou em 153 arquivos e 1.836 testes. O lint retornou 24 avisos e zero erros. O TypeScript do código-fonte passou com configuração temporária limitada a `src` e `next-env.d.ts`. A execução padrão falhou em `.next/dev/types/validator.ts` a partir da linha 40. A causa desse erro gerado não foi atribuída à branch. Os ensaios adicionais de R01 a R03 foram executados fora da suíte e precisam virar testes permanentes.

1. **Execução e interface.** Resolver R01, R02, R04, R05, R08 e R11 com relógio controlado e contagem de compras enviadas.
2. **Persistência e liquidação.** Resolver R03, R06, R09 e R10. Testar duas abas, recarga, duplicidade, virada do dia e migração de snapshots. Tratar R07 em alteração isolada do clássico.
3. **Conformidade.** Resolver R12 a R18, documentar as decisões de produto e atualizar os testes de interface e arquitetura.
4. **Homologação.** Repetir suíte, lint, geração de tipos e build em ambiente limpo. Testar os dois modos e os dois módulos em navegador, usando apenas conta virtual da Deriv para verificar a integração. Confirmar ausência de compras em PAPEL e conferir cada contrato contra log, CSV, resumo diário e persistência.

### Planos de execução

| Plano | Achados |
|---|---|
| [Execução REAL](../exec-plans/completed/2026-12-15-lab-execucao-real.md) | R01, R02, R04, R05, R08, R11 |
| [Persistência e liquidação](../exec-plans/completed/2026-12-15-lab-persistencia-real.md) | R03, R06, R09, R10 |
| [Combo no timeout](../exec-plans/completed/2026-12-15-classico-combo-timeout.md) (clássico, isolado) | R07 |
| [Conformidade e homologação](../exec-plans/active/2026-12-15-lab-conformidade-homologacao.md) | R12 a R18 e os gates manuais |

**Conferência de 2026-12-15, ao escrever os planos.** R01, R02, R03, R07, R09, R10, R11 e R12 foram reproduzidos em teste; os demais, conferidos no código. Três achados novos entraram nos planos:

- **R01.** `switchAccount` troca o socket antes de avisar a tela, e `send` enfileira a compra: uma ordem confirmada para uma conta pode sair em outra. Na reconexão o token vem do `localStorage`, que outra aba pode ter mudado.
- **R12.** Uma resposta do worker que chega durante o LIMPAR repõe a análise apagada.
- **Log do REAL.** O hook lê campos do contrato que a API Options removeu (`*_display_value`, `underlying`), então os dígitos de entrada e saída ficam vazios.

**Limites da revisão.** Não houve compra na Deriv, homologação em navegador com duas abas reais ou build de produção nesta revisão. As recomendações permanecem abertas. Este documento não altera o comportamento do software.

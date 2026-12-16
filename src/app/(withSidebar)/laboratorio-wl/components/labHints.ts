/** Textos dos botões "?" do laboratório. Evite repetir aqui os rótulos de seção (aparecem como texto na tela). */
export const LAB_HINTS = {
  amostra:
    'Dentro da amostra: o padrão foi achado olhando um trecho que já aconteceu, então pode ser sorte. '
    + 'Fora da amostra: o padrão é testado só em ticks que chegaram DEPOIS de ele ser descoberto. Só isso prova vantagem.',
  janela:
    'Quantidade de dígitos recentes usada para calcular fita e métricas. Mudar recalcula na hora.',
  taxaNatural:
    'Quanto o contrato ganhou na janela (W ÷ total). Com gerador justo, tende à probabilidade teórica.',
  payout:
    'Lucro por $1 apostado, lido da proposta da Deriv agora. Sem conta conectada não há payout.',
  empate:
    'Ponto de empate = 1 ÷ (1 + payout). Abaixo dessa assertividade, a longo prazo, o contrato dá prejuízo.',
  fita:
    'Últimos 60 resultados do contrato: W = ganhou, L = perdeu. Mais recente à direita.',
  formando:
    'O fim da fita já tem o começo do padrão: falta 1 resultado para ele se completar.',
  ocorrencias:
    'Vezes que o padrão apareceu e foi seguido de uma entrada. Ocorrências que se sobrepõem contam 1.',
  bruta:
    'Acertos ÷ ocorrências, sem desconto de incerteza. Com poucas ocorrências engana.',
  segura:
    'Limite inferior de Wilson (95%): a assertividade que o padrão provavelmente supera. É a base da margem.',
  vantagem:
    'Assertividade bruta na janela menos a taxa natural MEDIDA na mesma janela (a do topo do card), em pontos percentuais.',
  vantagemTeorica:
    'Assertividade fora da amostra menos a taxa TEÓRICA do contrato (Over 1 = 80%), em pontos percentuais. É a base do filtro "Vantagem mínima" do automático.',
  margem:
    'Segura menos o ponto de empate. Aqui é uma estimativa feita no passado e não prova nada.',
  expectativa:
    'Ganho esperado por $1 apostado usando a assertividade segura: segura × payout − (1 − segura).',
  lossMax:
    'Maior sequência de losses seguidos que o padrão teve nas suas entradas.',
  estouros:
    'Vezes que a sequência de losses passou do ciclo de gale configurado (gales + entrada inicial).',
  entradas:
    'Estimativa de quantas entradas seriam precisas para provar a vantagem atual. "Não comprovável" = a assertividade não passa do empate.',
  prova:
    'Prova SPRT fora da amostra: LLR acumulado / entradas de validação. Aprova quando o LLR passa do limite superior com as entradas mínimas; reprova no inferior. "—" = padrão fora do livro (só janela).',
  frequencia:
    'Participação de cada dígito no histórico longo. Com RNG justo cada um fica perto de 10%.',
  quiquadrado:
    'Compara as frequências observadas dos dígitos com as esperadas. p muito pequeno indica distribuição fora do normal.',
  autocorrelacao:
    'Mede se o resultado de um tick influencia o seguinte (lag 1). Perto de zero = tick independente do anterior.',
  selo:
    'Desvio detectado = p < 0,01 em algum teste. Com 7 volatilidades, ~1 falso alarme a cada 100 cards é esperado.',
  status: 'Situação do padrão no ciclo de validação (candidato, em prova, aprovado…). Padrões só da janela ainda não entraram na validação fora da amostra: aparecem com “—”.',
  custo: 'Quanto a casa cobra, em média, por $1 apostado neste contrato (taxa teórica × payout − perda). Vale para qualquer padrão do contrato; sem payout aparece “—”.',
  resultadoReal: 'Entradas e lucro deste padrão no REAL. “—” = ainda não operado no real.',
  resultadoPapel: 'Entradas e lucro deste padrão no papel operacional (cumulativo, desde o último ZERAR PAPEL). “—” = ainda não operado.',

  sequenciaDigito:
    'Sequência de 3 dígitos crus. A entrada sai no tick em que os 3 últimos dígitos formam a sequência; o resultado vem do tick seguinte. '
    + 'O gale espera a sequência se formar de novo (cerca de uma vez a cada 1.000 ticks).',
  lucroPeriodos:
    'Lucro simulado (stake base $1, gale do laboratório) em cada terço do histórico: Descoberta, Seleção e Validação. '
    + 'Só entra no livro quem tem lucro nos três. Ainda é dentro da amostra: quem decide é a validação depois do corte.',
  cotaDigitos:
    'Máximo de padrões de dígito ativos no livro (candidato, em prova, aprovado, em queda). Com a cota cheia, nenhuma sequência nova entra.',
} as const;

export type LabHintKey = keyof typeof LAB_HINTS;

# Bear Bot Differ — fundamentação matemática (`BearDifferMath.ts`)

Seção 3 do [README](README.md): funções estatísticas puras usadas pelo motor (log-gamma, gamma incompleta, χ², normal, binomial, Benjamini-Hochberg, Kelly, Monte Carlo de ruína e teste de deriva).

---

## 3. Fundamentação Matemática e Algoritmos Estatísticos (`BearDifferMath.ts`)

A biblioteca [`BearDifferMath.ts`](../../src/app/services/BearDifferMath.ts) encapsula formulações estatísticas rigorosas implementadas em TypeScript puro, sem bibliotecas externas:

### 3.1. Aproximação Log-Gamma de Lanczos (`lgamma`)
Para computar valores fatoriais e funções gama contínuas para números reais elevados sem overflow:
$$\ln \Gamma(z) \approx \frac{1}{2} \ln(2\pi) + \left(z - \frac{1}{2}\right)\ln(t) - t + \sum_{k=1}^{6} \frac{c_k}{z + k - 1}$$
Onde $t = z + 5.5$ e $c_k$ são os coeficientes de Lanczos com precisão de máquina.

### 3.2. Função Gamma Incompleta Regularizada (`gammaP`)
Calcula a integral de probabilidade acumulada da distribuição Gamma via expansão em série de Taylor:
$$P(a, x) = \frac{\gamma(a, x)}{\Gamma(a)} = \frac{e^{-x} x^a}{\Gamma(a)} \sum_{n=0}^{\infty} \frac{x^n}{\prod_{m=0}^{n} (a + m)}$$

### 3.3. Distribuição Qui-Quadrado (`chiP`)
Avalia a significância estatística de aderência entre as frequências observadas $O_i$ e as esperadas $E_i$ dos dígitos $0$ a $9$:
$$\chi^2 = \sum_{i=0}^{9} \frac{(O_i - E_i)^2}{E_i}$$
O valor $p$ para $k = 9$ graus de liberdade é derivado analiticamente:
$$p = 1 - P\left(\frac{k}{2}, \frac{\chi^2}{2}\right)$$

### 3.4. Função de Distribuição Acumulada Normal e Erro Complementar (`zP`, `erfc`)
A probabilidade acumulada de uma variável aleatória normal padrão $Z$ é computada via aproximação de Abramowitz & Stegun da função erro complementar $\text{erfc}(x)$:
$$\Phi(z) = 1 - \frac{1}{2}\text{erfc}\left(\frac{z}{\sqrt{2}}\right)$$

### 3.5. Probabilidade Binomial Acumulada (`binomP`)
Calcula a probabilidade exata da cauda superior de obter $\ge k$ sucessos em $n$ ensaios de Bernoulli com probabilidade de sucesso $p = 0.9$ (probabilidade teórica de acerto no Differ):
$$P(X \ge k) = \sum_{j=k}^{n} \binom{n}{j} p^j (1-p)^{n-j}$$

### 3.6. Controle de Taxa de Falsas Descobertas de Benjamini-Hochberg (`benjaminiHochberg`)
Ao avaliar simultaneamente 17 lógicas em competição, o teste de hipótese clássico gera uma proliferação de falsos positivos (descobertas espúrias). O procedimento BH ordena os $m$ $p$-valores em ordem crescente $p_{(1)} \le p_{(2)} \le \dots \le p_{(m)}$ e encontra o maior índice $k$ tal que:
$$p_{(k)} \le \frac{k}{m} q$$
Todas as lógicas com $p_{(i)} \le p_{(k)}$ são consideradas estatisticamente válidas sob a taxa controlada $q = 0.10$.

### 3.7. Critério de Kelly Fracionário (`calculateKelly`)
Determina o percentual ótimo do capital $f^*$ a ser alocado em cada operação:
$$f^* = \frac{b \cdot p - q}{b} = \frac{b \cdot p - (1 - p)}{b}$$
Onde:
- $p$ = probabilidade empírica de acerto (ex: $0.92$).
- $b$ = proporção de lucro sobre o risco ($\approx 0.095$ para contratos Differ).
- O módulo calcula automaticamente **Half-Kelly** ($f^* / 2$) e **Quarter-Kelly** ($f^* / 4$) para mitigar a volatilidade da curva de capital.

### 3.8. Simulação de Ruína de Monte Carlo (`simulateMonteCarloRuin`)
Executa $N$ trajetórias sintéticas de $M$ operações baseadas no payoff e assertividade histórica, calculando:
- Probabilidade de atingir Drawdown $\ge 25\%$;
- Probabilidade de atingir Drawdown $\ge 50\%$;
- Probabilidade de Ruína Total ($100\%$ do capital inicial).

### 3.9. Teste de Estabilidade de Regime (`driftTest`)
Compara a distribuição dos dígitos da primeira metade da amostra contra a segunda metade via distância estatística, identificando quebras estruturais no gerador pseudo-aleatório de ticks da corretora.

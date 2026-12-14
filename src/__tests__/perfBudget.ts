// Limite de tempo para asserções de desempenho. Estrito só com `LAB_PERF=1` (arquivo rodado sozinho):
// na suíte inteira os workers do vitest disputam CPU e o tempo varia muito, então vale 10x o limite.
// Folgado, ainda pega regressão grossa (laço quadrático, recálculo a cada tick).
export const perfMs = (strict: number): number => (process.env.LAB_PERF ? strict : strict * 10);

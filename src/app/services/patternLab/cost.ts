import { theoreticalP } from './contracts';
import { breakEven } from './patternMath';
import { divergesFromTheoretical } from './rngHealth';

/** Ranking de menor custo (9B): quanto a casa cobra por $1 em cada volatilidade × contrato. */

export interface CostInput {
  sym: string;
  key: string;
  /** Lucro por $1 da proposal; null = indisponível. */
  payout: number | null;
  /** Taxa de W medida no histórico longo; null = sem amostra. */
  measured: number | null;
  /** Tamanho da amostra da taxa medida. */
  n: number;
}

export interface CostRow {
  sym: string;
  key: string;
  theoretical: number;
  measured: number | null;
  n: number;
  payout: number | null;
  breakEven: number | null;
  /** Esperança por $1 apostado com a taxa teórica: p·payout − (1−p). Negativa = a casa cobra. */
  costPer1: number | null;
  /** (empate − p) em pontos percentuais: quanto a casa tira da taxa necessária. */
  houseMarginPts: number | null;
  /** Esperança de um ciclo inteiro de gale, com stake base $1. */
  galeCycleCost: number | null;
  /** A taxa medida sai do IC de 99% da teórica (sinal de RNG enviesado, ou falso alarme). */
  diverges: boolean;
}

export interface CostConfig { maxGales: number; galeMult: number }

export interface CostTableRow extends CostRow {
  /** Um dos 3 de menor custo (só linhas com payout). */
  top3: boolean;
}

export function costRow(input: CostInput, cfg: CostConfig): CostRow {
  const p = theoreticalP(input.key);
  const be = breakEven(input.payout);
  const payout = be === null ? null : input.payout;
  const costPer1 = payout === null ? null : p * payout - (1 - p);
  let galeCycleCost: number | null = null;
  if (costPer1 !== null) {
    let sum = 0;
    for (let k = 0; k <= cfg.maxGales; k++) sum += Math.pow(cfg.galeMult * (1 - p), k);
    galeCycleCost = costPer1 * sum;
  }
  return {
    sym: input.sym, key: input.key, theoretical: p,
    measured: input.measured, n: input.n, payout,
    breakEven: be,
    costPer1,
    houseMarginPts: be === null ? null : (be - p) * 100,
    galeCycleCost,
    diverges: input.measured !== null && input.n > 0 && divergesFromTheoretical(input.measured, p, input.n),
  };
}

/** Arredonda para matar ruído de ponto flutuante antes de comparar |custo|. */
const mag = (c: number) => Math.round(Math.abs(c) * 1e9) / 1e9;

/** Ordem crescente de |custo|; sem payout vai para o fim; empate desfeito por sym e contrato. */
export function buildCostTable(inputs: CostInput[], cfg: CostConfig): CostTableRow[] {
  const rows = inputs.map(i => costRow(i, cfg));
  rows.sort((a, b) => {
    if (a.costPer1 === null || b.costPer1 === null) {
      if (a.costPer1 === b.costPer1) return a.sym.localeCompare(b.sym) || a.key.localeCompare(b.key);
      return a.costPer1 === null ? 1 : -1;
    }
    const d = mag(a.costPer1) - mag(b.costPer1);
    if (d !== 0) return d;
    return a.sym.localeCompare(b.sym) || a.key.localeCompare(b.key);
  });
  let withCost = 0;
  return rows.map(r => ({ ...r, top3: r.costPer1 !== null && ++withCost <= 3 }));
}

/** "−4,0¢" / "+2,0¢" / "—". */
export function formatCents(costPer1: number | null): string {
  if (costPer1 === null || !Number.isFinite(costPer1)) return '—';
  const cents = Math.round(costPer1 * 1000) / 10;
  const abs = Math.abs(cents).toFixed(1).replace('.', ',');
  if (cents === 0) return `${abs}¢`;
  return `${cents < 0 ? '−' : '+'}${abs}¢`;
}

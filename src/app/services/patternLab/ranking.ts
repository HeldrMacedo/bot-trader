import { costRow } from './cost';
import type { SymView } from './PatternLabEngine';
import type { LabStatus, PatternOrigin, ScoredStats } from './types';

/** Linha do ranking (exploratório ou validado) de uma volatilidade. */
export interface RankedRow {
  sym: string;
  key: string;
  pattern: string;
  origins: PatternOrigin[];
  /** null = padrão da janela, sem ciclo de vida (a Fase 3 preenche). */
  status: LabStatus | null;
  stats: ScoredStats;
  forming: boolean;
  /** Entradas de validação fora da amostra (0 enquanto não existe validação). */
  validationEntries: number;
  /** Custo por $1 do contrato com a taxa teórica; null sem payout. */
  costPer1: number | null;
}

const ORIGIN_ORDER: PatternOrigin[] = ['janela', 'gerado', 'manual'];

/** Une origens sem duplicar, sempre em ordem fixa (janela, gerado, manual). */
export function mergeOrigins(a: PatternOrigin[], b: PatternOrigin[]): PatternOrigin[] {
  const set = new Set([...a, ...b]);
  return ORIGIN_ORDER.filter(o => set.has(o));
}

type Rankable = Pick<RankedRow, 'stats' | 'pattern'> & Partial<Pick<RankedRow, 'sym' | 'key' | 'costPer1' | 'validationEntries'>>;

const absOrNull = (v: number | null | undefined): number | null => (v === null || v === undefined ? null : Math.abs(v));

/** nulls por último; senão a ordem natural informada. */
function nullsLast(a: number | null, b: number | null, dir: 1 | -1): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return dir * (a - b);
}

/**
 * Ordem da spec: margem ↓, vantagem ↓, estouros ↑, loss máx. ↑, tamanho ↓ (mais longo primeiro),
 * |custo/$1| ↑, entradas de validação ↓. O resto desempata por sym, contrato e padrão (estável).
 */
export function compareRanked(a: Rankable, b: Rankable): number {
  let d = nullsLast(a.stats.margin, b.stats.margin, -1);
  if (d) return d;
  d = b.stats.advantagePts - a.stats.advantagePts;
  if (d) return d;
  d = a.stats.galeBusts - b.stats.galeBusts;
  if (d) return d;
  d = a.stats.maxLossStreak - b.stats.maxLossStreak;
  if (d) return d;
  d = b.pattern.length - a.pattern.length;
  if (d) return d;
  d = nullsLast(absOrNull(a.costPer1), absOrNull(b.costPer1), 1);
  if (Math.abs(d) > 1e-9) return d;
  d = (b.validationEntries ?? 0) - (a.validationEntries ?? 0);
  if (d) return d;
  return (a.sym ?? '').localeCompare(b.sym ?? '') || (a.key ?? '').localeCompare(b.key ?? '') || a.pattern.localeCompare(b.pattern);
}

export interface RankingOptions {
  topN: number;
  /** null = todos os contratos. */
  contractFilter: string | null;
  maxGales: number;
  galeMult: number;
}

export interface SymRanking {
  /** Aprovados fora da amostra. Vazio até a Fase 3. */
  validated: RankedRow[];
  /** Ranking da janela (e padrões manuais): margem ESTIMADA, não validada. */
  exploratory: RankedRow[];
}

export function buildSymRanking(view: SymView, opts: RankingOptions): SymRanking {
  const costByKey = new Map<string, number | null>();
  for (const c of view.contracts) {
    costByKey.set(c.key, costRow({ sym: view.sym, key: c.key, payout: c.payout, measured: null, n: 0 }, opts).costPer1);
  }
  const rows: RankedRow[] = view.windowPatterns
    .filter(r => opts.contractFilter === null || r.key === opts.contractFilter)
    .map(r => ({
      sym: view.sym, key: r.key, pattern: r.pattern, origins: r.origins, status: null,
      stats: r.stats, forming: r.forming, validationEntries: 0,
      costPer1: costByKey.get(r.key) ?? null,
    }));
  rows.sort(compareRanked);
  return { validated: [], exploratory: rows.slice(0, opts.topN) };
}

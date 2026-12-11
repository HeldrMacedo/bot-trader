import { costRow } from './cost';
import { theoreticalP } from './contracts';
import { validationStreaks } from './lifecycle';
import { patternFamily } from './patternKind';
import type { GeneratedPatternView, SymView } from './PatternLabEngine';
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
  /** Prova SPRT do padrão no livro (LLR, limites e entradas); null fora do livro. */
  proof?: { llr: number; A: number; B: number; entries: number } | null;
}

const ORIGIN_ORDER: PatternOrigin[] = ['janela', 'gerado', 'manual', 'digitos'];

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
  /** Aprovados fora da amostra (item 10A): margem e métricas VALIDADAS. */
  validated: RankedRow[];
  /** Janela + candidatos gerados + manuais (item 10B): margem ESTIMADA, não validada. */
  exploratory: RankedRow[];
}

/**
 * Ranking de uma volatilidade. `book` são os padrões do livro (aba Gerados): os APROVADOS desta
 * volatilidade formam a seção Validados, e toda linha que está no livro leva a prova SPRT.
 */
export function buildSymRanking(view: SymView, opts: RankingOptions, book: GeneratedPatternView[] = []): SymRanking {
  const costByKey = new Map<string, number | null>();
  for (const c of view.contracts) {
    costByKey.set(c.key, costRow({ sym: view.sym, key: c.key, payout: c.payout, measured: null, n: 0 }, opts).costPer1);
  }
  const inFilter = (key: string) => opts.contractFilter === null || key === opts.contractFilter;
  // padrões de dígito têm a própria tabela no modo Dígitos (spec dígitos 6)
  const mine = book.filter(g => g.sym === view.sym && costByKey.has(g.key) && patternFamily(g.pattern) === 'wl');
  const byId = new Map(mine.map(g => [`${g.key}|${g.pattern}`, g]));

  const rows: RankedRow[] = view.windowPatterns
    .filter(r => inFilter(r.key))
    .map(r => {
      const g = byId.get(`${r.key}|${r.pattern}`);
      return {
        sym: view.sym, key: r.key, pattern: r.pattern, origins: r.origins, status: g?.status ?? null,
        stats: r.stats, forming: r.forming, validationEntries: g?.validation.entries ?? 0,
        costPer1: costByKey.get(r.key) ?? null, proof: g ? g.sprt : null,
      };
    });
  rows.sort(compareRanked);

  const forming = new Set(view.formingBook ?? []);
  const validated: RankedRow[] = mine
    .filter(g => g.status === 'aprovado' && inFilter(g.key))
    .map(g => validatedRow(view, g, costByKey.get(g.key) ?? null, forming.has(`${g.key}|${g.pattern}`)));
  validated.sort(compareRanked);
  return { validated: validated.slice(0, opts.topN), exploratory: rows.slice(0, opts.topN) };
}

/** Linha de um APROVADO com as métricas FORA da amostra (validação sombra), não as da janela. */
function validatedRow(view: SymView, g: GeneratedPatternView, costPer1: number | null, forming: boolean): RankedRow {
  const c = view.contracts.find(x => x.key === g.key);
  const v = g.validation;
  const streak = validationStreaks(v);
  return {
    sym: view.sym, key: g.key, pattern: g.pattern, origins: [g.origin], status: g.status,
    stats: {
      occurrences: v.entries, wins: v.wins, losses: v.losses, rawAccuracy: g.validatedAccuracy ?? 0,
      maxLossStreak: streak.max, minLossStreak: streak.min, avgLossStreak: streak.avg,
      galeBusts: v.busts, wilson: g.validatedWilson ?? 0, naturalRate: theoreticalP(g.key), // teórica: a mesma base da vantagem (dívida 43)
      advantagePts: g.validatedAccuracy === null ? 0 : (g.validatedAccuracy - theoreticalP(g.key)) * 100,
      breakEven: c?.breakEven ?? null, margin: g.validatedMargin, expectationPer1: g.validatedExpectation, requiredEntries: null,
    },
    forming, validationEntries: v.entries, costPer1, proof: g.sprt,
  };
}

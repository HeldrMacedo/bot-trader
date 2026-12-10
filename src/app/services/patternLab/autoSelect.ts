import type { LabMode, LabStatus } from './types';

/**
 * Escolha da entrada do automático (item 13, D13, D48). Puro: recebe os candidatos já montados
 * pelo engine do laboratório e devolve no máximo um. REAL só aceita APROVADO com margem validada
 * positiva (regra fixa, sem toggle); PAPEL aceita também EM PROVA.
 */

export interface AutoCandidate {
  id: string;
  sym: string;
  key: string;
  pattern: string;
  status: LabStatus;
  /** Margem VALIDADA (Wilson fora da amostra − empate); null sem entradas ou sem payout. */
  validatedMargin: number | null;
  /** Assertividade validada − taxa natural do contrato, em pontos. */
  advantagePts: number;
  busts: number;
  maxLossStreak: number;
  costPer1: number | null;
  payout: number | null;
}

export interface SelectOpts {
  mode: LabMode;
  /** Top N de cada volatilidade (por margem validada). */
  top: 1 | 3;
  minAdvantagePts: number;
  maxBusts: number;
  maxLossStreak: number;
  onlyContract: string | null;
  /** Pares `sym|contrato` entre os N de menor custo; null = sem filtro. */
  lowestCostPairs: Set<string> | null;
  preferLowestCost: boolean;
  isPaused(sym: string): boolean;
}

/** Diferença de margem abaixo da qual dois candidatos contam como empate (1 ponto). */
const TIE = 0.01;

export function eligibleForAuto(c: AutoCandidate, mode: LabMode): boolean {
  if (c.payout === null || !Number.isFinite(c.payout) || c.payout <= 0) return false;
  if (mode === 'REAL') return c.status === 'aprovado' && c.validatedMargin !== null && c.validatedMargin > 0;
  return c.status === 'aprovado' || c.status === 'em_prova';
}

const score = (c: AutoCandidate) => c.validatedMargin ?? -Infinity;

/**
 * `all` = todos os candidatos conhecidos (base do Top N por volatilidade); `triggeredIds` = os que
 * dispararam neste tick. Devolve o escolhido ou null.
 */
export function selectEntry(all: AutoCandidate[], triggeredIds: string[], o: SelectOpts): AutoCandidate | null {
  if (!triggeredIds.length) return null;
  const pass = (c: AutoCandidate) =>
    eligibleForAuto(c, o.mode)
    && c.advantagePts >= o.minAdvantagePts
    && c.busts <= o.maxBusts
    && c.maxLossStreak <= o.maxLossStreak
    && (o.onlyContract === null || c.key === o.onlyContract)
    && (o.lowestCostPairs === null || o.lowestCostPairs.has(`${c.sym}|${c.key}`))
    && !o.isPaused(c.sym);

  const eligible = all.filter(pass);
  // Top N por volatilidade, pela maior margem validada (desempate estável por id)
  const bySym = new Map<string, AutoCandidate[]>();
  for (const c of eligible) (bySym.get(c.sym) ?? bySym.set(c.sym, []).get(c.sym)!).push(c);
  const allowed = new Set<string>();
  for (const list of bySym.values()) {
    list.sort((x, y) => score(y) - score(x) || x.id.localeCompare(y.id));
    for (const c of list.slice(0, o.top)) allowed.add(c.id);
  }
  const triggered = new Set(triggeredIds);
  const pool = eligible.filter(c => allowed.has(c.id) && triggered.has(c.id));
  if (!pool.length) return null;

  const scored = pool.map(c => ({ c, score: score(c) === -Infinity ? -1e9 : score(c) }));
  // maior score; no empate fica o primeiro (mesma regra do Top Oportunidades do clássico)
  const best = scored.reduce((a, b) => (b.score > a.score ? b : a));
  if (!o.preferLowestCost) return best.c;
  const tied = scored.filter(s => best.score - s.score < TIE);
  tied.sort((x, y) => cost(x.c) - cost(y.c) || y.score - x.score || x.c.id.localeCompare(y.c.id));
  return tied[0].c;
}

/** |custo| crescente; sem custo conhecido vai por último. */
function cost(c: AutoCandidate): number {
  return c.costPer1 === null ? Infinity : Math.abs(c.costPer1);
}

import { outcomeOf } from './contracts';
import { PaperLedger, type LedgerSnapshot } from './ledger';
import type { LabTradeMeta, LabTradeRecord } from './types';

/**
 * Grupo de controle (D10): entradas ALEATÓRIAS na mesma frequência dos padrões, para mostrar
 * quanto "vencer" é só sorte. Sombra: stake virtual de $1, mesmo gale, nunca envia ordem.
 * Lógica pura; o RNG é semeado (mulberry32) e independente por par sym × contrato.
 */

import { mulberry32 } from './stats';

export const CONTROL_BASELINE_RATE = 1 / 16;
export const CONTROL_RATE_WINDOW = 500;

/** Taxa por tick = entradas nos últimos 500 ticks ÷ 500; sem entradas, 1/16. */
export function controlRate(entriesInLast500: number): number {
  if (!(entriesInLast500 > 0)) return CONTROL_BASELINE_RATE;
  return Math.min(1, entriesInLast500 / CONTROL_RATE_WINDOW);
}

export interface ControlParams { galeMult: number; maxGales: number }

export interface ControlTickCtx {
  /** Contratos ativos. */
  keys: string[];
  payoutFor(key: string): number | null;
  rateFor(key: string): number;
  params: ControlParams;
  now: string;
  metaFor(key: string): LabTradeMeta;
}

type SettleCtx = Pick<ControlTickCtx, 'now' | 'params'>;

export interface ControlStats {
  entries: number; wins: number; losses: number; busts: number;
  /** Lucro somado, em $ por $1 de stake base. */
  unitPnl: number;
}

export interface ControlTotals extends ControlStats {
  hitRate: number | null;
  discardedNoPayout: number;
}

interface PairState {
  rng: () => number;
  galeLevel: number;
  /** Parâmetros congelados no início do ciclo, como no papel (D29): senão o gale comparado não é o mesmo. */
  cycle: ControlParams | null;
  pending: { stake: number; payout: number; entryDigit: number; level: number; meta: LabTradeMeta } | null;
  stats: ControlStats;
}

export interface ControlSnapshot {
  pairs: Record<string, { galeLevel: number; cycle?: ControlParams | null; stats: ControlStats }>;
  discarded: number;
  ledger: LedgerSnapshot;
}

const emptyStats = (): ControlStats => ({ entries: 0, wins: 0, losses: 0, busts: 0, unitPnl: 0 });

/** Hash simples e estável de texto para derivar a seed de cada par. */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export class ControlGroup {
  private pairs = new Map<string, PairState>();
  private ledger = new PaperLedger(0, true);
  private discarded = 0;
  /** Pares com entrada aberta (`sym|key`): a entrada de contrato desativado ainda liquida (#17). */
  private open = new Set<string>();

  constructor(private seed: number) {}

  /** Mais novo primeiro. */
  get records(): LabTradeRecord[] { return this.ledger.records; }

  reset(): void {
    this.pairs.clear();
    this.open.clear();
    this.ledger = new PaperLedger(0, true);
    this.discarded = 0;
  }

  onTick(sym: string, digit: number, ctx: ControlTickCtx): void {
    // contrato que saiu dos ativos com entrada aberta: liquida agora e o ciclo do par acaba
    for (const id of this.open) {
      const [s, key] = id.split('|');
      if (s !== sym || ctx.keys.includes(key)) continue;
      const st = this.pairs.get(id)!;
      this.settle(sym, key, st, digit, ctx);
      st.galeLevel = 0;
    }
    for (const key of ctx.keys) {
      const st = this.pair(sym, key);
      if (st.pending) this.settle(sym, key, st, digit, ctx);
      if (st.pending) continue;
      if (st.rng() >= ctx.rateFor(key)) continue;
      const payout = ctx.payoutFor(key);
      if (payout === null || !Number.isFinite(payout) || payout <= 0) { this.discarded++; continue; }
      if (st.galeLevel === 0 || !st.cycle) st.cycle = { ...ctx.params };
      st.pending = {
        stake: +Math.pow(st.cycle.galeMult, st.galeLevel).toFixed(2),
        payout, entryDigit: digit, level: st.galeLevel, meta: ctx.metaFor(key),
      };
      this.open.add(`${sym}|${key}`);
    }
  }

  /**
   * Lacuna no sym: a entrada aberta liquida com o tick que vinha logo depois dela, ou cai sem resultado se ele
   * não é conhecido (`digit` null). Não sorteia entrada nova.
   */
  interrupt(sym: string, digit: number | null, ctx: SettleCtx & Pick<ControlTickCtx, 'keys'>): void {
    for (const id of [...this.open]) {
      const [s, key] = id.split('|');
      if (s !== sym) continue;
      const st = this.pairs.get(id)!;
      if (digit !== null) this.settle(sym, key, st, digit, ctx);
      st.pending = null;
      this.open.delete(id);
      if (!ctx.keys.includes(key)) st.galeLevel = 0; // contrato que saiu dos ativos: o ciclo acaba, como no onTick
    }
  }

  statsFor(sym: string, key: string): ControlStats {
    return { ...(this.pairs.get(`${sym}|${key}`)?.stats ?? emptyStats()) };
  }

  totals(): ControlTotals {
    return this.sum([...this.pairs.values()], this.discarded);
  }

  /** Totais só dos pares `sym|key` pedidos (comparação com os mesmos pares operados em papel). */
  totalsFor(pairIds: string[]): ControlTotals {
    const list = pairIds.map(id => this.pairs.get(id)).filter((p): p is PairState => !!p);
    return this.sum(list, this.discarded);
  }

  /** Estatísticas, nível de gale e registros. A entrada pendente e o RNG não são gravados. */
  snapshot(): ControlSnapshot {
    const pairs: ControlSnapshot['pairs'] = {};
    for (const [id, p] of this.pairs) pairs[id] = { galeLevel: p.galeLevel, cycle: p.cycle && { ...p.cycle }, stats: { ...p.stats } };
    return { pairs, discarded: this.discarded, ledger: this.ledger.snapshot() };
  }

  /** Restaura de um snapshot gravado; par inválido é ignorado. Nunca lança. */
  restore(snap: unknown): void {
    const s = snap as Partial<ControlSnapshot> | null | undefined;
    if (!s || typeof s !== 'object' || !s.pairs || typeof s.pairs !== 'object') return;
    this.reset();
    for (const [id, raw] of Object.entries(s.pairs)) {
      const st = raw?.stats;
      if (!st || ![st.entries, st.wins, st.losses, st.busts, st.unitPnl].every(v => typeof v === 'number' && Number.isFinite(v))) continue;
      const [sym, key] = id.split('|');
      if (!sym || !key) continue;
      const pair = this.pair(sym, key);
      pair.stats = { entries: st.entries, wins: st.wins, losses: st.losses, busts: st.busts, unitPnl: st.unitPnl };
      const lvl = raw.galeLevel;
      pair.galeLevel = typeof lvl === 'number' && Number.isInteger(lvl) && lvl >= 0 ? lvl : 0;
      const c = raw.cycle;
      if (c && Number.isFinite(c.galeMult) && Number.isFinite(c.maxGales)) pair.cycle = { galeMult: c.galeMult, maxGales: c.maxGales };
    }
    if (typeof s.discarded === 'number' && Number.isFinite(s.discarded) && s.discarded >= 0) this.discarded = s.discarded;
    this.ledger.restore(s.ledger);
  }

  private sum(list: PairState[], discarded: number): ControlTotals {
    const t: ControlTotals = { ...emptyStats(), hitRate: null, discardedNoPayout: discarded };
    for (const p of list) {
      t.entries += p.stats.entries; t.wins += p.stats.wins; t.losses += p.stats.losses;
      t.busts += p.stats.busts; t.unitPnl += p.stats.unitPnl;
    }
    t.unitPnl = +t.unitPnl.toFixed(4);
    t.hitRate = t.entries > 0 ? t.wins / t.entries : null;
    return t;
  }

  // ── interno ──

  private pair(sym: string, key: string): PairState {
    const id = `${sym}|${key}`;
    let st = this.pairs.get(id);
    if (!st) {
      st = { rng: mulberry32((this.seed ^ hash(id)) >>> 0), galeLevel: 0, cycle: null, pending: null, stats: emptyStats() };
      this.pairs.set(id, st);
    }
    return st;
  }

  private settle(sym: string, key: string, st: PairState, digit: number, ctx: SettleCtx): void {
    const p = st.pending!;
    st.pending = null;
    this.open.delete(`${sym}|${key}`);
    const win = outcomeOf(digit, key);
    const profit = win ? +(p.stake * p.payout).toFixed(2) : -p.stake;
    this.ledger.add({
      t: ctx.now, mode: 'PAPEL', sym, key, pattern: '', galeLevel: p.level, baseStake: 1, stake: p.stake,
      payout: p.payout, entryDigit: p.entryDigit, exitDigit: digit, result: win ? 'WIN' : 'LOSS', profit, meta: p.meta,
    });
    st.stats.entries++;
    st.stats.unitPnl = +(st.stats.unitPnl + profit).toFixed(4);
    if (win) {
      st.stats.wins++;
      st.galeLevel = 0;
    } else {
      st.stats.losses++;
      if (p.level >= (st.cycle ?? ctx.params).maxGales) { st.stats.busts++; st.galeLevel = 0; } else st.galeLevel = p.level + 1;
    }
  }
}

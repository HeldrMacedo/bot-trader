import { MARKETS } from '../bearbot2.types';
import { activeContractKeys, clampLabConfig, theoreticalP } from './contracts';
import { rngHealth, type RngHealth } from './rngHealth';
import { breakEven, isForming, naturalRate, rawMaxLossRun, scanPatterns, scorePattern, toTape } from './patternMath';
import type { TickStore } from './tickStore';
import { WINDOW_BUFFER, type LabConfig, type LabTick, type ScoredStats } from './types';

export { WINDOW_BUFFER } from './types';
const TAPE_LEN = 60;
const MAX_ROWS_PER_CONTRACT = 30;
const FLUSH_EVERY_TICKS = 20;
const FLUSH_EVERY_MS = 5000;

export interface ContractView {
  key: string;
  naturalRate: number;
  theoretical: number;
  payout: number | null;
  breakEven: number | null;
  /** Últimos 60 resultados, em W/L. */
  tape: string;
  maxRawLossRun: number;
}

export interface WindowPatternView {
  key: string;
  pattern: string;
  stats: ScoredStats;
  /** O fim da fita já tem o prefixo do padrão: falta 1 tick para completar. */
  forming: boolean;
}

export interface SymView {
  sym: string;
  collecting: { have: number; need: number } | null;
  historyCount: number;
  lastEpoch: number | null;
  contracts: ContractView[];
  /** Ranking exploratório da janela (não validado): até 30 por contrato, melhores primeiro. */
  windowPatterns: WindowPatternView[];
}

export interface LabView {
  syms: Record<string, SymView>;
  keys: string[];
  windowSize: number;
}

export interface LabDeps { store: TickStore; now(): number }

/**
 * Orquestrador do Laboratório de Padrões. Sem React, sem WebSocket, sem window.
 * Fase 1: coleta (buffers), fitas W/L e métricas da janela. Não opera.
 */
export class PatternLabEngine {
  private cfg: LabConfig;
  private history: Record<string, LabTick[]> = {};
  private lastEpoch: Record<string, number> = {};
  private payouts: Record<string, Record<string, number | null>> = {};
  private symVersion: Record<string, number> = {};
  private symCache: Record<string, { version: number; cfgVersion: number; view: SymView }> = {};
  private cfgVersion = 0;
  private viewCache: { sig: string; view: LabView } | null = null;
  private listeners = new Set<() => void>();
  private pending: LabTick[] = [];
  private lastFlushAt: number;
  private ticksSinceTrim = 0;
  /** Contador monotônico de ticks por sym (o tamanho do buffer para de crescer em historyMax). */
  private tickSeq: Record<string, number> = {};
  private rngCache: Record<string, { seq: number; cfgVersion: number; health: RngHealth }> = {};

  constructor(cfg: LabConfig, private deps: LabDeps) {
    this.cfg = clampLabConfig(cfg);
    this.lastFlushAt = deps.now();
  }

  getConfig(): LabConfig { return this.cfg; }

  updateConfig(partial: Partial<LabConfig>): void {
    this.cfg = clampLabConfig({ ...this.cfg, ...partial });
    this.cfgVersion++;
    const keep = this.keepSize();
    for (const sym of Object.keys(this.history)) {
      const h = this.history[sym];
      if (h.length > keep) h.splice(0, h.length - keep);
    }
    this.notify();
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Payout (lucro por $1) da proposal de um contrato; null = indisponível. */
  setPayout(sym: string, key: string, ratio: number | null): void {
    (this.payouts[sym] ??= {})[key] = ratio !== null && Number.isFinite(ratio) && ratio > 0 ? ratio : null;
    this.bump(sym);
    this.notify();
  }

  /** Apaga todos os payouts (ex.: conta desconectada): empate e margem voltam a null. */
  clearPayouts(): void {
    const syms = Object.keys(this.payouts);
    this.payouts = {};
    for (const sym of syms) this.bump(sym);
    this.notify();
  }

  /** Preenche os buffers com ticks já salvos (ordena e deduplica). Não regrava no store. */
  seed(sym: string, ticks: LabTick[]): void {
    const byEpoch = new Map<number, LabTick>();
    for (const t of ticks) if (t.sym === sym && !byEpoch.has(t.epoch)) byEpoch.set(t.epoch, t);
    const sorted = [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch);
    const keep = this.keepSize();
    this.history[sym] = sorted.length > keep ? sorted.slice(sorted.length - keep) : sorted;
    this.lastEpoch[sym] = sorted.length ? sorted[sorted.length - 1].epoch : -Infinity;
    delete this.rngCache[sym];
    this.bump(sym);
    this.notify();
  }

  onTick(t: LabTick): void {
    if (t.epoch <= (this.lastEpoch[t.sym] ?? -Infinity)) return;
    const h = (this.history[t.sym] ??= []);
    h.push(t);
    this.lastEpoch[t.sym] = t.epoch;
    this.tickSeq[t.sym] = (this.tickSeq[t.sym] ?? 0) + 1;
    const keep = this.keepSize();
    if (h.length > keep) h.splice(0, h.length - keep);
    this.bump(t.sym);

    this.pending.push(t);
    this.ticksSinceTrim++;
    if (this.pending.length >= FLUSH_EVERY_TICKS || this.deps.now() - this.lastFlushAt >= FLUSH_EVERY_MS) {
      void this.flush();
    }
    this.notify();
  }

  /** Grava os ticks pendentes no store. Nunca lança. */
  async flush(): Promise<void> {
    if (!this.pending.length) return;
    const batch = this.pending;
    this.pending = [];
    this.lastFlushAt = this.deps.now();
    try {
      await this.deps.store.append(batch);
      if (this.ticksSinceTrim >= 1000) {
        this.ticksSinceTrim = 0;
        for (const sym of new Set(batch.map(b => b.sym))) await this.deps.store.trim(sym, this.keepSize());
      }
    } catch {
      // store indisponível: o laboratório segue só em memória
    }
  }

  /** Dígitos crus do histórico longo (cópia, ordem crescente de epoch). */
  getDigits(sym: string): number[] {
    return (this.history[sym] ?? []).map(t => t.digit);
  }

  /** Saúde do RNG sobre o histórico longo; recalcula a cada 50 ticks novos ou ao mudar a config. */
  getRngHealth(sym: string): RngHealth {
    const seq = this.tickSeq[sym] ?? 0;
    const c = this.rngCache[sym];
    if (c && c.cfgVersion === this.cfgVersion && seq - c.seq < 50) return c.health;
    const health = rngHealth(this.getDigits(sym), activeContractKeys(this.cfg));
    this.rngCache[sym] = { seq, cfgVersion: this.cfgVersion, health };
    return health;
  }

  getView(): LabView {
    const syms = new Set<string>(MARKETS.map(m => m.sym));
    for (const s of Object.keys(this.history)) syms.add(s);
    const sig = `${this.cfgVersion}|` + [...syms].map(s => `${s}:${this.symVersion[s] ?? 0}`).join(',');
    if (this.viewCache && this.viewCache.sig === sig) return this.viewCache.view;
    const out: Record<string, SymView> = {};
    for (const s of syms) out[s] = this.symView(s);
    const view: LabView = { syms: out, keys: activeContractKeys(this.cfg), windowSize: this.cfg.windowSize };
    this.viewCache = { sig, view };
    return view;
  }

  // ── interno ──

  private keepSize(): number {
    return Math.max(this.cfg.historyMax, WINDOW_BUFFER);
  }

  private bump(sym: string): void {
    this.symVersion[sym] = (this.symVersion[sym] ?? 0) + 1;
  }

  private notify(): void {
    this.listeners.forEach(cb => cb());
  }

  private symView(sym: string): SymView {
    const version = this.symVersion[sym] ?? 0;
    const cached = this.symCache[sym];
    if (cached && cached.version === version && cached.cfgVersion === this.cfgVersion) return cached.view;
    const view = this.buildSymView(sym);
    this.symCache[sym] = { version, cfgVersion: this.cfgVersion, view };
    return view;
  }

  private buildSymView(sym: string): SymView {
    const cfg = this.cfg;
    const h = this.history[sym] ?? [];
    const need = cfg.windowSize + 1;
    const have = Math.min(h.length, need);
    const collecting = h.length < need ? { have, need } : null;
    const windowDigits = h.slice(-cfg.windowSize).map(t => t.digit);
    const keys = activeContractKeys(cfg);
    const contracts: ContractView[] = [];
    const rows: WindowPatternView[] = [];

    for (const key of keys) {
      const payout = this.payouts[sym]?.[key] ?? null;
      const tape = toTape(windowDigits, key);
      const natural = naturalRate(tape);
      contracts.push({
        key, naturalRate: natural, theoretical: theoreticalP(key), payout,
        breakEven: breakEven(payout),
        tape: tape.slice(-TAPE_LEN).map(w => (w ? 'W' : 'L')).join(''),
        maxRawLossRun: rawMaxLossRun(tape),
      });
      if (collecting) continue;

      const scanned = scanPatterns(tape, cfg.minLen, cfg.maxLen, cfg.maxGales);
      const perContract: WindowPatternView[] = [];
      for (const [pattern, st] of scanned) {
        if (st.occurrences < cfg.rankMinOcc) continue;
        const stats = scorePattern(st, natural, payout, cfg.z);
        perContract.push({ key, pattern, stats, forming: false });
      }
      perContract.sort(compareWindowRows);
      const top = perContract.slice(0, MAX_ROWS_PER_CONTRACT);
      for (const r of top) r.forming = isForming(tape, r.pattern);
      rows.push(...top);
    }

    return {
      sym, collecting, historyCount: h.length,
      lastEpoch: h.length ? h[h.length - 1].epoch : null,
      contracts, windowPatterns: rows,
    };
  }
}

/** Margem estimada (nulls por último), depois vantagem, depois ocorrências. */
export function compareWindowRows(a: WindowPatternView, b: WindowPatternView): number {
  const ma = a.stats.margin, mb = b.stats.margin;
  if (ma !== mb) {
    if (ma === null) return 1;
    if (mb === null) return -1;
    if (ma !== mb) return mb - ma;
  }
  if (a.stats.advantagePts !== b.stats.advantagePts) return b.stats.advantagePts - a.stats.advantagePts;
  return b.stats.occurrences - a.stats.occurrences;
}

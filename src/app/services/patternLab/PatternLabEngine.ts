import { MARKETS } from '../bearbot2.types';
import { ControlGroup, controlRate, CONTROL_RATE_WINDOW, type ControlTotals } from './control';
import { buildCostTable, type CostTableRow } from './cost';
import { PaperOperator, type OperatorSelection, type OperatorPhase } from './decision';
import { PaperLedger, exportLabTradesCSV, type DaySummary, type PatternSummary } from './ledger';
import { activeContractKeys, clampLabConfig, outcomeOf, theoreticalP } from './contracts';
import { rngHealth, type RngHealth } from './rngHealth';
import { buildSymRanking, compareRanked, mergeOrigins } from './ranking';
import { breakEven, isForming, naturalRate, normalizePattern, rawMaxLossRun, scanPatterns, scorePattern, toTape } from './patternMath';
import type { TickStore } from './tickStore';
import { validatePattern } from './patternMath';
import { WINDOW_BUFFER, type LabConfig, type LabTick, type LabTradeMeta, type LabTradeRecord, type PatternOrigin, type ScoredStats } from './types';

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
  /** Etiquetas de origem, fundidas quando o mesmo padrão tem várias. */
  origins: PatternOrigin[];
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

export interface PaperView {
  balance: number;
  start: number;
  pnl: number;
  today: DaySummary;
  selection: OperatorSelection | null;
  phase: OperatorPhase;
  locked: boolean;
  galeLevel: number;
  curStake: number;
  busts: number;
  skippedNoPayout: number;
  stopReason: string | null;
  /** Últimas entradas de papel (mais novas primeiro). */
  records: LabTradeRecord[];
  byPattern: PatternSummary[];
  /** Padrões operados em papel × controle aleatório, em $ por $1 de stake base. */
  operated: { entries: number; wins: number; hitRate: number | null; unitPnl: number };
  control: ControlTotals;
}

export interface LabView {
  syms: Record<string, SymView>;
  keys: string[];
  windowSize: number;
  paper: PaperView;
  /** Ranking de menor custo (9B): todas as volatilidades × contratos ativos. */
  cost: CostTableRow[];
}

export interface LabDeps {
  store: TickStore;
  /** Relógio em ms. */
  now(): number;
  /** Seed do grupo de controle (testes). Padrão: o relógio no nascimento do engine. */
  seed?: number;
}

const PAPER_STATE_KEY = 'bb2_lab_paper';
const PAPER_RECORDS_IN_VIEW = 100;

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
  private ledger: PaperLedger;
  private operator: PaperOperator;
  private control: ControlGroup;
  private paperVersion = 0;
  private paperDirty = false;

  constructor(cfg: LabConfig, private deps: LabDeps) {
    this.cfg = clampLabConfig(cfg);
    this.lastFlushAt = deps.now();
    this.ledger = new PaperLedger(this.cfg.paperBalanceStart);
    this.operator = new PaperOperator(this.ledger);
    this.control = new ControlGroup(deps.seed ?? (Math.floor(deps.now()) >>> 0));
  }

  getConfig(): LabConfig { return this.cfg; }

  updateConfig(partial: Partial<LabConfig>): void {
    this.cfg = clampLabConfig({ ...this.cfg, ...partial });
    this.cfgVersion++;
    if (this.ledger.records.length === 0 && this.ledger.start !== this.cfg.paperBalanceStart) {
      this.ledger.reset(this.cfg.paperBalanceStart);
      this.touchPaper();
    }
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
    this.runPaper(t);

    this.pending.push(t);
    this.ticksSinceTrim++;
    if (this.pending.length >= FLUSH_EVERY_TICKS || this.deps.now() - this.lastFlushAt >= FLUSH_EVERY_MS) {
      void this.flush();
    }
    this.notify();
  }

  /** Grava os ticks pendentes no store. Nunca lança. */
  async flush(): Promise<void> {
    if (this.paperDirty) {
      this.paperDirty = false;
      try { await this.deps.store.setState(PAPER_STATE_KEY, this.snapshotPaper()); } catch { /* segue em memória */ }
    }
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
    const sig = `${this.cfgVersion}|${this.paperVersion}|` + [...syms].map(s => `${s}:${this.symVersion[s] ?? 0}`).join(',');
    if (this.viewCache && this.viewCache.sig === sig) return this.viewCache.view;
    const out: Record<string, SymView> = {};
    for (const s of syms) out[s] = this.symView(s);
    const view: LabView = { syms: out, keys: activeContractKeys(this.cfg), windowSize: this.cfg.windowSize, paper: this.buildPaperView(), cost: this.buildCostRows() };
    this.viewCache = { sig, view };
    return view;
  }

  // ── papel operacional (manual) ──

  /** Trava volatilidade × contrato × padrão para operar em papel. */
  selectManual(sel: OperatorSelection): { ok: true } | { ok: false; reason: string } {
    if (!MARKETS.some(m => m.sym === sel.sym)) return { ok: false, reason: 'Volatilidade desconhecida.' };
    if (!activeContractKeys(this.cfg).includes(sel.key)) return { ok: false, reason: 'Contrato fora dos contratos ativos.' };
    const bad = validatePattern(sel.pattern, this.cfg.minLen, this.cfg.maxLen);
    if (bad) return { ok: false, reason: bad };
    const r = this.operator.select(sel, this.getDigits(sel.sym).slice(-8));
    if (r.ok) this.touchPaper();
    return r;
  }

  clearManual(): { ok: true } | { ok: false; reason: string } {
    const r = this.operator.clear();
    if (r.ok) this.touchPaper();
    return r;
  }

  /** ZERAR PAPEL: saldo, registros e ciclo do papel operacional. Não mexe em ticks nem no controle. */
  resetPaper(): void {
    this.ledger.reset(this.cfg.paperBalanceStart);
    this.operator.resetCycle();
    this.touchPaper();
  }

  /** CSV do log do laboratório (padrões operados e controle), mais novo primeiro. */
  exportTradesCSV(): string {
    const all = [...this.ledger.records, ...this.control.records].sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
    return exportLabTradesCSV(all);
  }

  snapshotPaper() { return this.ledger.snapshot(); }

  restorePaper(snap: unknown): void {
    this.ledger.restore(snap);
    this.touchPaper();
  }

  /** Recarrega o saldo e o log de papel gravados. Nunca lança. */
  async loadPaper(): Promise<void> {
    try {
      const snap = await this.deps.store.getState(PAPER_STATE_KEY);
      if (snap) this.restorePaper(snap);
    } catch { /* sem estado salvo */ }
  }

  // ── interno ──

  private touchPaper(): void {
    this.paperVersion++;
    this.paperDirty = true;
    this.notify();
  }

  private runPaper(t: LabTick): void {
    const seq = this.tickSeq[t.sym] ?? 0;
    const now = new Date(this.deps.now()).toISOString();
    const cfg = this.cfg;
    const rec = this.operator.onTick(t.sym, t.digit, {
      payout: this.operator.selection ? (this.payouts[t.sym]?.[this.operator.selection.key] ?? null) : null,
      params: { stake: cfg.stake, galeMult: cfg.galeMult, maxGales: cfg.maxGales, stopWin: cfg.stopWin, stopLoss: cfg.stopLoss },
      now, seq,
      metaFor: (sel) => this.buildPatternMeta(sel),
    });
    const before = this.control.records.length;
    this.control.onTick(t.sym, t.digit, {
      keys: activeContractKeys(cfg),
      payoutFor: (key) => this.payouts[t.sym]?.[key] ?? null,
      rateFor: (key) => controlRate(this.operator.entriesInLast(t.sym, key, seq, CONTROL_RATE_WINDOW)),
      params: { galeMult: cfg.galeMult, maxGales: cfg.maxGales },
      now,
      metaFor: (key) => this.buildControlMeta(t.sym, key),
    });
    if (rec || this.control.records.length !== before) this.touchPaper();
  }

  /** Métricas do item 18 no instante da entrada (a margem aqui é sempre ESTIMADA: fase sem validação). */
  private buildPatternMeta(sel: OperatorSelection): LabTradeMeta {
    const view = this.symView(sel.sym);
    const ranking = buildSymRanking(view, { topN: 1000, contractFilter: null, maxGales: this.cfg.maxGales, galeMult: this.cfg.galeMult }).exploratory;
    const idx = ranking.findIndex(r => r.key === sel.key && r.pattern === sel.pattern);
    const row = idx >= 0 ? ranking[idx] : null;
    return {
      kind: 'padrao',
      origins: row?.origins ?? ['manual'],
      status: null,
      rank: idx >= 0 ? idx + 1 : null,
      patternLen: sel.pattern.length,
      wilson: row?.stats.wilson ?? null,
      margin: row?.stats.margin ?? null,
      marginKind: 'estimada',
      expectationPer1: row?.stats.expectationPer1 ?? null,
      windowSize: this.cfg.windowSize,
      validationEntries: null,
      llr: null,
      costPer1: row?.costPer1 ?? this.costFor(sel.sym, sel.key),
      costRank: this.costRank(sel.sym, sel.key),
    };
  }

  private buildControlMeta(sym: string, key: string): LabTradeMeta {
    return {
      kind: 'controle', origins: [], status: null, rank: null, patternLen: 0,
      wilson: null, margin: null, marginKind: 'estimada', expectationPer1: null,
      windowSize: this.cfg.windowSize, validationEntries: null, llr: null,
      costPer1: this.costFor(sym, key), costRank: null,
    };
  }

  /** Taxa medida (soma da frequência dos dígitos que vencem o contrato) e n do histórico longo. */
  private buildCostRows(): CostTableRow[] {
    const inputs = this.costInputs();
    const syms = new Set(inputs.map(i => i.sym));
    const health = new Map<string, RngHealth>();
    for (const sym of syms) if ((this.history[sym]?.length ?? 0) > 0) health.set(sym, this.getRngHealth(sym));
    return buildCostTable(inputs.map(i => {
      const h = health.get(i.sym);
      if (!h || h.n === 0) return i;
      let rate = 0;
      for (let d = 0; d <= 9; d++) if (outcomeOf(d, i.key)) rate += h.freq[d];
      return { ...i, measured: rate, n: h.n };
    }), { maxGales: this.cfg.maxGales, galeMult: this.cfg.galeMult });
  }

  private costInputs() {
    const keys = activeContractKeys(this.cfg);
    const out: { sym: string; key: string; payout: number | null; measured: number | null; n: number }[] = [];
    for (const m of MARKETS) for (const key of keys) {
      out.push({ sym: m.sym, key, payout: this.payouts[m.sym]?.[key] ?? null, measured: null, n: 0 });
    }
    return out;
  }

  private costFor(sym: string, key: string): number | null {
    return buildCostTable(this.costInputs().filter(i => i.sym === sym && i.key === key), { maxGales: this.cfg.maxGales, galeMult: this.cfg.galeMult })[0]?.costPer1 ?? null;
  }

  private costRank(sym: string, key: string): number | null {
    const rows = buildCostTable(this.costInputs(), { maxGales: this.cfg.maxGales, galeMult: this.cfg.galeMult });
    const i = rows.findIndex(r => r.sym === sym && r.key === key);
    return i >= 0 && rows[i].costPer1 !== null ? i + 1 : null;
  }

  private buildPaperView(): PaperView {
    const op = this.operator;
    const recs = this.ledger.records;
    let wins = 0, unit = 0;
    for (const r of recs) { if (r.result === 'WIN') wins++; unit += r.profit / r.baseStake; }
    return {
      balance: this.ledger.balance, start: this.ledger.start, pnl: this.ledger.pnl(),
      today: this.ledger.summaryToday(this.deps.now()),
      selection: op.selection, phase: op.phase(), locked: op.isLocked(),
      galeLevel: op.galeLevel, curStake: op.curStake, busts: op.busts,
      skippedNoPayout: op.skippedNoPayout, stopReason: op.stopReason,
      records: recs.slice(0, PAPER_RECORDS_IN_VIEW),
      byPattern: this.ledger.byPattern(),
      operated: { entries: recs.length, wins, hitRate: recs.length ? wins / recs.length : null, unitPnl: +unit.toFixed(4) },
      control: this.control.totals(),
    };
  }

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

  /** Padrões manuais válidos (normalizados) que valem para o contrato. */
  private manualFor(key: string): string[] {
    const out: string[] = [];
    for (const m of this.cfg.manualPatterns) {
      if (m.contractKey !== 'all' && m.contractKey !== key) continue;
      if (validatePattern(m.pattern, this.cfg.minLen, this.cfg.maxLen) !== null) continue;
      const p = normalizePattern(m.pattern);
      if (!out.includes(p)) out.push(p);
    }
    return out;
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
        perContract.push({ key, pattern, stats, forming: false, origins: ['janela'] });
      }
      perContract.sort(compareWindowRows);
      const top = perContract.slice(0, MAX_ROWS_PER_CONTRACT);
      for (const m of this.manualFor(key)) {
        const found = top.find(r => r.pattern === m);
        if (found) { found.origins = mergeOrigins(found.origins, ['manual']); continue; }
        const st = scanned.get(m);
        const stats = st ? scorePattern(st, natural, payout, cfg.z) : emptyScored(natural, payout);
        top.push({ key, pattern: m, stats, forming: false, origins: ['manual'] });
      }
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

/** Mesma ordem do ranking (sem custo nem validação, que não existem por linha da janela). */
export function compareWindowRows(a: WindowPatternView, b: WindowPatternView): number {
  return compareRanked(a, b);
}

function emptyScored(natural: number, payout: number | null): ScoredStats {
  const be = breakEven(payout);
  return {
    occurrences: 0, wins: 0, losses: 0, rawAccuracy: 0,
    maxLossStreak: 0, minLossStreak: 0, avgLossStreak: 0, galeBusts: 0,
    wilson: 0, naturalRate: natural, advantagePts: 0,
    breakEven: be, margin: null, expectationPer1: null, requiredEntries: null,
  };
}

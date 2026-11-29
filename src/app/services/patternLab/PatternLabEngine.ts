import { MARKETS } from '../bearbot2.types';
import { ControlGroup, controlRate, CONTROL_RATE_WINDOW, type ControlTotals } from './control';
import { buildCostTable, type CostTableRow } from './cost';
import { PaperOperator, type OperatorSelection, type OperatorPhase } from './decision';
import { PaperLedger, exportLabTradesCSV, type DaySummary, type PatternSummary } from './ledger';
import { activeContractKeys, clampLabConfig, outcomeOf, theoreticalP, validateContract } from './contracts';
import { MIN_DISCOVERY_HISTORY } from './discovery';
import { runDiscovery } from './discoveryRunner';
import { PatternBook, patternId, type LabPattern, type ValidationStats } from './lifecycle';
import { parseImport, serializePatterns } from './persistence';
import { ShadowValidator } from './validation';
import { sprtBounds, wilsonLowerBound } from './stats';
import { rngHealth, type RngHealth } from './rngHealth';
import { buildSymRanking, compareRanked, mergeOrigins } from './ranking';
import { breakEven, isForming, naturalRate, normalizePattern, rawMaxLossRun, scanPatterns, scorePattern, toTape } from './patternMath';
import type { TickStore } from './tickStore';
import { validatePattern } from './patternMath';
import { WINDOW_BUFFER, type LabConfig, type LabStatus, type LabTick, type LabTradeMeta, type LabTradeRecord, type PatternOrigin, type PatternStats, type ScoredStats } from './types';

export { WINDOW_BUFFER } from './types';
const TAPE_LEN = 60;
const MAX_ROWS_PER_CONTRACT = 30;
const FLUSH_EVERY_TICKS = 20;
const FLUSH_EVERY_MS = 5000;
const LAB_SAVE_EVERY_MS = 30_000;
/** Mudança de status grava logo, mas no máximo 1 vez a cada 5 s (o livro inteiro é serializado). */
const LAB_SAVE_MIN_GAP_MS = 5_000;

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
  /** Controle só nos pares sym × contrato que o papel operou (comparação justa, item 9). */
  control: ControlTotals;
  /** Controle em todos os pares ativos. */
  controlAll: ControlTotals;
}

export interface GeneratedPatternView {
  id: string;
  sym: string;
  key: string;
  pattern: string;
  origin: 'gerado' | 'manual';
  status: LabStatus;
  pinned: boolean;
  cutEpoch: number;
  createdAt: number;
  pValue: number | null;
  /** Estatísticas de descoberta, congeladas (nunca se misturam com `validation`). */
  discovery: { pValue: number; N: number; stats: PatternStats } | null;
  validation: ValidationStats;
  sprt: { llr: number; A: number; B: number; entries: number };
  /** Métricas VALIDADAS (fora da amostra); null sem entradas ou sem payout. */
  validatedAccuracy: number | null;
  validatedWilson: number | null;
  validatedMargin: number | null;
  validatedExpectation: number | null;
  rejections: number;
  fallingStreak: number;
  rollingN: number;
  approval: LabPattern['approval'];
  log: LabPattern['log'];
}

export interface GeneratedView {
  discoveryOn: boolean;
  running: boolean;
  /** Última rodada da descoberta: N testes, FDR e quantos o BH aprovou. */
  round: { N: number; q: number; approved: number; at: number } | null;
  patterns: GeneratedPatternView[];
  counts: Record<LabStatus, number>;
  rejectionsTotal: number;
  discardedNoPayout: number;
  /** Dígitos acumulados por volatilidade. */
  digits: Record<string, number>;
}

export interface LabView {
  syms: Record<string, SymView>;
  keys: string[];
  windowSize: number;
  paper: PaperView;
  /** Ranking de menor custo (9B): todas as volatilidades × contratos ativos. */
  cost: CostTableRow[];
  generated: GeneratedView;
}

export interface LabDeps {
  store: TickStore;
  /** Relógio em ms. */
  now(): number;
  /** Seed do grupo de controle (testes). Padrão: o relógio no nascimento do engine. */
  seed?: number;
}

const PAPER_STATE_KEY = 'bb2_lab_paper';
const LAB_STATE_KEY = 'lab_state_v1';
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
  private book = new PatternBook();
  private validator = new ShadowValidator();
  private labVersion = 0;
  private labDirty = false;
  private savedStructure = -1;
  private payoutVersion = 0;
  private costCache: { sig: string; rows: CostTableRow[] } | null = null;
  private lastLabSaveAt = -Infinity;
  private round: GeneratedView['round'] = null;
  private discovering: Promise<void> | null = null;
  private ticksSinceDiscovery = 0;
  /** Muda a cada LIMPAR HISTÓRICO: rodada de descoberta iniciada antes é descartada. */
  private dataGen = 0;

  constructor(cfg: LabConfig, private deps: LabDeps) {
    this.cfg = clampLabConfig(cfg);
    this.lastFlushAt = deps.now();
    this.ledger = new PaperLedger(this.cfg.paperBalanceStart);
    this.operator = new PaperOperator(this.ledger);
    this.control = new ControlGroup(deps.seed ?? (Math.floor(deps.now()) >>> 0));
  }

  getConfig(): LabConfig { return this.cfg; }

  updateConfig(partial: Partial<LabConfig>): void {
    const prevKeys = activeContractKeys(this.cfg);
    this.cfg = clampLabConfig({ ...this.cfg, ...partial });
    this.cfgVersion++;
    // contrato desativado: o payout guardado dele envelhece; some (volta a ser coletado se reativar)
    const nowKeys = new Set(activeContractKeys(this.cfg));
    const removed = prevKeys.filter(k => !nowKeys.has(k));
    if (removed.length) {
      // exceção: o par do ciclo de gale em andamento no papel (D29: o ciclo termina como começou)
      const sel = this.operator.isLocked() ? this.operator.selection : null;
      for (const sym of Object.keys(this.payouts)) {
        for (const k of removed) if (!(sel && sel.sym === sym && sel.key === k)) delete this.payouts[sym][k];
        this.bump(sym);
      }
      this.payoutVersion++;
    }
    if ('manualPatterns' in partial || 'contracts' in partial || 'differAll' in partial) this.syncManual();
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
    this.payoutVersion++;
    this.bump(sym);
    this.notify();
  }

  /** Apaga todos os payouts (ex.: conta desconectada): empate e margem voltam a null. */
  clearPayouts(): void {
    const syms = Object.keys(this.payouts);
    this.payouts = {};
    this.payoutVersion++;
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
    this.runLab(t);

    this.pending.push(t);
    this.ticksSinceTrim++;
    if (this.pending.length >= FLUSH_EVERY_TICKS || this.deps.now() - this.lastFlushAt >= FLUSH_EVERY_MS) {
      void this.flush(true);
    }
    this.notify();
  }

  /**
   * Grava os ticks pendentes e o estado no store. Nunca lança. No fluxo automático (`auto`), os
   * padrões gerados só são gravados quando a estrutura muda (padrão novo, removido ou novo status)
   * (no máximo a cada 5 s) ou a cada 30 s: serializar o livro inteiro a cada 20 ticks pesaria na thread principal.
   */
  async flush(auto = false): Promise<void> {
    // O lote sai da fila antes de qualquer await: várias chamadas seguidas (ticks em rajada)
    // não regravam o mesmo lote nem reserializam o estado.
    const batch = this.pending;
    this.pending = [];
    if (batch.length) this.lastFlushAt = this.deps.now();
    if (this.paperDirty) {
      this.paperDirty = false;
      try { await this.deps.store.setState(PAPER_STATE_KEY, this.snapshotPaper()); } catch { /* segue em memória */ }
    }
    const structure = this.book.structure();
    const since = this.deps.now() - this.lastLabSaveAt;
    const labDue = !auto || (structure !== this.savedStructure && since >= LAB_SAVE_MIN_GAP_MS) || since >= LAB_SAVE_EVERY_MS;
    if (this.labDirty && labDue) {
      this.labDirty = false;
      this.savedStructure = structure;
      this.lastLabSaveAt = this.deps.now();
      try { await this.deps.store.setState(LAB_STATE_KEY, { book: this.book.snapshot(), round: this.round }); } catch { /* segue em memória */ }
    }
    if (!batch.length) return;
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
    const sig = `${this.cfgVersion}|${this.paperVersion}|${this.labVersion}|${this.discovering ? 1 : 0}|` + [...syms].map(s => `${s}:${this.symVersion[s] ?? 0}`).join(',');
    if (this.viewCache && this.viewCache.sig === sig) return this.viewCache.view;
    const out: Record<string, SymView> = {};
    for (const s of syms) out[s] = this.symView(s);
    const view: LabView = { syms: out, keys: activeContractKeys(this.cfg), windowSize: this.cfg.windowSize, paper: this.buildPaperView(), cost: this.buildCostRows(), generated: this.buildGeneratedView() };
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

  /** Papel operacional e controle no mesmo snapshot, para o comparativo valer entre sessões. */
  snapshotPaper() { return { ...this.ledger.snapshot(), control: this.control.snapshot() }; }

  restorePaper(snap: unknown): void {
    this.ledger.restore(snap);
    if (snap && typeof snap === 'object') this.control.restore((snap as { control?: unknown }).control);
    this.touchPaper();
  }

  /** Recarrega o saldo e o log de papel gravados. Nunca lança. */
  async loadPaper(): Promise<void> {
    try {
      const snap = await this.deps.store.getState(PAPER_STATE_KEY);
      if (snap) this.restorePaper(snap);
    } catch { /* sem estado salvo */ }
  }

  // ── laboratório: descoberta, validação e padrões gerados ──

  /** GERAR AGORA: roda a descoberta já. Descarta se uma rodada estiver ocupada. */
  async generateNow(): Promise<void> {
    await this.runDiscoveryRound();
  }

  /** Espera a rodada de descoberta em andamento (testes e desligamento). */
  async whenIdle(): Promise<void> {
    while (this.discovering) await this.discovering;
  }

  pinPattern(id: string, on: boolean): void {
    this.book.pin(id, on);
    this.touchLab();
  }

  removePattern(id: string): boolean {
    const ok = this.book.remove(id);
    if (ok) this.touchLab();
    return ok;
  }

  /** Reativar um SUSPENSO: volta a EM PROVA com LLR 0 e novo corte. */
  reactivatePattern(id: string): boolean {
    const p = this.book.get(id);
    if (!p) return false;
    const ok = this.book.reactivate(id, { seq: this.tickSeq[p.sym] ?? 0, now: this.deps.now(), epoch: this.epochOf(p.sym) }, this.cfg);
    if (ok) this.touchLab();
    return ok;
  }

  exportPatterns(): string {
    return serializePatterns(this.book.list());
  }

  /** Importa um JSON exportado: todo padrão entra como CANDIDATO com corte novo. Nunca lança. */
  importPatterns(json: string): { imported: number; skipped: number } {
    const { items, skipped: bad } = parseImport(json, (sym, key, pattern) => this.isImportable(sym, key, pattern));
    let imported = 0, skipped = bad;
    const ctx = this.ingestCtx();
    for (const it of items) {
      if (this.book.addManual(it.sym, it.key, it.pattern, ctx, this.cfg, { origin: it.origin, pinned: it.pinned })) imported++;
      else skipped++;
    }
    if (imported) this.touchLab();
    return { imported, skipped };
  }

  /**
   * LIMPAR HISTÓRICO. Só `sym`: apaga os ticks e os padrões da volatilidade. Só `key`: apaga os
   * padrões do contrato (os dígitos são crus, valem para todos). `sym` + `key`: só os padrões do par.
   * Sem filtro: tudo.
   */
  async clearData(filter: { sym?: string; key?: string } = {}): Promise<void> {
    const { sym, key } = filter;
    const dropTicks = !key;
    if (dropTicks) {
      const targets = sym ? [sym] : Object.keys(this.history);
      for (const s of targets) {
        this.history[s] = [];
        this.lastEpoch[s] = -Infinity;
        delete this.rngCache[s];
        this.bump(s);
      }
      this.pending = sym ? this.pending.filter(t => t.sym !== sym) : [];
      try { await this.deps.store.clear(sym); } catch { /* segue em memória */ }
    }
    this.dataGen++;
    this.book.clear({ sym, key });
    this.validator.reset();
    if (!sym && !key) this.round = null;
    this.cfgVersion++; // invalida caches de view por sym
    this.touchLab();
  }

  /** Recarrega os padrões gerados gravados e reaplica os manuais com "validar". Nunca lança. */
  async loadLab(): Promise<void> {
    try {
      const saved = await this.deps.store.getState(LAB_STATE_KEY) as { book?: unknown; round?: GeneratedView['round'] } | null;
      if (saved?.book) this.book.restore(saved.book);
      if (saved?.round && typeof saved.round.N === 'number') this.round = saved.round;
    } catch { /* sem estado salvo */ }
    this.syncManual();
    this.touchLab(false);
    this.labDirty = false;
  }

  // ── interno ──

  private epochOf(sym: string): number {
    const e = this.lastEpoch[sym];
    return e === undefined || e === -Infinity ? 0 : e;
  }

  private ingestCtx(): { epochOf(sym: string): number; seqOf(sym: string): number; now: number } {
    return { epochOf: (s) => this.epochOf(s), seqOf: (s) => this.tickSeq[s] ?? 0, now: this.deps.now() };
  }

  private touchLab(notify = true): void {
    this.labVersion++;
    this.labDirty = true;
    if (notify) this.notify();
  }

  private isImportable(sym: string, key: string, pattern: string): boolean {
    if (!MARKETS.some(m => m.sym === sym)) return false;
    if (!/^(over|under|differ):\d$/.test(key)) return false;
    const [kind, d] = key.split(':');
    if (validateContract({ kind: kind as 'over' | 'under' | 'differ', digit: Number(d) }) !== null) return false;
    if (!activeContractKeys(this.cfg).includes(key)) return false; // sem payout, ficaria preso em prova
    return validatePattern(pattern, this.cfg.minLen, this.cfg.maxLen) === null;
  }

  /** Mantém no livro os candidatos manuais das caixas "validar" marcadas (volatilidade × contrato). */
  private syncManual(): void {
    const keys = activeContractKeys(this.cfg);
    const ctx = this.ingestCtx();
    const wanted = new Set<string>();
    for (const m of this.cfg.manualPatterns) {
      if (!m.validate || validatePattern(m.pattern, this.cfg.minLen, this.cfg.maxLen) !== null) continue;
      const pattern = normalizePattern(m.pattern);
      const targets = m.contractKey === 'all' ? keys : keys.includes(m.contractKey) ? [m.contractKey] : [];
      for (const { sym } of MARKETS) for (const key of targets) {
        const id = patternId(sym, key, pattern);
        wanted.add(id);
        this.book.addManual(sym, key, pattern, ctx, this.cfg, { manualId: m.id });
      }
    }
    for (const p of this.book.list()) {
      if (!p.manualId || wanted.has(p.id) || p.pinned) continue;
      if (p.status === 'candidato' || p.status === 'em_prova') this.book.remove(p.id);
    }
    this.touchLab(false);
  }

  private runLab(t: LabTick): void {
    try {
      this.runLabUnsafe(t);
    } catch {
      // falha no laboratório nunca pode impedir a gravação dos ticks nem a atualização do painel
    }
  }

  private runLabUnsafe(t: LabTick): void {
    if (this.book.validating(t.sym).length) {
      const changes = this.validator.onTick(t.sym, t.epoch, t.digit, {
        book: this.book, cfg: this.cfg, activeKeys: new Set(activeContractKeys(this.cfg)),
        payoutFor: (key) => this.payouts[t.sym]?.[key] ?? null,
        seq: this.tickSeq[t.sym] ?? 0, now: this.deps.now(),
      });
      if (changes) this.touchLab(false);
    }
    this.ticksSinceDiscovery++;
    if (this.cfg.discoveryOn && this.ticksSinceDiscovery >= this.cfg.discoverEvery) {
      this.ticksSinceDiscovery = 0;
      void this.runDiscoveryRound();
    }
  }

  private runDiscoveryRound(): Promise<void> {
    if (this.discovering) return this.discovering;
    const histories: Record<string, number[]> = {};
    const epochs: Record<string, number> = {};
    const seqs: Record<string, number> = {};
    for (const [sym, h] of Object.entries(this.history)) {
      if (h.length < MIN_DISCOVERY_HISTORY) continue;
      histories[sym] = h.map(x => x.digit);
      epochs[sym] = h[h.length - 1].epoch;
      seqs[sym] = this.tickSeq[sym] ?? 0;
    }
    if (!Object.keys(histories).length) return Promise.resolve();
    const cfg = this.cfg;
    const gen = this.dataGen;
    const run = (async () => {
      try {
        const result = await runDiscovery({
          histories, keys: activeContractKeys(cfg), minLen: cfg.minLen, maxLen: cfg.maxLen,
          maxGales: cfg.maxGales, bhMinOcc: cfg.bhMinOcc, q: cfg.bhQ,
        });
        if (!result || gen !== this.dataGen) return; // LIMPAR no meio da rodada: dados apagados
        // o corte é o último tick que a descoberta VIU: tudo o que chegou depois é fora da amostra
        const ctx = { epochOf: (s: string) => epochs[s] ?? this.epochOf(s), seqOf: (s: string) => seqs[s] ?? this.tickSeq[s] ?? 0, now: this.deps.now() };
        this.book.release({
          oldestEpochOf: (s) => this.history[s]?.[0]?.epoch ?? null,
          newestEpochOf: (s) => this.epochOf(s),
          seqOf: (s) => this.tickSeq[s] ?? 0,
          now: this.deps.now(),
        });
        this.book.ingest(result, ctx, this.cfg);
        this.round = { N: result.N, q: cfg.bhQ, approved: result.candidates.length, at: this.deps.now() };
      } catch {
        // descoberta falhou: o laboratório segue com o que já tem
      } finally {
        this.discovering = null;
        this.touchLab();
      }
    })();
    this.discovering = run;
    this.notify();
    return run;
  }

  private buildGeneratedView(): GeneratedView {
    const cfg = this.cfg;
    const { A, B } = sprtBounds(cfg.sprtAlpha, cfg.sprtBeta);
    const counts: Record<LabStatus, number> = { candidato: 0, em_prova: 0, aprovado: 0, em_queda: 0, suspenso: 0, reprovado: 0 };
    let discarded = 0;
    const patterns = this.book.list().map((p): GeneratedPatternView => {
      counts[p.status]++;
      const v = p.validation;
      discarded += v.discarded;
      const be = breakEven(this.payouts[p.sym]?.[p.key] ?? null) ?? p.lastP0;
      const acc = v.entries ? v.wins / v.entries : null;
      const wilson = v.entries ? wilsonLowerBound(v.wins, v.entries, cfg.z) : null;
      return {
        id: p.id, sym: p.sym, key: p.key, pattern: p.pattern, origin: p.origin, status: p.status, pinned: p.pinned,
        cutEpoch: p.cutEpoch, createdAt: p.createdAt, pValue: p.discovery?.pValue ?? null, discovery: p.discovery,
        validation: v, sprt: { llr: v.llr, A, B, entries: v.entries },
        validatedAccuracy: acc, validatedWilson: wilson,
        validatedMargin: wilson !== null && be !== null ? wilson - be : null,
        validatedExpectation: wilson !== null && be !== null ? wilson * (1 / be - 1) - (1 - wilson) : null,
        rejections: this.book.rejectionCount(p.id), fallingStreak: p.fallingStreak, rollingN: p.rolling.length,
        approval: p.approval, log: p.log,
      };
    });
    const digits: Record<string, number> = {};
    for (const m of MARKETS) digits[m.sym] = this.history[m.sym]?.length ?? 0;
    return {
      discoveryOn: cfg.discoveryOn, running: this.discovering !== null, round: this.round, patterns, counts,
      rejectionsTotal: this.book.totalRejections(), discardedNoPayout: discarded, digits,
    };
  }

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
      rateFor: (key) => {
        // D41: mesma frequência do lado comparado (papel operado); sem entradas, 1/16.
        return controlRate(this.operator.entriesInLast(t.sym, key, seq, CONTROL_RATE_WINDOW));
      },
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
    // Fora do ranking (abaixo de rankMinOcc ou além das 30 linhas): calcula direto na janela.
    const stats = row?.stats ?? this.windowStats(sel.sym, sel.key, sel.pattern);
    const origins: PatternOrigin[] = row?.origins
      ?? (this.manualFor(sel.key).includes(sel.pattern) ? ['manual'] : ['janela']);
    return {
      kind: 'padrao',
      origins,
      status: null,
      rank: idx >= 0 ? idx + 1 : null,
      patternLen: sel.pattern.length,
      wilson: stats?.wilson ?? null,
      margin: stats?.margin ?? null,
      marginKind: 'estimada',
      expectationPer1: stats?.expectationPer1 ?? null,
      windowSize: this.cfg.windowSize,
      validationEntries: null,
      llr: null,
      costPer1: row?.costPer1 ?? this.costFor(sel.sym, sel.key),
      costRank: this.costRank(sel.sym, sel.key),
    };
  }

  /** Métricas da janela de um padrão específico (null se a janela ainda não tem dígitos suficientes). */
  private windowStats(sym: string, key: string, pattern: string): ScoredStats | null {
    const h = this.history[sym] ?? [];
    if (h.length < this.cfg.windowSize + 1) return null;
    const tape = toTape(h.slice(-this.cfg.windowSize).map(t => t.digit), key);
    const st = scanPatterns(tape, pattern.length, pattern.length, this.cfg.maxGales).get(pattern);
    const payout = this.payouts[sym]?.[key] ?? null;
    const natural = naturalRate(tape);
    return st ? scorePattern(st, natural, payout, this.cfg.z) : emptyScored(natural, payout);
  }

  private buildControlMeta(sym: string, key: string): LabTradeMeta {
    return {
      kind: 'controle', origins: [], status: null, rank: null, patternLen: 0,
      wilson: null, margin: null, marginKind: 'estimada', expectationPer1: null,
      windowSize: this.cfg.windowSize, validationEntries: null, llr: null,
      costPer1: this.costFor(sym, key), costRank: this.costRank(sym, key),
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

  /** Tabela de custo só com payout (sem taxa medida), cacheada por config e payouts. */
  private payoutCostTable(): CostTableRow[] {
    const sig = `${this.cfgVersion}|${this.payoutVersion}`;
    if (this.costCache?.sig !== sig) {
      this.costCache = { sig, rows: buildCostTable(this.costInputs(), { maxGales: this.cfg.maxGales, galeMult: this.cfg.galeMult }) };
    }
    return this.costCache.rows;
  }

  private costFor(sym: string, key: string): number | null {
    return this.payoutCostTable().find(r => r.sym === sym && r.key === key)?.costPer1 ?? null;
  }

  private costRank(sym: string, key: string): number | null {
    const rows = this.payoutCostTable();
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
      // Mesmo contrato, mesmo gale (item 9): só os pares sym × contrato que o papel operou.
      control: this.control.totalsFor([...new Set(recs.map(r => `${r.sym}|${r.key}`))]),
      controlAll: this.control.totals(),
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

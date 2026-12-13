import { MARKETS } from '../derivMarkets';
import { ControlGroup, controlRate, CONTROL_RATE_WINDOW, type ControlTotals } from './control';
import { buildCostTable, formatCents, type CostTableRow } from './cost';
import { PaperOperator, type OperatorSelection, type OperatorPhase, type RealEntryRequest, type ExternalResult } from './decision';
import { eligibleForAuto, selectEntry, type AutoCandidate } from './autoSelect';
import { VolatilityPause } from './pause';
import { VirtualLossTracker, vlConfigOf } from './virtualLoss';
import { PaperLedger, exportLabTradesCSV, type LabCsvOptions, type DaySummary, type PatternSummary, type LedgerTotals, type ContractSummary } from './ledger';
import { activeContractKeys, clampLabConfig, outcomeOf, theoreticalP, validateContract } from './contracts';
import { MIN_DISCOVERY_HISTORY, discover, type DiscoveryInput, type DiscoveryResult } from './discovery';
import { PatternBook, patternId, validationStreaks, type LabPattern, type ValidationStats } from './lifecycle';
import { parseImport, serializePatterns } from './persistence';
import { ShadowValidator } from './validation';
import { sprtBounds, wilsonLowerBound } from './stats';
import { rngHealth, type RngHealth } from './rngHealth';
import { buildSymRanking, compareRanked, mergeOrigins } from './ranking';
import { breakEven, isForming, naturalRate, normalizePattern, rawMaxLossRun, scanPatterns, scorePattern, toTape } from './patternMath';
import type { TickStore } from './tickStore';
import { DigitLabAnalyzer, computeDigitView, digitSettingsOf, type DigitComputeInput, type DigitJob, type DigitLabView } from '../digitLab/DigitLabAnalyzer';
import { nominate, DIGIT_PICKS_PER_SYM } from '../digitLab/nominate';
import { patternFamily } from './patternKind';
import { validatePattern } from './patternMath';
import { WINDOW_BUFFER, type LabMode, type LabConfig, type LabStatus, type LabTick, type LabTradeMeta, type LabTradeRecord, type PatternOrigin, type PatternStats, type ScoredStats } from './types';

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
  /** Padrões do livro (`contrato|padrão`) com o prefixo no fim da fita: falta 1 tick para disparar. */
  formingBook: string[];
}

/**
 * Ponte com o engine clássico (D46): a página implementa. `fire` pede a entrada real; `gate` diz por
 * que NÃO entrar agora (stop, operação em andamento, robô clássico ligado); `available` diz por que o
 * modo REAL não pode ser ligado (sem conta, paper do clássico ligado); `resetGale` zera o gale (D47).
 */
export interface RealBridge {
  fire(req: RealEntryRequest): boolean;
  gate(): string | null;
  available(): string | null;
  resetGale(): void;
  /** Trava (texto) ou solta (null) o clássico enquanto há ciclo REAL do laboratório aberto. */
  holdClassic(reason: string | null): void;
}

export interface ExecView {
  mode: LabMode;
  /** Troca pedida no meio de um ciclo: vale quando o ciclo termina. */
  pendingMode: LabMode | null;
  exec: 'auto' | 'manual';
  /** Nível de gale do ciclo em andamento (0 = fora de ciclo); a tela mostra "Encerrar ciclo". */
  galeLevel: number;
  /** Texto do automático: `Aguardando padrão validado`, `Operando …`, etc. */
  status: string;
  /** Motivo da última recusa da porta do REAL (stop, robô clássico ligado…). */
  gateReason: string | null;
  pauses: { sym: string; remainingMs: number }[];
  realReady: boolean;
  /** Loss virtual (plano 2026-12-10): padrão travado no manual; todos os contados no automático. */
  virtualLoss: VirtualLossItem[];
}

export interface VirtualLossItem {
  id: string; sym: string; key: string; pattern: string;
  count: number; need: number; seen: number; open: boolean;
}

/** Recusa do REAL para padrões de dígito na fase 1 (spec dígitos D8). */
/** Sequência de dígito no REAL não tem o caminho de confirmação do W/L (spec dígitos 5.4, fase 2). */
export const DIGIT_REAL_NEEDS_APPROVED = 'Sequência de dígito no REAL só quando APROVADA com margem validada positiva.';

/** Linha de um padrão de dígito do livro no card da volatilidade (spec dígitos 6). */
export interface DigitPatternRow {
  id: string;
  key: string;
  seq: string;
  status: LabStatus;
  /** Ciclos no histórico inteiro, do último ranking; null se a sequência saiu do ranking. */
  cycles: number | null;
  /** Lucro na Descoberta, na Seleção e na Validação, do último ranking. */
  profit: [number | null, number | null, number | null];
  validationEntries: number;
  validatedAccuracy: number | null;
  /** Os 2 últimos dígitos batem com o começo da sequência: falta 1 tick para formar. */
  forming: boolean;
}

export interface DigitSymView {
  sym: string;
  ticks: number;
  neededTicks: number;
  payoutSource: 'real' | 'fixo';
  patterns: DigitPatternRow[];
  /** Por que não há padrão de dígito desta volatilidade no livro; null quando há. */
  reason: string | null;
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
  /** Entradas REAL (sem saldo de papel), mais novas primeiro. */
  realRecords: LabTradeRecord[];
  /** Resumos do REAL, separados do papel (item 16). */
  real: { today: DaySummary; byPattern: PatternSummary[]; pnl: number; totals: LedgerTotals; byContract: ContractSummary[] };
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
  origin: LabPattern['origin'];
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
  /** Worker da descoberta falhou: rodadas automáticas puladas (GERAR AGORA segue, na thread principal). */
  workerBroken: boolean;
}

export interface LabView {
  syms: Record<string, SymView>;
  /** Modo Dígitos: padrões de dígito do livro e o estado da análise, por volatilidade. */
  digits: Record<string, DigitSymView>;
  keys: string[];
  windowSize: number;
  paper: PaperView;
  /** Ranking de menor custo (9B): todas as volatilidades × contratos ativos. */
  cost: CostTableRow[];
  generated: GeneratedView;
  exec: ExecView;
}

/** Onde a descoberta roda (o runtime passa o Web Worker, D20; dívida 45). */
export interface DiscoveryRunner {
  /** null = rodada pulada (outra em andamento, ou automática com o worker quebrado). */
  run(input: DiscoveryInput, opts?: { auto?: boolean }): Promise<DiscoveryResult | null>;
  /** Worker existe mas falhou: as rodadas automáticas estão sendo puladas. */
  workerBroken(): boolean;
}

/** Sem worker (testes, SSR): a descoberta roda na própria thread, depois de um microtask. */
const INLINE_DISCOVERY: DiscoveryRunner = {
  run: async (input) => { await Promise.resolve(); return discover(input); },
  workerBroken: () => false,
};

export interface LabDeps {
  store: TickStore;
  /** Relógio em ms. */
  now(): number;
  /** Seed do grupo de controle (testes). Padrão: o relógio no nascimento do engine. */
  seed?: number;
  /**
   * Recálculo de dígitos fora da thread principal (o runtime passa o worker, dívida 46).
   * Ausente: o cálculo roda síncrono dentro do tick.
   */
  digitCompute?: (input: DigitComputeInput) => Promise<DigitLabView>;
  /** Runner da descoberta; ausente = na própria thread. */
  discovery?: DiscoveryRunner;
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
  private symCache: Record<string, { version: number; cfgVersion: number; bookVersion: number; view: SymView }> = {};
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
  private bridge: RealBridge | null = null;
  private pendingMode: LabMode | null = null;
  /** Padrão (id) que o usuário confirmou operar no real sem estar APROVADO com margem > 0 (item 12). */
  private realAck: string | null = null;
  private pause = new VolatilityPause();
  /** Contadores de loss virtual por padrão (sym × contrato × padrão). */
  private vl: VirtualLossTracker;
  /** Automático: padrões que dispararam com a porta fechada, liquidados no próximo tick do sym. */
  private vlPending: Record<string, string[]> = {};
  /** Análise de dígitos das 7 volatilidades (spec dígitos 4.4); roda nos dois modos. */
  private digitAnalyzer: DigitLabAnalyzer;
  /** Último ranking de dígitos de cada sym (a identidade muda só quando recalcula). */
  private digitViews: Record<string, DigitLabView> = {};

  constructor(cfg: LabConfig, private deps: LabDeps) {
    this.cfg = clampLabConfig(cfg);
    this.lastFlushAt = deps.now();
    this.ledger = new PaperLedger(this.cfg.paperBalanceStart);
    this.operator = new PaperOperator(this.ledger);
    this.operator.setAuto(this.cfg.exec === 'auto');
    this.control = new ControlGroup(deps.seed ?? (Math.floor(deps.now()) >>> 0));
    this.vl = new VirtualLossTracker(vlConfigOf(this.cfg));
    this.digitAnalyzer = new DigitLabAnalyzer(this, digitSettingsOf(this.cfg));
  }

  getConfig(): LabConfig { return this.cfg; }

  updateConfig(partial: Partial<LabConfig>): void {
    const prevKeys = activeContractKeys(this.cfg);
    const prevMode = this.cfg.analysisMode;
    this.cfg = clampLabConfig({ ...this.cfg, ...partial });
    this.cfgVersion++;
    this.operator.setAuto(this.cfg.exec === 'auto');
    this.vl.configure(vlConfigOf(this.cfg));
    this.digitAnalyzer.configure(digitSettingsOf(this.cfg));
    // o modo que opera mudou: a seleção manual da outra família não pode mais operar (sem ciclo aberto)
    if (prevMode !== this.cfg.analysisMode) {
      const sel = this.operator.selection;
      if (sel && patternFamily(sel.pattern) !== this.cfg.analysisMode && this.operator.clear().ok) this.touchPaper();
    }
    if (this.cfg.exec !== 'auto' || !this.cfg.vlOn) this.vlPending = {};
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
      if (this.releaseInactiveSelection()) this.touchPaper();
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
    // seleção restaurada de uma sessão anterior: o buffer de resultados volta com os últimos dígitos
    this.operator.prime(sym, sorted.slice(-8).map(t => t.digit));
    this.lastEpoch[sym] = sorted.length ? sorted[sorted.length - 1].epoch : -Infinity;
    if (sorted.length && this.book.cutUncut(sym, sorted[sorted.length - 1].epoch)) this.touchLab(false);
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
    const triggered = this.runLab(t);
    try {
      this.runPaper(t, triggered);
    } catch {
      // a ponte do real chama código da página: falha nela nunca pode parar a gravação dos ticks
    }
    this.runDigits(t.sym);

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

  /** Ticks ao vivo recebidos do sym (contador monotônico; o modo por dígitos recalcula por ele). */
  getTickSeq(sym: string): number {
    return this.tickSeq[sym] ?? 0;
  }

  /** Ticks guardados no histórico do sym. */
  getHistorySize(sym: string): number {
    return this.history[sym]?.length ?? 0;
  }

  /** Payout (lucro por $1) da proposal do contrato; null = indisponível. */
  getPayout(sym: string, key: string): number | null {
    return this.payouts[sym]?.[key] ?? null;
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
    // o dia local entra na assinatura: as colunas "hoje" viram na meia-noite sem esperar tick (#38)
    const day = new Date(this.deps.now()).toDateString();
    const sig = `${day}|${this.cfgVersion}|${this.paperVersion}|${this.labVersion}|${this.discovering ? 1 : 0}|` + [...syms].map(s => `${s}:${this.symVersion[s] ?? 0}`).join(',');
    // `exec` (pausas que expiram, status) é recalculado a cada chamada; o resto vem do cache
    if (this.viewCache && this.viewCache.sig === sig) return { ...this.viewCache.view, exec: this.buildExecView() };
    const out: Record<string, SymView> = {};
    for (const s of syms) out[s] = this.symView(s);
    const view: LabView = { syms: out, keys: activeContractKeys(this.cfg), windowSize: this.cfg.windowSize, paper: this.buildPaperView(), digits: Object.fromEntries(MARKETS.map(m => [m.sym, this.buildDigitSymView(m.sym)])), cost: this.buildCostRows(), generated: this.buildGeneratedView(), exec: this.buildExecView() };
    this.viewCache = { sig, view };
    return view;
  }

  // ── papel operacional (manual) ──

  /** Trava volatilidade × contrato × padrão para operar em papel. */
  selectManual(sel: OperatorSelection, opts: { confirmUnvalidated?: boolean } = {}): { ok: true } | { ok: false; reason: string; needsConfirm?: boolean } {
    if (!MARKETS.some(m => m.sym === sel.sym)) return { ok: false, reason: 'Volatilidade desconhecida.' };
    if (!activeContractKeys(this.cfg).includes(sel.key)) return { ok: false, reason: 'Contrato fora dos contratos ativos.' };
    const fam = patternFamily(sel.pattern);
    if (fam !== this.cfg.analysisMode) {
      return { ok: false, reason: fam === 'digits' ? 'Padrão de dígito: troque para o modo Dígitos.' : 'Padrão W/L: troque para o modo W/L.' };
    }
    if (fam === 'wl') {
      const bad = validatePattern(sel.pattern, this.cfg.minLen, this.cfg.maxLen);
      if (bad) return { ok: false, reason: bad };
    }
    const pat = fam === 'digits' ? sel.pattern : normalizePattern(sel.pattern);
    const id = patternId(sel.sym, sel.key, pat);
    if (fam === 'digits' && this.operator.mode === 'REAL' && !this.realSafe(id)) {
      return { ok: false, reason: DIGIT_REAL_NEEDS_APPROVED };
    }
    if (this.operator.mode === 'REAL' && !this.realSafe(id)) {
      if (!opts.confirmUnvalidated) return { ok: false, needsConfirm: true, reason: this.unvalidatedText(sel.sym, sel.key, pat) };
    }
    const r = this.operator.select(sel, this.getDigits(sel.sym).slice(-8));
    if (r.ok) {
      this.realAck = opts.confirmUnvalidated ? id : null;
      this.touchPaper();
    }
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
    // um ciclo REAL em andamento não é do papel: ZERAR PAPEL não o solta
    if (this.operator.mode === 'PAPEL') this.operator.resetCycle();
    this.touchPaper();
  }

  /** CSV do log do laboratório (padrões operados e controle), mais novo primeiro. */
  exportTradesCSV(opts: LabCsvOptions = {}): string {
    const all = [...this.ledger.records, ...this.operator.realRecords, ...this.control.records].sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
    return exportLabTradesCSV(all, opts);
  }

  /** Papel operacional e controle no mesmo snapshot, para o comparativo valer entre sessões. */
  snapshotPaper() { return { ...this.ledger.snapshot(), control: this.control.snapshot(), real: this.operator.snapshotReal(), operator: this.operator.snapshotState() }; }

  restorePaper(snap: unknown): void {
    this.ledger.restore(snap);
    if (snap && typeof snap === 'object') {
      this.control.restore((snap as { control?: unknown }).control);
      this.operator.restoreReal((snap as { real?: unknown }).real);
      this.operator.restoreState((snap as { operator?: unknown }).operator);
      // a config pode ter mudado desde a gravação (#38): mesmas travas do selectManual. O livro não é
      // checado aqui: no automático o abandonStaleCycle solta o ciclo de padrão que saiu dele.
      const sel = this.operator.selection;
      if (sel && (!MARKETS.some(m => m.sym === sel.sym) || !activeContractKeys(this.cfg).includes(sel.key)
        || patternFamily(sel.pattern) !== this.cfg.analysisMode
        || (patternFamily(sel.pattern) === 'wl' && validatePattern(sel.pattern, this.cfg.minLen, this.cfg.maxLen)))) this.operator.dropRestored();
    }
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
  /** "Analisar agora" do modo Dígitos: recalcula as 7 volatilidades e indica. */
  analyzeDigitsNow(): void {
    for (const m of MARKETS) this.runDigits(m.sym, true);
    this.notify();
  }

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
    return serializePatterns(this.book.list().filter((p): p is LabPattern & { origin: 'gerado' | 'manual' } => p.origin !== 'digitos'));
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
    if (!key) {
      if (sym) { this.vl.resetSym(sym); delete this.vlPending[sym]; } else { this.vl.resetAll(); this.vlPending = {}; }
    }
    this.book.clear({ sym, key });
    this.validator.prune(new Set(this.book.list().map(p => p.id))); // só some o estado dos padrões apagados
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

  /**
   * Recalcula o ranking de dígitos do sym quando o analisador decide. Com `deps.digitCompute` (worker)
   * o cálculo sai da thread principal e o resultado chega depois (dívida 46); sem ele é síncrono.
   */
  private runDigits(sym: string, force = false): void {
    try {
      const job = this.digitAnalyzer.request(sym, force);
      if (!job) return;
      const compute = this.deps.digitCompute;
      if (!compute) {
        this.applyDigits(job, computeDigitView(job.input));
        return;
      }
      const gen = this.dataGen;
      const settle = (v: DigitLabView | null) => {
        if (v && gen === this.dataGen && this.applyDigits(job, v)) this.notify();
        else this.digitAnalyzer.abort(job); // LIMPAR no meio (dados apagados), falha ou config nova
        if (this.digitAnalyzer.takeRerun(sym)) this.runDigits(sym, true);
      };
      compute(job.input).then(settle, () => settle(null));
    } catch {
      // a análise de dígitos nunca pode parar a gravação dos ticks
    }
  }

  /** Grava o ranking e indica os candidatos ao livro; false = resultado descartado (config mudou). */
  private applyDigits(job: DigitJob, v: DigitLabView): boolean {
    try {
      if (!this.digitAnalyzer.commit(job, v)) return false;
      const sym = job.sym;
      this.digitViews[sym] = v;
      this.bump(sym);
      const picks = nominate(v.rows, {
        minCycles: this.cfg.digitMinCycles, perSym: DIGIT_PICKS_PER_SYM,
        quotaLeft: this.cfg.digitMaxActive - this.book.digitActiveCount(),
        payoutSource: v.payoutSource,
        inBook: (key, seq) => this.book.get(patternId(sym, key, seq)) !== undefined,
      });
      const ctx = this.ingestCtx();
      let added = 0;
      for (const r of picks) if (this.book.addDigit(sym, r.key, r.seq, ctx)) added++;
      if (added) this.touchLab(false);
      return true;
    } catch {
      return false;
    }
  }

  private buildDigitSymView(sym: string): DigitSymView {
    const v = this.digitViews[sym];
    const byPair = new Map((v?.rows ?? []).map(r => [`${r.key}|${r.seq}`, r]));
    const last = (this.history[sym] ?? []).slice(-2).map(t => t.digit);
    const patterns: DigitPatternRow[] = this.book.list()
      .filter(p => p.sym === sym && p.origin === 'digitos' && (p.status === 'candidato' || p.status === 'em_prova' || p.status === 'aprovado' || p.status === 'em_queda'))
      .map((p): DigitPatternRow => {
        const r = byPair.get(`${p.key}|${p.pattern}`);
        const e = p.validation.entries;
        return {
          id: p.id, key: p.key, seq: p.pattern, status: p.status,
          cycles: r?.total.cycles ?? null,
          profit: [r?.discovery?.profit ?? null, r?.selection?.profit ?? null, r?.validation?.profit ?? null],
          validationEntries: e, validatedAccuracy: e ? p.validation.wins / e : null,
          forming: last.length === 2 && last[0] === p.pattern.charCodeAt(0) - 48 && last[1] === p.pattern.charCodeAt(1) - 48,
        };
      });
    const ORDER: Record<string, number> = { aprovado: 0, em_queda: 1, em_prova: 2, candidato: 3 };
    patterns.sort((a, b) => (ORDER[a.status] - ORDER[b.status]) || ((b.profit[1] ?? -Infinity) - (a.profit[1] ?? -Infinity)));
    const ticks = v?.ticks ?? 0;
    const neededTicks = v?.neededTicks ?? 0;
    let reason: string | null = null;
    if (!patterns.length) {
      if (!v) reason = 'Aguardando a primeira análise.';
      else if (v.reason) reason = v.reason;
      else if (v.payoutSource === 'fixo') reason = 'Payout fixo: indicação desligada.';
      else if (ticks < neededTicks) reason = `Histórico curto: ${ticks} ticks; para ${this.cfg.digitMinCycles} ciclos por sequência são precisos cerca de ${neededTicks}.`;
      else if (this.book.digitActiveCount() >= this.cfg.digitMaxActive) reason = 'Cota de padrões de dígito cheia.';
      else reason = 'Nenhuma sequência consistente nos três períodos.';
    }
    return { sym, ticks, neededTicks, payoutSource: v?.payoutSource ?? (this.cfg.digitPayout === null ? 'real' : 'fixo'), patterns, reason };
  }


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

  /** Devolve os padrões que dispararam neste tick (a entrada é o próximo tick). */
  private runLab(t: LabTick): string[] {
    try {
      return this.runLabUnsafe(t);
    } catch {
      // falha no laboratório nunca pode impedir a gravação dos ticks nem a atualização do painel
      return [];
    }
  }

  private runLabUnsafe(t: LabTick): string[] {
    let triggered: string[] = [];
    const structure = this.book.structure();
    if (structure !== this.prunedStructure) {
      this.prunedStructure = structure;
      this.validator.prune(new Set(this.book.list().map(p => p.id)));
    }
    if (this.book.validating(t.sym).length) {
      const r = this.validator.onTick(t.sym, t.epoch, t.digit, {
        book: this.book, cfg: this.cfg, activeKeys: new Set(activeContractKeys(this.cfg)),
        payoutFor: (key) => this.payouts[t.sym]?.[key] ?? null,
        seq: this.tickSeq[t.sym] ?? 0, now: this.deps.now(),
      });
      if (r.changes) this.touchLab(false);
      triggered = r.triggered;
    }
    this.ticksSinceDiscovery++;
    if (this.cfg.discoveryOn && this.ticksSinceDiscovery >= this.cfg.discoverEvery) {
      this.ticksSinceDiscovery = 0;
      void this.runDiscoveryRound(true);
    }
    return triggered;
  }

  private runDiscoveryRound(auto = false): Promise<void> {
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
        const result = await (this.deps.discovery ?? INLINE_DISCOVERY).run({
          histories, keys: activeContractKeys(cfg), minLen: cfg.minLen, maxLen: cfg.maxLen,
          maxGales: cfg.maxGales, bhMinOcc: cfg.bhMinOcc, q: cfg.bhQ,
        }, { auto });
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
      discoveryOn: cfg.discoveryOn, running: this.discovering !== null, workerBroken: (this.deps.discovery ?? INLINE_DISCOVERY).workerBroken(), round: this.round, patterns, counts,
      rejectionsTotal: this.book.totalRejections(), discardedNoPayout: discarded, digits,
    };
  }

  private heldReason: string | null = null;
  private prunedStructure = -1;

  /** Liga/solta a trava do clássico conforme o ciclo REAL (só chama a ponte quando muda). */
  private syncHold(): void {
    const want = this.operator.mode === 'REAL' && this.operator.isLocked() ? 'Ciclo REAL do laboratório em andamento: espere terminar.' : null;
    if (want === this.heldReason) return;
    this.heldReason = want;
    this.bridge?.holdClassic(want);
  }

  private touchPaper(): void {
    this.syncHold();
    this.paperVersion++;
    this.paperDirty = true;
    this.notify();
  }

  /** Contexto do operador para um tick/instante: payout do contrato, parâmetros e ponte do REAL. */
  private operatorCtx(sym: string, key: string | null, seq: number, now: string) {
    const cfg = this.cfg;
    return {
      payout: key ? (this.payouts[sym]?.[key] ?? null) : null,
      params: { stake: cfg.stake, galeMult: cfg.galeMult, maxGales: cfg.maxGales, stopWin: cfg.stopWin, stopLoss: cfg.stopLoss },
      now, seq,
      metaFor: (sel: OperatorSelection) => this.withVirtualLoss(this.withValidation(this.buildPatternMeta(sel), sel), sel),
      entryGate: (sel: OperatorSelection) => this.vl.isOpen(patternId(sel.sym, sel.key, sel.pattern)),
      onVirtual: (sel: OperatorSelection, win: boolean) => this.vl.recordVirtual(patternId(sel.sym, sel.key, sel.pattern), win),
      onEntryOpened: (sel: OperatorSelection, galeLevel: number) => {
        if (galeLevel === 0) this.vl.onCycleOpen(patternId(sel.sym, sel.key, sel.pattern));
      },
      fireReal: (req: RealEntryRequest) => this.bridge?.fire(req) ?? false,
      realGate: () => (this.bridge ? (this.manualRealBlock() ?? this.bridge.gate()) : 'Ponte com o engine real indisponível.'),
    };
  }

  private pauseCfg() {
    return { on: this.cfg.pauseOn, trigger: this.cfg.pauseTrigger, losses: this.cfg.pauseLosses, minutes: this.cfg.pauseMinutes };
  }

  /** Automático: formações barradas no tick anterior viram loss/win virtual com este dígito. */
  private settleVirtual(t: LabTick): void {
    const ids = this.vlPending[t.sym];
    if (!ids?.length) return;
    delete this.vlPending[t.sym];
    for (const id of ids) this.vl.recordVirtual(id, outcomeOf(t.digit, id.split('|')[1]));
  }

  /**
   * Automático fora de ciclo: os padrões disparados com a porta fechada ficam para o tick seguinte
   * (formação virtual) e saem da escolha. No gale nada é barrado (`isRecovery` do clássico), mas as
   * formações dos outros padrões com a porta fechada seguem contando (LV5: todo padrão do livro).
   */
  private gateVirtual(sym: string, triggered: string[]): string[] {
    if (!this.cfg.vlOn) return triggered;
    const open: string[] = [];
    const closed: string[] = [];
    for (const id of triggered) (this.vl.isOpen(id) ? open : closed).push(id);
    if (this.operator.galeLevel > 0) {
      const sel = this.operator.selection;
      const cur = sel ? patternId(sel.sym, sel.key, sel.pattern) : null;
      const others = closed.filter(id => id !== cur);
      if (others.length) this.vlPending[sym] = others;
      return triggered;
    }
    if (closed.length) this.vlPending[sym] = closed;
    return open;
  }

  /** Fim de ciclo (liquidação com o gale de volta ao 0): no `recover`, o estouro fecha a porta. */
  private endVirtualCycle(rec: LabTradeRecord): void {
    if (this.operator.galeLevel === 0) this.vl.onCycleEnd(patternId(rec.sym, rec.key, rec.pattern), this.operator.lastBust);
  }

  private withVirtualLoss(meta: LabTradeMeta, sel: OperatorSelection): LabTradeMeta {
    if (!this.cfg.vlOn) return meta;
    return { ...meta, vlCount: this.vl.progress(patternId(sel.sym, sel.key, sel.pattern)).count };
  }

  private runPaper(t: LabTick, triggered: string[] = []): void {
    const seq = this.tickSeq[t.sym] ?? 0;
    const nowMs = this.deps.now();
    const now = new Date(nowMs).toISOString();
    const cfg = this.cfg;
    const op = this.operator;
    const sel0 = op.selection;
    this.settleVirtual(t);
    const rec = op.onTick(t.sym, t.digit, this.operatorCtx(t.sym, sel0 && sel0.sym === t.sym ? sel0.key : null, seq, now));
    if (rec) this.pause.onResult(rec.sym, { loss: rec.result === 'LOSS', bust: op.lastBust }, nowMs, this.pauseCfg());
    if (rec) this.endVirtualCycle(rec);
    if (rec) this.afterCycle();
    if (cfg.exec === 'auto') this.abandonStaleCycle();
    if (cfg.exec === 'auto') triggered = this.gateVirtual(t.sym, triggered);
    let opened = false;
    if (cfg.exec === 'auto') opened = this.autoPick(t, triggered, seq, now, nowMs);
    if (opened) this.touchPaper();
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
    // A entrada manual abre dentro de op.onTick sem passar por touchPaper: a trava do clássico tem
    // de ligar já na primeira ordem REAL (syncHold só chama a ponte quando o motivo muda).
    else this.syncHold();
  }

  /**
   * Automático no meio do gale: se o padrão travado saiu do livro ou do status que o modo aceita
   * (REAL: APROVADO; papel: APROVADO, EM PROVA ou EM QUEDA), ele nunca mais dispararia e o ciclo
   * ficaria preso. Encerra o ciclo (no real, zera também o gale do clássico).
   */
  private abandonStaleCycle(): void {
    const op = this.operator;
    const sel = op.selection;
    if (!sel || op.galeLevel === 0 || op.hasPending()) return;
    const st = this.book.get(patternId(sel.sym, sel.key, sel.pattern))?.status;
    const ok = op.mode === 'REAL' ? st === 'aprovado' : st === 'aprovado' || st === 'em_prova' || st === 'em_queda';
    if (ok) return;
    this.endCycle();
  }

  /** Automático: escolhe entre os padrões que dispararam agora (D48); no gale só reentra o alvo travado. */
  private autoPick(t: LabTick, triggered: string[], seq: number, now: string, nowMs: number): boolean {
    const op = this.operator;
    if (!triggered.length || op.phase() === 'pending' || op.stopReason) return false;
    const sel = op.selection;
    if (op.galeLevel > 0 && sel) {
      if (sel.sym !== t.sym || !triggered.includes(patternId(sel.sym, sel.key, sel.pattern))) return false;
      // pausa por losses no meio do gale (#35, escolha do usuário): o ciclo espera a pausa acabar
      if (this.pause.isPaused(sel.sym, nowMs)) return false;
      return op.adopt(sel, t.digit, this.operatorCtx(t.sym, sel.key, seq, now)).ok;
    }
    const cfg = this.cfg;
    const pick = selectEntry(this.autoCandidates(), triggered, {
      mode: op.mode, top: cfg.autoTop, minAdvantagePts: cfg.autoMinAdvantagePts, maxBusts: cfg.autoMaxBusts,
      maxLossStreak: cfg.autoMaxLossStreak, onlyContract: cfg.autoOnlyContract,
      lowestCostPairs: this.lowestCostPairs(), preferLowestCost: cfg.preferLowestCost,
      isPaused: (s) => this.pause.isPaused(s, nowMs),
    });
    if (!pick || pick.sym !== t.sym) return false;
    return op.adopt({ sym: pick.sym, key: pick.key, pattern: pick.pattern }, t.digit, this.operatorCtx(t.sym, pick.key, seq, now)).ok;
  }

  /** Pares sym|contrato entre os N de menor custo (filtro opcional do automático). */
  private lowestCostPairs(): Set<string> | null {
    const n = this.cfg.onlyLowestCostN;
    if (!n) return null;
    return new Set(this.payoutCostTable().filter(r => r.costPer1 !== null).slice(0, n).map(r => `${r.sym}|${r.key}`));
  }

  /** Candidatos do automático: todo padrão do livro com as métricas VALIDADAS (D48). */
  private autoCandidates(): AutoCandidate[] {
    return this.book.list().filter(p => patternFamily(p.pattern) === this.cfg.analysisMode).map((p): AutoCandidate => {
      const m = this.validatedMetrics(p);
      return {
        id: p.id, sym: p.sym, key: p.key, pattern: p.pattern, status: p.status,
        validatedMargin: m.margin, advantagePts: m.accuracy === null ? 0 : (m.accuracy - theoreticalP(p.key)) * 100,
        busts: p.validation.busts, maxLossStreak: validationStreaks(p.validation).max,
        costPer1: this.costFor(p.sym, p.key), payout: this.payouts[p.sym]?.[p.key] ?? null,
      };
    });
  }

  private validatedMetrics(p: LabPattern): { accuracy: number | null; wilson: number | null; margin: number | null; expectation: number | null } {
    const v = p.validation;
    if (!v.entries) return { accuracy: null, wilson: null, margin: null, expectation: null };
    const wilson = wilsonLowerBound(v.wins, v.entries, this.cfg.z);
    const be = breakEven(this.payouts[p.sym]?.[p.key] ?? null) ?? p.lastP0;
    return {
      accuracy: v.wins / v.entries, wilson,
      margin: be === null ? null : wilson - be,
      expectation: be === null ? null : wilson * (1 / be - 1) - (1 - wilson),
    };
  }

  /** Padrão do livro: o log leva status, entradas de validação, LLR e a margem VALIDADA (item 18). */
  private withValidation(meta: LabTradeMeta, sel: OperatorSelection): LabTradeMeta {
    const p = this.book.get(patternId(sel.sym, sel.key, sel.pattern));
    if (!p) return meta;
    const m = this.validatedMetrics(p);
    return {
      ...meta,
      status: p.status,
      validationEntries: p.validation.entries,
      llr: p.validation.llr,
      ...(m.margin !== null ? { margin: m.margin, marginKind: 'validada' as const, expectationPer1: m.expectation, wilson: m.wilson } : {}),
    };
  }

  // ── execução: modo, ponte do real e pausa (D45–D49) ──

  setRealBridge(bridge: RealBridge | null): void {
    if (this.bridge && this.bridge !== bridge) this.bridge.holdClassic(null);
    this.bridge = bridge;
    this.heldReason = null;
    this.syncHold();
    this.touchPaper();
  }

  /** Pode operar real sem confirmação extra: APROVADO com margem validada > 0 (spec 5.4 e item 12). */
  private realSafe(id: string): boolean {
    const p = this.book.get(id);
    if (!p || p.status !== 'aprovado') return false;
    const m = this.validatedMetrics(p).margin;
    return m !== null && m > 0;
  }

  private unvalidatedText(sym: string, key: string, pattern: string): string {
    const exp = this.windowStats(sym, key, pattern)?.expectationPer1 ?? null;
    const est = exp === null ? 'indisponível' : `${formatCents(exp)} por $1`;
    return `Padrão sem validação fora da amostra. Expectativa estimada: ${est}. Confirmar?`;
  }

  /** Manual REAL: o padrão travado ainda pode operar (aprovado com margem > 0, ou confirmado pelo usuário). */
  private manualRealBlock(): string | null {
    const op = this.operator;
    const sel = op.selection;
    if (this.cfg.exec !== 'manual' || op.mode !== 'REAL' || !sel || op.galeLevel > 0) return null;
    const id = patternId(sel.sym, sel.key, sel.pattern);
    if (this.realSafe(id)) return null;
    if (patternFamily(sel.pattern) === 'digits') return DIGIT_REAL_NEEDS_APPROVED;
    if (this.realAck === id) return null;
    return 'Padrão sem validação ou fora de APROVADO com margem positiva: escolha-o de novo e confirme para operar no real.';
  }

  /**
   * Encerra o ciclo de gale (sem entrada aberta). No real também zera o gale do engine clássico, para
   * o próximo ciclo começar no stake base dos dois lados.
   */
  endCycle(): { ok: true } | { ok: false; reason: string } {
    const op = this.operator;
    if (op.hasPending()) return { ok: false, reason: 'Entrada aberta: espere a liquidação.' };
    const wasReal = op.mode === 'REAL';
    const hadCycle = op.galeLevel > 0;
    op.endCycle();
    if (wasReal && hadCycle) this.bridge?.resetGale();
    this.afterCycle();
    this.touchPaper();
    return { ok: true };
  }

  /** Troca PAPEL × REAL. REAL exige a ponte disponível; no meio de um ciclo só vale quando ele termina. */
  /** Por que não trocar o modo que opera agora; null = pode (spec dígitos D5 e D8). */
  analysisModeBlock(mode: LabConfig['analysisMode']): string | null {
    if (mode === this.cfg.analysisMode) return null;
    const op = this.operator;
    if (op.hasPending() || op.galeLevel > 0) return 'Ciclo em andamento: termine o gale antes de trocar de modo.';
    return null;
  }

  requestMode(mode: LabMode, opts: { confirmUnvalidated?: boolean } = {}): { ok: true; applied: boolean } | { ok: false; reason: string; needsConfirm?: boolean } {
    const op = this.operator;
    if (mode === 'REAL') {
      if (!this.bridge) return { ok: false, reason: 'Ponte com o engine real indisponível.' };
      const why = this.bridge.available();
      if (why) return { ok: false, reason: why };
      // item 12: padrão manual travado sem validação exige a confirmação específica
      const sel = op.selection;
      if (this.cfg.exec === 'manual' && sel && op.mode !== 'REAL') {
        const id = patternId(sel.sym, sel.key, sel.pattern);
        if (patternFamily(sel.pattern) === 'digits' && !this.realSafe(id)) return { ok: false, reason: DIGIT_REAL_NEEDS_APPROVED };
        if (!this.realSafe(id) && this.realAck !== id) {
          if (!opts.confirmUnvalidated) return { ok: false, needsConfirm: true, reason: this.unvalidatedText(sel.sym, sel.key, sel.pattern) };
          this.realAck = id;
        }
      }
    } else if (op.mode === 'REAL' && op.galeLevel > 0 && !op.hasPending()) {
      // voltar ao papel no meio do gale real (sem entrada aberta): encerra o ciclo já
      op.endCycle();
      this.bridge?.resetGale();
    }
    if (mode === this.operator.mode) {
      this.pendingMode = null;
      this.touchPaper();
      return { ok: true, applied: true };
    }
    if (this.operator.setMode(mode)) {
      this.pendingMode = null;
      this.touchPaper();
      return { ok: true, applied: true };
    }
    this.pendingMode = mode;
    this.touchPaper();
    return { ok: true, applied: false };
  }

  /** O engine clássico liquidou a entrada real pedida: grava o registro e segue o ciclo. */
  recordRealResult(res: Omit<ExternalResult, 'now'>): LabTradeRecord | null {
    const sel = this.operator.selection;
    if (!sel) return null;
    const nowMs = this.deps.now();
    const now = new Date(nowMs).toISOString();
    const rec = this.operator.settleExternal({ ...res, now }, this.operatorCtx(sel.sym, sel.key, this.tickSeq[sel.sym] ?? 0, now));
    if (!rec) return null;
    this.pause.onResult(rec.sym, { loss: rec.result === 'LOSS', bust: this.operator.lastBust }, nowMs, this.pauseCfg());
    if (this.operator.lastBust) this.bridge?.resetGale();
    this.endVirtualCycle(rec);
    this.afterCycle();
    this.touchPaper();
    return rec;
  }

  /**
   * O contrato real que passou do timeout liquidou depois: segue o ciclo normal (gale, estouro, pausa)
   * se a entrada ainda puder ser recolocada; senão só entra no log do real.
   */
  recordLateRealResult(res: Omit<ExternalResult, 'now'>): LabTradeRecord | null {
    if (this.operator.restoreAborted()) return this.recordRealResult(res);
    const now = new Date(this.deps.now()).toISOString();
    const sel = this.operator.selection;
    const rec = this.operator.logLate({ ...res, now }, this.operatorCtx(sel?.sym ?? '', sel?.key ?? null, 0, now));
    if (rec) this.touchPaper();
    return rec;
  }

  /** A compra real falhou ou foi cancelada: libera a pendência sem contar gale nem estouro. */
  realAborted(opts: { late?: boolean } = {}): void {
    this.operator.abortExternal(opts.late === true);
    this.afterCycle();
    this.touchPaper();
  }

  releasePause(sym: string): void {
    this.pause.release(sym);
    this.touchPaper();
  }

  /** Fim de ciclo: aplica a troca de modo pedida e solta a seleção do automático. */
  private afterCycle(): void {
    const op = this.operator;
    if (this.pendingMode && !op.isLocked()) {
      const target = this.pendingMode;
      this.pendingMode = null;
      if (target !== 'REAL' || (this.bridge && this.bridge.available() === null)) op.setMode(target);
    }
    if (this.cfg.exec === 'auto' && !op.isLocked() && op.selection && op.phase() === 'waiting') op.clear();
    this.releaseInactiveSelection();
  }

  /**
   * Seleção de contrato desativado (#17): sem ciclo aberto é solta já; no meio do gale o ciclo termina
   * como começou (D29, com o payout guardado) e ela é solta no fim dele.
   */
  private releaseInactiveSelection(): boolean {
    const sel = this.operator.selection;
    if (!sel || this.operator.isLocked() || activeContractKeys(this.cfg).includes(sel.key)) return false;
    return this.operator.clear().ok;
  }

  private buildExecView(): ExecView {
    const op = this.operator;
    const nowMs = this.deps.now();
    const sel = op.selection;
    let status: string;
    const vlWait = this.cfg.vlOn && sel && op.galeLevel === 0 && op.phase() === 'waiting'
      ? this.vl.progress(patternId(sel.sym, sel.key, sel.pattern)) : null;
    if (this.cfg.exec === 'manual' && sel && vlWait && !vlWait.open) {
      status = `Aguardando loss virtual: ${vlWait.count} de ${vlWait.need} (${sel.sym})`;
    } else if (this.cfg.exec === 'manual') {
      status = sel ? `Manual: ${sel.sym} · ${sel.pattern}` : 'Manual: escolha um padrão';
    } else if (op.stopReason) {
      status = op.stopReason;
    } else if (op.phase() === 'pending' && sel) {
      status = `Operando ${sel.sym} · ${sel.pattern}`;
    } else if (op.galeLevel > 0 && sel && this.pause.isPaused(sel.sym, nowMs)) {
      status = `Gale ${op.galeLevel} em pausa: ${sel.sym} volta em ${Math.ceil(this.pause.remainingMs(sel.sym, nowMs) / 1000)} s`;
    } else if (op.galeLevel > 0 && sel) {
      status = `Gale ${op.galeLevel}: aguardando ${sel.pattern} em ${sel.sym}`;
    } else {
      status = this.autoCandidates().some(c => eligibleForAuto(c, op.mode)) ? 'Aguardando disparo' : 'Aguardando padrão validado';
    }
    return {
      mode: op.mode, pendingMode: this.pendingMode, exec: this.cfg.exec, status, galeLevel: op.galeLevel,
      gateReason: op.mode === 'REAL' ? op.gateReason : null,
      pauses: this.pause.list(nowMs),
      realReady: this.bridge !== null && this.bridge.available() === null,
      virtualLoss: this.virtualLossView(),
    };
  }

  /** Manual: o padrão travado; automático: todos os padrões já contados. */
  private virtualLossView(): VirtualLossItem[] {
    if (!this.cfg.vlOn) return [];
    const item = (id: string): VirtualLossItem => {
      const [sym, key, pattern] = id.split('|');
      return { id, sym, key, pattern, ...this.vl.progress(id) };
    };
    if (this.cfg.exec === 'manual') {
      const sel = this.operator.selection;
      return sel ? [item(patternId(sel.sym, sel.key, sel.pattern))] : [];
    }
    return this.vl.list().map(v => item(v.id));
  }

  /** Métricas do item 18 no instante da entrada (a margem aqui é sempre ESTIMADA: fase sem validação). */
  private buildPatternMeta(sel: OperatorSelection): LabTradeMeta {
    if (patternFamily(sel.pattern) === 'digits') return this.buildDigitMeta(sel);
    const view = this.rankingView(sel.sym);
    const ranking = buildSymRanking(view, { topN: 1000, contractFilter: null, maxGales: this.cfg.maxGales, galeMult: this.cfg.galeMult }).exploratory;
    const idx = ranking.findIndex(r => r.key === sel.key && r.pattern === sel.pattern);
    const row = idx >= 0 ? ranking[idx] : null;
    // As métricas são sempre da janela atual (com o tick que completou o padrão); só a posição
    // e a origem vêm do ranking, que pode estar alguns ticks atrás (#21).
    const stats = this.windowStats(sel.sym, sel.key, sel.pattern);
    const origins: PatternOrigin[] = row?.origins ?? (this.manualFor(sel.key).includes(sel.pattern) ? ['manual'] : ['janela']);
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
      costPer1: this.costFor(sel.sym, sel.key),
      costRank: this.costRank(sel.sym, sel.key),
    };
  }

  /**
   * Sequência de dígito: métricas do último ranking de dígitos (histórico inteiro, dentro da amostra,
   * logo margem ESTIMADA); `rank` é a posição no ranking da volatilidade e `windowSize` os ticks analisados.
   */
  private buildDigitMeta(sel: OperatorSelection): LabTradeMeta {
    const v = this.digitViews[sel.sym];
    const idx = v ? v.rows.findIndex(r => r.key === sel.key && r.seq === sel.pattern) : -1;
    const st = idx >= 0 ? v!.rows[idx].total : null;
    const payout = this.payouts[sel.sym]?.[sel.key] ?? v?.payouts[sel.key] ?? null;
    const be = breakEven(payout);
    const wilson = st?.wilson ?? null;
    return {
      kind: 'padrao',
      origins: ['digitos'],
      status: null,
      rank: idx >= 0 ? idx + 1 : null,
      patternLen: sel.pattern.length,
      wilson,
      margin: wilson === null || be === null ? null : wilson - be,
      marginKind: 'estimada',
      expectationPer1: wilson === null || payout === null ? null : wilson * payout - (1 - wilson),
      windowSize: v?.ticks ?? 0,
      validationEntries: null,
      llr: null,
      costPer1: this.costFor(sel.sym, sel.key),
      costRank: this.costRank(sel.sym, sel.key),
    };
  }

  /**
   * SymView para a posição no ranking de uma entrada: reaproveita o último calculado (o que a
   * tela mostrou) se a config e o livro não mudaram, mesmo com ticks novos. Reconstruir no tick da
   * entrada custava ~2 ms dentro do `onTick` (#21).
   */
  private rankingView(sym: string): SymView {
    const cached = this.symCache[sym];
    if (cached && cached.cfgVersion === this.cfgVersion && cached.bookVersion === this.book.structure()) return cached.view;
    return this.symView(sym);
  }

  /** Métricas da janela de um padrão específico (null se a janela ainda não tem dígitos suficientes). */
  private windowStats(sym: string, key: string, pattern: string): ScoredStats | null {
    const h = this.history[sym] ?? [];
    if (h.length < this.cfg.windowSize + 1) return null;
    const look = toTape(h.slice(-(this.cfg.windowSize + pattern.length)).map(t => t.digit), key);
    const off = Math.max(0, look.length - this.cfg.windowSize);
    const tape = look.slice(off);
    // até `pattern.length` ticks antes da janela: conta o padrão que começa antes dela (#16)
    const st = scanPatterns(look, pattern.length, pattern.length, this.cfg.maxGales, off).get(pattern);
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
    const tot = this.ledger.totals();
    return {
      balance: this.ledger.balance, start: this.ledger.start, pnl: this.ledger.pnl(),
      today: this.ledger.summaryToday(this.deps.now()),
      selection: op.selection, phase: op.phase(), locked: op.isLocked(),
      galeLevel: op.galeLevel, curStake: op.curStake, busts: op.busts,
      skippedNoPayout: op.skippedNoPayout, stopReason: op.stopReason,
      records: recs.slice(0, PAPER_RECORDS_IN_VIEW),
      realRecords: op.realRecords.slice(0, PAPER_RECORDS_IN_VIEW),
      real: { today: op.realSummaryToday(this.deps.now()), byPattern: op.realByPattern(), pnl: op.realPnl(), totals: op.realTotals(), byContract: op.realByContract(this.deps.now()) },
      byPattern: this.ledger.byPattern(),
      operated: { entries: tot.entries, wins: tot.wins, hitRate: tot.entries ? tot.wins / tot.entries : null, unitPnl: tot.unitPnl },
      // Mesmo contrato, mesmo gale (item 9): só os pares sym × contrato que o papel operou.
      control: this.control.totalsFor([...new Set(this.ledger.byPattern().map(r => `${r.sym}|${r.key}`))]),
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
    // o livro entra no exploratório (gerados) e no PADRÃO FORMANDO dos validados
    const bookVersion = this.book.structure();
    if (cached && cached.version === version && cached.cfgVersion === this.cfgVersion && cached.bookVersion === bookVersion) return cached.view;
    const view = this.buildSymView(sym);
    this.symCache[sym] = { version, cfgVersion: this.cfgVersion, bookVersion, view };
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
    // até maxLen ticks antes da janela: padrão que começa antes dela conta se a entrada cair dentro (#16)
    const lookDigits = h.slice(-(cfg.windowSize + cfg.maxLen)).map(t => t.digit);
    const off = Math.max(0, lookDigits.length - cfg.windowSize);
    const keys = activeContractKeys(cfg);
    const contracts: ContractView[] = [];
    const rows: WindowPatternView[] = [];
    const formingBook: string[] = [];
    const book = this.book.list().filter(p => p.sym === sym && p.status !== 'reprovado' && patternFamily(p.pattern) === 'wl');

    for (const key of keys) {
      const payout = this.payouts[sym]?.[key] ?? null;
      const lookTape = toTape(lookDigits, key);
      const tape = lookTape.slice(off);
      const natural = naturalRate(tape);
      contracts.push({
        key, naturalRate: natural, theoretical: theoreticalP(key), payout,
        breakEven: breakEven(payout),
        tape: tape.slice(-TAPE_LEN).map(w => (w ? 'W' : 'L')).join(''),
        maxRawLossRun: rawMaxLossRun(tape),
      });
      if (collecting) continue;

      const scanned = scanPatterns(lookTape, cfg.minLen, cfg.maxLen, cfg.maxGales, off);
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
      // Exploratório = janela + candidatos + manuais (item 10B): gerados ainda sem aprovação entram
      // com as métricas da janela; o APROVADO tem a própria seção (Validados) e só ganha a etiqueta.
      for (const p of book) {
        if (p.key !== key) continue;
        if (isForming(tape, p.pattern)) formingBook.push(`${key}|${p.pattern}`);
        if (p.origin !== 'gerado') continue;
        const found = top.find(r => r.pattern === p.pattern);
        if (found) { found.origins = mergeOrigins(found.origins, ['gerado']); continue; }
        if (p.status === 'aprovado') continue;
        const st = scanned.get(p.pattern);
        const stats = st ? scorePattern(st, natural, payout, cfg.z) : emptyScored(natural, payout);
        top.push({ key, pattern: p.pattern, stats, forming: false, origins: ['gerado'] });
      }
      for (const r of top) r.forming = isForming(tape, r.pattern);
      rows.push(...top);
    }

    return {
      sym, collecting, historyCount: h.length,
      lastEpoch: h.length ? h[h.length - 1].epoch : null,
      contracts, windowPatterns: rows, formingBook,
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

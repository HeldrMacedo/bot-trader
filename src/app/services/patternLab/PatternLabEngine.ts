import { MARKETS } from '../derivMarkets';
import { ControlGroup, controlRate, CONTROL_RATE_WINDOW } from './control';
import { buildCostTable, formatCents, type CostTableRow } from './cost';
import { PaperOperator, stopLossRoom, type OperatorSelection, type RealEntryRequest, type ExternalResult } from './decision';
import { eligibleForAuto, selectEntry, type AutoCandidate } from './autoSelect';
import { VolatilityPause } from './pause';
import { VirtualLossTracker, vlConfigOf } from './virtualLoss';
import { PaperLedger, dayKey, exportLabTradesCSV, type LabCsvOptions } from './ledger';
import { activeContractKeys, clampLabConfig, outcomeOf, theoreticalP, validateContract } from './contracts';
import { MIN_DISCOVERY_HISTORY, discover, type DiscoveryInput, type DiscoveryResult } from './discovery';
import { PatternBook, patternId, validationStreaks, type LabPattern } from './lifecycle';
import { parseImport, serializePatterns } from './persistence';
import { ShadowValidator } from './validation';
import { wilsonLowerBound } from './stats';
import { rngHealth, type RngHealth } from './rngHealth';
import { buildSymRanking } from './ranking';
import { breakEven, naturalRate, normalizePattern, scanPatterns, scorePattern, toTape } from './patternMath';
import type { RealTrade } from './realTradeStore';
import type { TickStore } from './tickStore';
import { DigitLabAnalyzer, computeDigitView, digitSettingsOf, type DigitComputeInput, type DigitJob, type DigitLabView } from '../digitLab/DigitLabAnalyzer';
import { nominate, DIGIT_PICKS_PER_SYM } from '../digitLab/nominate';
import { patternFamily } from './patternKind';
import { validatePattern } from './patternMath';
import {
  buildDigitSymView, buildGeneratedView, buildPaperView, buildSymView, emptyScored, manualPatternsFor,
  type DigitSymView, type ExecView, type GeneratedView, type LabView, type PaperView, type SymView, type VirtualLossItem,
} from './labViews';
import { MAX_TICK_GAP_S, WINDOW_BUFFER, type LabMode, type LabConfig, type LabTick, type LabTradeMeta, type LabTradeRecord, type PatternOrigin, type ScoredStats } from './types';

export { WINDOW_BUFFER } from './types';
export type {
  ContractView, WindowPatternView, SymView, ExecView, VirtualLossItem, DigitPatternRow, DigitSymView,
  PaperView, GeneratedPatternView, GeneratedView, LabView,
} from './labViews';
export { compareWindowRows } from './labViews';
const FLUSH_EVERY_TICKS = 20;
const FLUSH_EVERY_MS = 5000;
const LAB_SAVE_EVERY_MS = 30_000;
/** Mudança de status grava logo, mas no máximo 1 vez a cada 5 s (o livro inteiro é serializado). */
const LAB_SAVE_MIN_GAP_MS = 5_000;

/**
 * Execução REAL vista pelo engine. Quem implementa é o `LabRealExecutor`, que compra direto na Deriv.
 * O engine decide o quê e quando, calcula stake e gale e conta o resultado; `fire` envia a ordem;
 * `gate` diz por que NÃO enviar agora (posse, conferência, stops, ordem aberta); `available` diz por que
 * o modo REAL não pode ser ligado.
 */
export interface RealBridge {
  fire(req: RealEntryRequest): boolean;
  /** `stake` = o da entrada pedida, para o stop loss. */
  gate(stake?: number): string | null;
  available(): string | null;
  /** Id estável (`acct`, nunca o token) da conta em que uma ordem sairia agora; null = sem conta ou sem canal de trading. */
  account(): string | null;
}

/** Sequência de dígito no REAL não tem o caminho de confirmação do W/L (spec dígitos 5.4, fase 2). */
export const DIGIT_REAL_NEEDS_APPROVED = 'Sequência de dígito no REAL só quando APROVADA com margem validada positiva.';

/** Regra fixa do item 13: vale também para cada gale do automático REAL. */
export const AUTO_REAL_NEEDS_APPROVED = 'Padrão fora de APROVADO com margem validada positiva: ciclo REAL encerrado.';
export const GENERATED_REAL_NEEDS_APPROVED = 'Padrão gerado só opera no REAL APROVADO com margem validada positiva: a prova não pode ser pulada.';
export const APPROVED_REAL_NEEDS_MARGIN = 'Padrão aprovado sem margem validada positiva agora: não opera no REAL até a margem voltar.';
export const FALLEN_REAL_BLOCKED = 'Padrão em queda, suspenso ou reprovado não opera no REAL, nem fixado.';
export const REAL_ACCOUNT_CHANGED = 'A conta mudou: confirme o REAL de novo nesta conta.';
export const REAL_NO_PAYOUT = 'Sem o payout atual do contrato: nenhuma ordem sai até ele voltar.';
export const REAL_ACCOUNT_OFFLINE = 'Canal de trading da conta confirmada fora do ar: nenhuma ordem sai.';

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

/** A confirmação do item 12 é do par conta × padrão. */
const ackKey = (account: string, id: string) => `${account}#${id}`;

const PAPER_STATE_KEY = 'bb2_lab_paper';
const LAB_STATE_KEY = 'lab_state_v1';

/**
 * Orquestrador do Laboratório de Padrões. Sem React, sem WebSocket, sem window.
 * Coleta os ticks, monta as views, roda a descoberta e a validação sombra, opera o papel e o REAL
 * (pela ponte) e a análise de dígitos.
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
  /** LIMPAR por volatilidade: a carga do histórico descarta o que foi pedido antes. */
  private clears: Record<string, number> = {};
  private bridge: RealBridge | null = null;
  private pendingMode: LabMode | null = null;
  /** Conta + padrão (`ackKey`) que o usuário confirmou operar no real sem estar APROVADO com margem > 0 (item 12). */
  private realAck: string | null = null;
  /** Conta + padrão do último pedido de confirmação do item 12: o "confirmar" da tela vale só para eles. */
  private ackAsked: string | null = null;
  /** Conta para a qual o usuário confirmou o REAL; null = autorização revogada (nenhuma ordem sai). */
  private realAccount: string | null = null;
  /** Por que o REAL foi desligado sem o usuário pedir; some no próximo pedido de modo. */
  private revoked: string | null = null;
  /** Liquidações REAL da conta carregada, por contrato: a base do resultado do dia e dos stops. */
  private realTrades = new Map<number, RealTrade>();
  private realLoadedFor: string | null = null;
  /** Bloco `real` de snapshots antigos: só é copiado adiante; as linhas migram para o registro durável. */
  private legacyReal: unknown = undefined;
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
    const prevExec = this.cfg.exec;
    if (partial.exec && this.execBlock(partial.exec)) partial = { ...partial, exec: this.cfg.exec };
    this.cfg = clampLabConfig({ ...this.cfg, ...partial });
    this.cfgVersion++;
    this.operator.setAuto(this.cfg.exec === 'auto');
    if (this.vl.configure(vlConfigOf(this.cfg))) this.dropVirtual();
    const digitsStale = this.digitAnalyzer.configure(digitSettingsOf(this.cfg));
    if (digitsStale) this.digitViews = {};
    // o modo que opera mudou: a seleção manual da outra família não pode mais operar (sem ciclo aberto)
    if (prevMode !== this.cfg.analysisMode) {
      if (!this.operator.isLocked()) this.operator.unfollowAborted(); // ordem em timeout era da outra família: o resultado tardio só entra no log
      const sel = this.operator.selection;
      if (sel && patternFamily(sel.pattern) !== this.cfg.analysisMode && this.operator.clear().ok) this.touchPaper();
    }
    if (this.cfg.exec !== 'auto' || !this.cfg.vlOn) this.dropAutoVirtual();
    if (prevExec !== this.cfg.exec && this.cfg.vlOn) this.primeSelection(); // os ticks contados no automático não formam de novo no manual
    // contrato desativado: o payout guardado dele envelhece; some (volta a ser coletado se reativar)
    const nowKeys = new Set(activeContractKeys(this.cfg));
    const removed = prevKeys.filter(k => !nowKeys.has(k));
    if (removed.length) {
      // no gale não: o ciclo segue (D29) e só o resultado tardio diz em que nível ele continua
      if (!this.operator.isLocked()) this.operator.unfollowAborted((s) => removed.includes(s.key));
      // exceção: o par do ciclo de gale em andamento no papel (D29: o ciclo termina como começou)
      const sel = this.operator.isLocked() ? this.operator.selection : null;
      for (const sym of Object.keys(this.payouts)) {
        for (const k of removed) if (!(sel && sel.sym === sym && sel.key === k)) delete this.payouts[sym][k];
        this.bump(sym);
      }
      this.payoutVersion++;
    }
    if (!this.operator.isLocked()) this.operator.unfollowAborted((s) => !this.operable(s.pattern)); // o resultado tardio não traz de volta o padrão solto
    if (this.releaseInactiveSelection()) this.touchPaper();
    if ('manualPatterns' in partial || 'contracts' in partial || 'differAll' in partial) this.syncManual();
    if (this.ledger.records.length === 0 && this.ledger.start !== this.cfg.paperBalanceStart) {
      this.ledger.reset(this.cfg.paperBalanceStart);
      this.touchPaper();
    }
    const keep = this.keepSize();
    for (const sym of Object.keys(this.history)) {
      const h = this.history[sym];
      const cut = h.length > keep;
      if (cut) {
        h.splice(0, h.length - keep);
        this.forgetDigits(sym); // a análise (ou o job em andamento) ainda conta os ticks cortados
      }
      if (digitsStale || cut) this.runDigits(sym, true); // sem esperar o próximo tick; com job em andamento, refaz quando ele voltar
    }
    this.notify();
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Payout (lucro por $1) da proposal de um contrato; null = indisponível. */
  setPayout(sym: string, key: string, ratio: number | null): void {
    const had = this.getPayout(sym, key) !== null;
    (this.payouts[sym] ??= {})[key] = ratio !== null && Number.isFinite(ratio) && ratio > 0 ? ratio : null;
    this.payoutVersion++;
    this.bump(sym);
    // payout que apareceu ou sumiu muda o ranking inteiro; a oscilação da cotação espera o próximo recálculo
    if (had !== (this.getPayout(sym, key) !== null)) this.payoutDirty.add(sym);
    if (this.payoutDirty.has(sym) && this.payoutsKnown(sym)) this.payoutMoved(sym); // na primeira coleta espera todos os contratos
    this.notify();
  }

  /** Apaga todos os payouts (ex.: conta desconectada): empate e margem voltam a null. */
  clearPayouts(): void {
    const syms = Object.keys(this.payouts);
    this.payouts = {};
    this.payoutVersion++;
    for (const sym of syms) { this.bump(sym); this.payoutMoved(sym); }
    this.notify();
  }

  /** Volatilidades com payout que apareceu ou sumiu e ranking de dígitos ainda não refeito. */
  private payoutDirty = new Set<string>();

  /** Todos os contratos ativos da volatilidade já tiveram resposta da coleta (com ou sem cotação). */
  payoutsKnown(sym: string): boolean {
    const got = this.payouts[sym];
    return got !== undefined && activeContractKeys(this.cfg).every(k => k in got);
  }

  /** Payout real apareceu ou sumiu: refaz o ranking de dígitos que o usa (com payout fixo nada muda). */
  private payoutMoved(sym: string): void {
    this.payoutDirty.delete(sym);
    if (this.cfg.digitPayout === null && this.getHistorySize(sym)) this.runDigits(sym, true);
  }

  /** Preenche os buffers com ticks já salvos (ordena e deduplica). Não regrava no store. */
  seed(sym: string, ticks: LabTick[]): void {
    const byEpoch = new Map<number, LabTick>();
    for (const t of ticks) if (t.sym === sym && !byEpoch.has(t.epoch)) byEpoch.set(t.epoch, t);
    const sorted = [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch);
    const keep = this.keepSize();
    this.history[sym] = sorted.length > keep ? sorted.slice(sorted.length - keep) : sorted;
    // seleção restaurada de uma sessão anterior: o buffer de resultados volta com os últimos dígitos
    this.operator.prime(sym, sorted);
    this.lastEpoch[sym] = sorted.length ? sorted[sorted.length - 1].epoch : -Infinity;
    if (sorted.length && this.book.cutUncut(sym, sorted[sorted.length - 1].epoch)) this.touchLab(false);
    delete this.rngCache[sym];
    this.bump(sym);
    this.forgetDigits(sym); // ranking e job em andamento são dos ticks substituídos
    if (sorted.length) this.runDigits(sym);
    this.notify();
  }

  /**
   * Troca o histórico do sym depois de uma lacuna com o laboratório ligado. Tick recuperado não abre entrada nem
   * conta para a formação (o momento já passou). As entradas abertas do papel e do controle liquidam com o tick
   * que vinha logo depois delas, e a formação barrada pelo loss virtual é contada com ele; se ele não é conhecido,
   * saem sem resultado. Ordem REAL quem liquida é a Deriv.
   */
  refill(sym: string, ticks: LabTick[]): void {
    const op = this.operator;
    const last = this.getLastEpoch(sym);
    const after = ticks.find(t => t.sym === sym && t.epoch > last);
    const next = after && after.epoch - last <= MAX_TICK_GAP_S ? after : null;
    // a hora é a do tick recuperado, não a da reconexão: dela saem o dia do resumo e o fim da pausa
    const nowMs = next ? Math.min(this.deps.now(), next.epoch * 1000) : this.deps.now();
    const now = new Date(nowMs).toISOString();
    if (next) this.settleVirtual(next);
    if (op.hasVirtual(sym)) {
      if (next) this.settlePaper(next, this.tickSeq[sym] ?? 0, now, nowMs); // só conta: com formação pendente não há entrada
    } else if (op.mode === 'PAPEL' && op.hasPending() && op.selection?.sym === sym) {
      try {
        if (next) this.settlePaper(next, this.tickSeq[sym] ?? 0, now, nowMs);
        else { op.dropPending(); this.afterCycle(); }
      } catch { /* como no onTick: falha da ponte não para a coleta */ }
    }
    this.control.interrupt(sym, next?.digit ?? null, { keys: activeContractKeys(this.cfg), now, params: { galeMult: this.cfg.galeMult, maxGales: this.cfg.maxGales } });
    this.dropVirtual(sym);
    this.validator.interrupt(sym);
    this.seed(sym, ticks);
    op.restartFormation(sym, this.getLastEpoch(sym));
    this.touchPaper();
  }

  /** Epoch do último tick do sym; -Infinity sem histórico. */
  getLastEpoch(sym: string): number { return this.lastEpoch[sym] ?? -Infinity; }

  /** Ticks do histórico longo (cópia, ordem crescente de epoch). */
  getTicks(sym: string): LabTick[] { return [...(this.history[sym] ?? [])]; }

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
    // não regravam o mesmo lote nem reserializam o estado. Todas as gravações começam já: um LIMPAR
    // que venha depois apaga o lote (o store executa na ordem dos pedidos).
    const save = async (key: string, snap: () => unknown) => { await this.deps.store.setState(key, snap()); };
    const writes: Promise<void>[] = [];
    const batch = this.pending;
    this.pending = [];
    if (batch.length) this.lastFlushAt = this.deps.now();
    if (this.paperDirty) {
      this.paperDirty = false;
      writes.push(save(PAPER_STATE_KEY, () => this.snapshotPaper()));
    }
    const structure = this.book.structure();
    const since = this.deps.now() - this.lastLabSaveAt;
    const labDue = !auto || (structure !== this.savedStructure && since >= LAB_SAVE_MIN_GAP_MS) || since >= LAB_SAVE_EVERY_MS;
    if (this.labDirty && labDue) {
      this.labDirty = false;
      this.savedStructure = structure;
      this.lastLabSaveAt = this.deps.now();
      writes.push(save(LAB_STATE_KEY, () => ({ book: this.book.snapshot(), round: this.round })));
    }
    const appended = batch.length ? this.deps.store.append(batch) : null;
    await Promise.allSettled([...writes, appended]); // estado que falha segue em memória
    if (!appended) return;
    try {
      await appended;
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
  selectManual(sel: OperatorSelection, opts: { confirmUnvalidated?: boolean; mode?: LabMode } = {}): { ok: true } | { ok: false; reason: string; needsConfirm?: boolean } {
    if (opts.mode && opts.mode !== this.operator.mode) {
      return { ok: false, reason: `O modo mudou para ${this.operator.mode}: confira o botão e clique de novo.` };
    }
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
      const barred = this.confirmBlock(id);
      if (barred) return { ok: false, reason: barred };
      const ack = ackKey(this.realAccount ?? '', id);
      if (!opts.confirmUnvalidated || this.ackAsked !== ack) { // só vale o "confirmar" do aviso desta conta e deste padrão
        this.ackAsked = ack;
        return { ok: false, needsConfirm: true, reason: this.unvalidatedText(sel.sym, sel.key, pat) };
      }
    }
    const r = this.operator.select(sel, this.getDigits(sel.sym).slice(-8));
    if (r.ok) {
      this.releaseKeptVirtual();
      this.operator.prime(sel.sym, this.history[sel.sym] ?? []);
      this.realAck = opts.confirmUnvalidated && this.realAccount !== null ? ackKey(this.realAccount, id) : null;
      this.touchPaper();
    }
    return r;
  }

  clearManual(): { ok: true } | { ok: false; reason: string } {
    const r = this.operator.clear();
    if (r.ok) { this.releaseKeptVirtual(); this.operator.unfollowAborted(); this.touchPaper(); } // resultado tardio não traz de volta o alvo solto
    return r;
  }

  /** ZERAR PAPEL: saldo, registros e ciclo do papel operacional. Não mexe em ticks nem no controle. */
  resetPaper(): void {
    this.ledger.reset(this.cfg.paperBalanceStart);
    // um ciclo REAL em andamento não é do papel: ZERAR PAPEL não o solta
    if (this.operator.mode === 'PAPEL') {
      this.operator.resetCycle(this.cfg.vlOn);
      if (this.cfg.vlOn) this.primeSelection();
      this.afterCycle(); // o ciclo acabou: um REAL pedido vale já, não depois de outra seleção feita no papel (R05)
    }
    this.touchPaper();
  }

  /** CSV do log do laboratório (padrões operados e controle), mais novo primeiro. */
  exportTradesCSV(opts: LabCsvOptions = {}): string {
    const all = [...this.ledger.records, ...this.operator.realRecords, ...this.control.records].sort((a, b) => Date.parse(b.t) - Date.parse(a.t));
    return exportLabTradesCSV(all, opts);
  }

  /** Papel operacional e controle no mesmo snapshot, para o comparativo valer entre sessões. */
  snapshotPaper() { return { ...this.ledger.snapshot(), control: this.control.snapshot(), real: this.legacyReal, operator: this.operator.snapshotState() }; }

  restorePaper(snap: unknown): void {
    this.ledger.restore(snap);
    if (snap && typeof snap === 'object') {
      this.control.restore((snap as { control?: unknown }).control);
      this.legacyReal = (snap as { real?: unknown }).real;
      this.operator.restoreState((snap as { operator?: unknown }).operator);
      // a config pode ter mudado desde a gravação (#38): mesmas travas do selectManual. O livro não é
      // checado aqui: no automático o abandonStaleCycle solta o ciclo de padrão que saiu dele.
      const sel = this.operator.selection;
      if (sel && (!MARKETS.some(m => m.sym === sel.sym) || !activeContractKeys(this.cfg).includes(sel.key) || !this.operable(sel.pattern))) this.operator.dropRestored();
    }
    this.touchPaper();
  }

  /** Entradas REAL do snapshot antigo, com contrato negativo (não havia `contract_id`). */
  legacyRealTrades(): RealTrade[] {
    const old = new PaperLedger(0, true);
    old.restore(this.legacyReal);
    return old.records.map(({ id, balance: _b, ...r }) => ({ ...r, contractId: -id }));
  }

  /**
   * Resultado REAL gravado da conta. Une com o que já está em memória: uma liquidação que chegou enquanto a
   * leitura corria não se perde. Trocar de conta descarta o da anterior.
   */
  loadRealTrades(account: string, trades: RealTrade[]): void {
    if (account !== this.realLoadedFor) this.realTrades.clear();
    this.realLoadedFor = account;
    for (const t of trades) this.realTrades.set(t.contractId, t);
    this.operator.loadReal([...this.realTrades.values()]);
    this.touchPaper();
  }

  /** Guarda a liquidação da conta carregada; a de outra conta sai do resumo em memória (fica no registro dela). */
  private keepReal(rec: LabTradeRecord, res: Omit<ExternalResult, 'now'>): void {
    if (res.contractId === undefined || res.account === undefined) return;
    this.realLoadedFor ??= res.account; // liquidação antes da primeira carga: a carga une, não apaga
    if (res.account === this.realLoadedFor) this.realTrades.set(res.contractId, { ...rec, contractId: res.contractId });
    else this.operator.loadReal([...this.realTrades.values()]);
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
    // antes de qualquer await: rodada da descoberta que voltar durante o `store.clear` é de dados apagados
    this.dataGen++;
    if (dropTicks) {
      for (const s of sym ? [sym] : MARKETS.map(m => m.sym)) this.clears[s] = this.clearCount(s) + 1;
      this.forgetDigits(sym);
      const targets = sym ? [sym] : Object.keys(this.history);
      for (const s of targets) {
        this.history[s] = [];
        this.lastEpoch[s] = -Infinity;
        delete this.rngCache[s];
        this.bump(s);
      }
      this.pending = sym ? this.pending.filter(t => t.sym !== sym) : [];
      if (sym) this.vl.resetSym(sym); else this.vl.resetAll();
      this.dropVirtual(sym);
    }
    this.book.clear({ sym, key });
    this.validator.prune(new Set(this.book.list().map(p => p.id))); // só some o estado dos padrões apagados
    if (!sym && !key) this.round = null;
    this.cfgVersion++; // invalida caches de view por sym
    this.touchLab();
    // por último: um tick que chegue durante a gravação já encontra contadores e livro limpos
    if (dropTicks) {
      try { await this.deps.store.clear(sym); } catch { /* segue em memória */ }
      await this.flush(); // o livro gravado ainda é o de antes do LIMPAR
    }
  }

  /** Quantas vezes os ticks do sym foram apagados por LIMPAR nesta sessão. */
  clearCount(sym: string): number { return this.clears[sym] ?? 0; }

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

  /** Descarta a análise de dígitos da volatilidade (ou de todas), inclusive o job em andamento. */
  private forgetDigits(sym?: string): void {
    this.digitAnalyzer.forget(sym);
    if (sym) delete this.digitViews[sym]; else this.digitViews = {};
  }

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
      const settle = (v: DigitLabView | null) => {
        if (v && this.applyDigits(job, v)) this.notify(); // job esquecido (LIMPAR, recarga) não grava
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
      // o payout pode ter sumido enquanto o worker calculava: sem payout real não há indicação (spec 4.3)
      const picks = nominate(v.rows.filter(r => this.getPayout(sym, r.key) !== null), {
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
    return buildDigitSymView({
      sym, cfg: this.cfg, view: this.digitViews[sym], historySize: this.getHistorySize(sym), book: this.book.list(),
      lastDigits: (this.history[sym] ?? []).slice(-2).map(t => t.digit), digitActiveCount: this.book.digitActiveCount(),
    });
  }

  private buildGeneratedView(): GeneratedView {
    return buildGeneratedView({
      cfg: this.cfg, patterns: this.book.list(), payouts: this.payouts,
      rejectionCount: (id) => this.book.rejectionCount(id), totalRejections: this.book.totalRejections(),
      historyLength: (sym) => this.history[sym]?.length ?? 0,
      running: this.discovering !== null, workerBroken: (this.deps.discovery ?? INLINE_DISCOVERY).workerBroken(), round: this.round,
    });
  }

  private buildPaperView(): PaperView {
    return buildPaperView({ operator: this.operator, ledger: this.ledger, control: this.control, now: this.deps.now() });
  }

  private buildSymView(sym: string): SymView {
    return buildSymView({ sym, cfg: this.cfg, history: this.history[sym] ?? [], payouts: this.payouts[sym], book: this.book.list() });
  }

  /** Padrões manuais válidos (normalizados) que valem para o contrato. */
  private manualFor(key: string): string[] {
    return manualPatternsFor(this.cfg, key);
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
    // contrato só desativado: a prova fica pausada até ele voltar (D44)
    const paused = (p: LabPattern) => !keys.includes(p.key) && this.cfg.manualPatterns.some(m => m.validate && m.id === p.manualId
      && (m.contractKey === 'all' || m.contractKey === p.key) && normalizePattern(m.pattern) === p.pattern);
    for (const p of this.book.list()) {
      if (!p.manualId || wanted.has(p.id) || p.pinned || paused(p)) continue;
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
    this.releaseKeptVirtual();
    const structure = this.book.structure();
    if (structure !== this.prunedStructure) {
      this.prunedStructure = structure;
      const ids = new Set(this.book.list().map(p => p.id));
      this.validator.prune(ids);
      const sel = this.operator.selection;
      const cur = sel ? patternId(sel.sym, sel.key, sel.pattern) : null;
      this.prunedIds.forEach(id => {
        if (ids.has(id)) return;
        if (id === cur) this.vlKept = id; else this.forgetVirtual(id);
      });
      this.prunedIds = ids;
    }
    if (this.book.validating(t.sym).length) {
      const r = this.validator.onTick(t.sym, t.epoch, t.digit, {
        book: this.book, cfg: this.cfg, activeKeys: this.validatingKeys(t.sym),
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

  /** Contratos que a validação acompanha: os ativos e o do ciclo em andamento, que termina como começou (D29). */
  private validatingKeys(sym: string): Set<string> {
    const sel = this.operator.isLocked() ? this.operator.selection : null;
    return new Set([...activeContractKeys(this.cfg), ...(sel?.sym === sym ? [sel.key] : [])]);
  }

  /** Contratos com payout a coletar: os ativos e o do ciclo em andamento (o gale não opera com cotação velha). */
  payoutKeys(): string[] {
    return [...this.validatingKeys(this.operator.selection?.sym ?? '')];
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

  private prunedStructure = -1;
  /** Alvo atual que saiu do livro: a contagem dele vale até a seleção mudar. */
  private vlKept: string | null = null;

  private forgetVirtual(id: string): void {
    this.vl.forget(id);
    const sym = id.split('|')[0];
    if (this.vlPending[sym]) this.vlPending[sym] = this.vlPending[sym].filter(p => p !== id); // senão o próximo tick recriaria o contador
  }

  private releaseKeptVirtual(): void {
    const sel = this.operator.selection;
    if (this.vlKept === null || (sel && patternId(sel.sym, sel.key, sel.pattern) === this.vlKept)) return;
    this.forgetVirtual(this.vlKept);
    this.vlKept = null;
  }

  /** Livro na última poda: o loss virtual esquece só quem saiu dele (padrão da janela nunca esteve). */
  private prunedIds = new Set<string>();

  private touchPaper(): void {
    this.paperVersion++;
    this.paperDirty = true;
    this.notify();
  }

  /** Contexto do operador para um tick/instante: payout do contrato, parâmetros e ponte do REAL. */
  private operatorCtx(sym: string, key: string | null, seq: number, now: string, epoch?: number) {
    const cfg = this.cfg;
    return {
      payout: key ? (this.payouts[sym]?.[key] ?? null) : null,
      params: { stake: cfg.stake, galeMult: cfg.galeMult, maxGales: cfg.maxGales, stopWin: cfg.stopWin, stopLoss: cfg.stopLoss },
      now, seq, epoch,
      metaFor: (sel: OperatorSelection) => this.withVirtualLoss(this.withValidation(this.buildPatternMeta(sel), sel), sel),
      entryGate: (sel: OperatorSelection) => this.vl.isOpen(patternId(sel.sym, sel.key, sel.pattern)),
      onVirtual: (sel: OperatorSelection, win: boolean) => {
        this.vl.recordVirtual(patternId(sel.sym, sel.key, sel.pattern), win);
        this.paperDirty = true; // o limite dos ticks gastos é gravado com a seleção
      },
      onEntryOpened: (sel: OperatorSelection, galeLevel: number) => {
        if (galeLevel === 0) this.vl.onCycleOpen(patternId(sel.sym, sel.key, sel.pattern));
      },
      fireReal: (req: RealEntryRequest) => this.bridge?.fire(req) ?? false,
      realGate: (stake: number) => (this.bridge ? (this.realEntryBlock() ?? this.bridge.gate(stake)) : 'Ponte com o engine real indisponível.'),
    };
  }

  private pauseCfg() {
    return { on: this.cfg.pauseOn, trigger: this.cfg.pauseTrigger, losses: this.cfg.pauseLosses, minutes: this.cfg.pauseMinutes };
  }

  /** Descarta as formações barradas que ainda esperam o tick seguinte (manual e automático). */
  private dropVirtual(sym?: string): void {
    this.dropAutoVirtual(sym);
    this.operator.dropVirtual(sym);
    this.paperDirty = true; // o limite dos ticks gastos é gravado com a seleção
  }

  /** Seleção mantida no operador: refaz a formação pelo histórico, respeitando os ticks já gastos. */
  private primeSelection(): void {
    const sel = this.operator.selection;
    if (sel && !this.operator.isLocked()) this.operator.prime(sel.sym, this.history[sel.sym] ?? []);
    this.paperDirty = true;
  }

  private dropAutoVirtual(sym?: string): void {
    for (const s of sym ? [sym] : Object.keys(this.vlPending)) {
      for (const id of this.vlPending[s] ?? []) this.operator.spendTicks(id, this.getLastEpoch(s));
      delete this.vlPending[s];
    }
  }

  /** Automático: formações barradas no tick anterior viram loss/win virtual com este dígito. */
  private settleVirtual(t: LabTick): void {
    const ids = this.vlPending[t.sym];
    if (!ids?.length) return;
    delete this.vlPending[t.sym];
    for (const id of ids) {
      this.vl.recordVirtual(id, outcomeOf(t.digit, id.split('|')[1]));
      this.operator.spendTicks(id, t.epoch);
    }
    this.paperDirty = true;
  }

  /** A formação que acabou de disparar usa ticks que o alvo já gastou no manual (formação virtual ou entrada)? */
  private reusesTicks(sym: string, id: string): boolean {
    const spent = this.operator.spentUntil(id);
    return spent !== null && (this.history[sym] ?? []).slice(-id.split('|')[2].length).some(t => t.epoch <= spent);
  }

  /**
   * Automático fora de ciclo: os padrões disparados com a porta fechada ficam para o tick seguinte
   * (formação virtual) e saem da escolha. Com entrada REAL aberta ou no gale nada é barrado (`isRecovery`
   * do clássico), mas as formações dos outros padrões com a porta fechada seguem contando (LV5: todo padrão do livro).
   */
  private gateVirtual(sym: string, triggered: string[]): string[] {
    if (!this.cfg.vlOn) return triggered;
    const open: string[] = [];
    const closed: string[] = [];
    for (const id of triggered) if (!this.reusesTicks(sym, id)) (this.vl.isOpen(id) ? open : closed).push(id);
    if (this.operator.isLocked()) {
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

  /** Passa o tick ao operador e, se ele liquidou uma entrada de papel, fecha a conta dela (pausa, loss virtual, fim de ciclo). */
  private settlePaper(t: LabTick, seq: number, now: string, nowMs: number): LabTradeRecord | null {
    const op = this.operator;
    const sel = op.selection;
    const rec = op.onTick(t.sym, t.digit, this.operatorCtx(t.sym, sel && sel.sym === t.sym ? sel.key : null, seq, now, t.epoch));
    if (!rec) return null;
    this.pause.onResult(rec.sym, { loss: rec.result === 'LOSS', bust: op.lastBust }, nowMs, this.pauseCfg());
    this.endVirtualCycle(rec);
    this.afterCycle();
    return rec;
  }

  private runPaper(t: LabTick, triggered: string[] = []): void {
    const seq = this.tickSeq[t.sym] ?? 0;
    const nowMs = this.deps.now();
    const now = new Date(nowMs).toISOString();
    const cfg = this.cfg;
    this.settleVirtual(t);
    const rec = this.settlePaper(t, seq, now, nowMs);
    this.abandonStaleCycle();
    if (cfg.exec === 'auto') triggered = this.gateVirtual(t.sym, triggered);
    let opened = false;
    if (cfg.exec === 'auto') opened = this.autoPick(t, triggered, seq, now, nowMs);
    if (opened) this.touchPaper();
    const before = this.control.records[0]?.id; // o tamanho da lista para de crescer no limite de registros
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
    if (rec || this.control.records[0]?.id !== before) this.touchPaper();
  }

  /**
   * Ciclo no meio do gale cujo padrão deixou de poder operar: encerra, sem trocar o alvo.
   * REAL: a mesma regra de cada ordem (`realEligibility`), com o motivo visível. Papel automático:
   * padrão fora do livro ou do status aceito nunca mais dispararia e o ciclo ficaria preso.
   */
  private abandonStaleCycle(): void {
    const op = this.operator;
    const sel = op.selection;
    if (!sel || op.galeLevel === 0 || op.hasPending()) return;
    if (op.mode === 'REAL') {
      // gale que não cabe no stop nunca seria aceito: sem encerrar, o ciclo ficaria preso
      const next = op.nextGaleStake();
      const why = this.realEligibility(sel) ?? (next === null ? null : stopLossRoom(this.realLimits(), next));
      if (!why) return;
      this.endCycle();
      op.gateReason = why; // depois do endCycle, que limpa o motivo
      return;
    }
    if (this.cfg.exec !== 'auto') return;
    const st = this.book.get(patternId(sel.sym, sel.key, sel.pattern))?.status;
    if (st === 'aprovado' || st === 'em_prova' || st === 'em_queda') return;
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
      return op.adopt(sel, t.digit, this.operatorCtx(t.sym, sel.key, seq, now, t.epoch)).ok;
    }
    const cfg = this.cfg;
    const pick = selectEntry(this.autoCandidates(), triggered, {
      mode: op.mode, top: cfg.autoTop, minAdvantagePts: cfg.autoMinAdvantagePts, maxBusts: cfg.autoMaxBusts,
      maxLossStreak: cfg.autoMaxLossStreak, onlyContract: cfg.autoOnlyContract,
      lowestCostPairs: this.lowestCostPairs(), preferLowestCost: cfg.preferLowestCost,
      isPaused: (s) => this.pause.isPaused(s, nowMs),
    });
    if (!pick || pick.sym !== t.sym) return false;
    return op.adopt({ sym: pick.sym, key: pick.key, pattern: pick.pattern }, t.digit, this.operatorCtx(t.sym, pick.key, seq, now, t.epoch)).ok;
  }

  /** Pares sym|contrato entre os N de menor custo (filtro opcional do automático). */
  private lowestCostPairs(): Set<string> | null {
    const n = this.cfg.onlyLowestCostN;
    if (!n) return null;
    return new Set(this.payoutCostTable().filter(r => r.costPer1 !== null).slice(0, n).map(r => `${r.sym}|${r.key}`));
  }

  /** Padrão da família que opera e, no W/L, do tamanho configurado agora (item 3). Vale para ciclo novo; o aberto termina como começou (D29). */
  private operable(pattern: string): boolean {
    const family = patternFamily(pattern);
    return family === this.cfg.analysisMode && (family === 'digits' || validatePattern(pattern, this.cfg.minLen, this.cfg.maxLen) === null);
  }

  /** Candidatos do automático: todo padrão do livro com as métricas VALIDADAS (D48). */
  private autoCandidates(): AutoCandidate[] {
    return this.book.list().filter(p => this.operable(p.pattern)).map((p): AutoCandidate => {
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
    this.bridge = bridge;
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

  /** Por que nenhuma ordem REAL pode sair agora, antes de consultar a ponte; null = pode. Vale para todo nível do gale, e o executor confere de novo no envio. */
  realEntryBlock(): string | null {
    const account = this.bridge?.account() ?? null;
    if (this.realAccount === null || (account !== null && account !== this.realAccount)) return REAL_ACCOUNT_CHANGED;
    if (account === null) return REAL_ACCOUNT_OFFLINE;
    const sel = this.operator.selection;
    if (!sel) return null;
    // a margem validada aceita o último empate conhecido (tela); dinheiro exige o payout de agora (item 7)
    return this.realEligibility(sel) ?? (this.getPayout(sel.sym, sel.key) === null ? REAL_NO_PAYOUT : null);
  }

  /**
   * O padrão pode receber ordem REAL agora? Automático e dígitos: APROVADO com margem validada > 0 em
   * cada ordem, inclusive no gale. W/L manual: aprovado, ou confirmado pelo usuário (item 12) quando a
   * confirmação vale (`confirmBlock`); o ciclo confirmado segue enquanto ela valer.
   */
  private realEligibility(sel: OperatorSelection): string | null {
    const id = patternId(sel.sym, sel.key, sel.pattern);
    if (this.realSafe(id)) return null;
    if (patternFamily(sel.pattern) === 'digits') return DIGIT_REAL_NEEDS_APPROVED;
    if (this.cfg.exec === 'auto') return AUTO_REAL_NEEDS_APPROVED;
    const barred = this.confirmBlock(id);
    if (barred) return barred;
    if (this.realAccount !== null && this.realAck === ackKey(this.realAccount, id)) return null; // sem a confirmação, nem o gale aberto libera (o padrão pode ter saído do livro)
    return 'Padrão sem validação ou fora de APROVADO com margem positiva: escolha-o de novo e confirme para operar no real.';
  }

  /**
   * W/L: por que nem a confirmação do item 12 libera o REAL; null = a confirmação vale. Ela é para o que
   * nunca passou por prova (janela, manual); gerado não pula a prova (5.3) e padrão abaixo do empate ou
   * suspenso não opera real, nem fixado (5.4).
   */
  private confirmBlock(id: string): string | null {
    const p = this.book.get(id);
    if (!p) return null;
    if (p.origin === 'gerado') return GENERATED_REAL_NEEDS_APPROVED;
    if (p.status === 'aprovado') return APPROVED_REAL_NEEDS_MARGIN; // só chega aqui fora do `realSafe`
    return p.status === 'em_queda' || p.status === 'suspenso' || p.status === 'reprovado' ? FALLEN_REAL_BLOCKED : null;
  }

  /** Stops do laboratório e PnL REAL do dia lidos na hora (a view atrasa até 250 ms). */
  realLimits(): { stopWin: number; stopLoss: number; pnlToday: number; pnlForWin: number } {
    const now = this.deps.now();
    // linha antiga não diz a conta (contrato negativo): o prejuízo dela conta, o lucro não compensa perda desta conta
    let old = 0;
    const pnl = this.operator.realSummaryToday(now).pnl;
    for (const t of this.realTrades.values()) if (t.contractId < 0 && dayKey(Date.parse(t.t)) === dayKey(now)) old += Math.max(0, t.profit);
    return { stopWin: this.cfg.stopWin, stopLoss: this.cfg.stopLoss, pnlToday: +(pnl - old).toFixed(2), pnlForWin: pnl };
  }

  /** Por que não trocar manual × automático agora; null = pode (itens 13 e 15: nada muda no meio do ciclo). */
  execBlock(exec: LabConfig['exec']): string | null {
    if (exec === this.cfg.exec || !this.operator.isLocked()) return null;
    return 'Ciclo em andamento: termine ou encerre o ciclo antes de trocar a execução.';
  }

  /**
   * A autorização do REAL acabou (conta trocada ou desconectada, trava perdida). Nenhuma ordem nova sai
   * a partir daqui; a entrada aberta ainda liquida e o ciclo termina em PAPEL logo depois.
   */
  revokeReal(reason: string): void {
    const op = this.operator;
    this.realAck = null;
    this.ackAsked = null;
    if (op.mode !== 'REAL' && this.pendingMode !== 'REAL') return;
    this.realAccount = null;
    this.pendingMode = null;
    this.revoked = reason;
    this.afterCycle();
    this.touchPaper();
  }

  /** Encerra o ciclo de gale (sem entrada aberta): o próximo começa no stake base. */
  endCycle(): { ok: true } | { ok: false; reason: string } {
    const op = this.operator;
    if (op.hasPending()) return { ok: false, reason: 'Entrada aberta: espere a liquidação.' };
    op.endCycle();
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
      const account = this.bridge.account();
      if (account === null) return { ok: false, reason: 'Conecte uma conta para operar no real.' };
      if (op.mode === 'REAL' && this.realAccount === null) return { ok: false, reason: 'Espere a ordem da conta anterior liquidar.' };
      // item 12: padrão manual travado sem validação exige a confirmação específica
      const sel = op.selection;
      if (this.cfg.exec === 'manual' && sel && op.mode !== 'REAL') {
        const id = patternId(sel.sym, sel.key, sel.pattern);
        if (patternFamily(sel.pattern) === 'digits' && !this.realSafe(id)) return { ok: false, reason: DIGIT_REAL_NEEDS_APPROVED };
        const barred = this.realSafe(id) ? null : this.confirmBlock(id);
        if (barred) return { ok: false, reason: barred };
        const ack = ackKey(account, id);
        if (!this.realSafe(id) && this.realAck !== ack) {
          if (!opts.confirmUnvalidated || this.ackAsked !== ack) { // só vale o "confirmar" do aviso desta conta e deste padrão
            this.ackAsked = ack;
            return { ok: false, needsConfirm: true, reason: this.unvalidatedText(sel.sym, sel.key, sel.pattern) };
          }
          this.realAck = ack;
        }
      }
      this.realAccount = account;
    } else if (op.mode === 'REAL' && op.galeLevel > 0 && !op.hasPending()) {
      // voltar ao papel no meio do gale real (sem entrada aberta): encerra o ciclo já
      op.endCycle();
      this.releaseInactiveSelection();
    }
    this.revoked = null;
    if (mode === this.operator.mode) {
      this.pendingMode = null;
      this.touchPaper();
      return { ok: true, applied: true };
    }
    if (this.applyMode(mode)) {
      this.pendingMode = null;
      this.touchPaper();
      return { ok: true, applied: true };
    }
    this.pendingMode = mode;
    this.touchPaper();
    return { ok: true, applied: false };
  }

  /** O executor liquidou a entrada real pedida: grava o registro e segue o ciclo. */
  recordRealResult(res: Omit<ExternalResult, 'now'>): LabTradeRecord | null {
    const sel = this.operator.selection;
    if (!sel) return null;
    const nowMs = this.deps.now();
    const now = new Date(nowMs).toISOString();
    const rec = this.operator.settleExternal({ ...res, now }, this.operatorCtx(sel.sym, sel.key, this.tickSeq[sel.sym] ?? 0, now));
    if (!rec) return null;
    this.keepReal(rec, res);
    this.pause.onResult(rec.sym, { loss: rec.result === 'LOSS', bust: this.operator.lastBust }, nowMs, this.pauseCfg());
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
    if (this.operator.restoreAborted()) {
      // o ciclo nunca fechou: o que o padrão formou nesse intervalo não conta para o próximo
      const { sym, key, pattern } = this.operator.selection!;
      const id = patternId(sym, key, pattern);
      this.vl.clearCount(id);
      this.vlPending[sym] = (this.vlPending[sym] ?? []).filter(p => p !== id);
      return this.recordRealResult(res);
    }
    const now = new Date(this.deps.now()).toISOString();
    const sel = this.operator.selection;
    const rec = this.operator.logLate({ ...res, now }, this.operatorCtx(sel?.sym ?? '', sel?.key ?? null, 0, now));
    if (rec) { this.keepReal(rec, res); this.touchPaper(); }
    return rec;
  }

  /** A compra real falhou ou foi cancelada: libera a pendência sem contar gale nem estouro. */
  realAborted(opts: { late?: boolean; reason?: string } = {}): void {
    this.operator.abortExternal(opts.late === true, opts.reason);
    this.afterCycle();
    this.touchPaper();
  }

  releasePause(sym: string): void {
    this.pause.release(sym);
    this.touchPaper();
  }

  /** Troca efetiva PAPEL × REAL: formação que esperava o tick seguinte em um modo não conta no outro. */
  private applyMode(mode: LabMode): boolean {
    const changed = mode !== this.operator.mode;
    if (!this.operator.setMode(mode)) return false;
    if (changed) this.dropVirtual();
    return true;
  }

  /** Fim de ciclo: aplica a troca de modo pedida e solta a seleção do automático. */
  private afterCycle(): void {
    const op = this.operator;
    if (op.mode === 'REAL' && this.realAccount === null && !op.hasPending()) {
      op.endCycle(); // autorização revogada: o gale não continua
      this.applyMode('PAPEL');
    }
    if (this.pendingMode && !op.isLocked()) {
      const target = this.pendingMode;
      this.pendingMode = null;
      // canal fora do ar (conta null) não derruba o pedido confirmado: cada ordem já espera o canal (`realEntryBlock`)
      const account = this.bridge?.account() ?? null;
      const allowed = target !== 'REAL' || (this.bridge !== null && this.realAccount !== null
        && (account === null || (account === this.realAccount && this.bridge.available() === null)));
      if (allowed) this.applyMode(target);
    }
    if (this.cfg.exec === 'auto' && !op.isLocked() && op.selection && op.phase() === 'waiting') op.clear();
    this.releaseInactiveSelection();
  }

  /**
   * Seleção de contrato desativado (#17) ou de tamanho fora da config: sem ciclo aberto é solta já; no meio do gale o ciclo termina
   * como começou (D29, com o payout guardado) e ela é solta no fim dele.
   */
  private releaseInactiveSelection(): boolean {
    const sel = this.operator.selection;
    if (!sel || this.operator.isLocked()) return false;
    if (activeContractKeys(this.cfg).includes(sel.key) && this.operable(sel.pattern)) return false;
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
      revoked: this.revoked,
      virtualLoss: this.virtualLossView(),
    };
  }

  /** Manual: o padrão travado; automático: o do ciclo e os já contados que estão no livro e na família que opera. */
  private virtualLossView(): VirtualLossItem[] {
    if (!this.cfg.vlOn) return [];
    const item = (id: string): VirtualLossItem => {
      const [sym, key, pattern] = id.split('|');
      return { id, sym, key, pattern, ...this.vl.progress(id) };
    };
    const sel = this.operator.selection;
    const cur = sel ? patternId(sel.sym, sel.key, sel.pattern) : null;
    if (this.cfg.exec === 'manual') return cur ? [item(cur)] : [];
    const ids = new Set(this.vl.list().map(v => v.id));
    if (cur && this.operator.isLocked()) ids.add(cur); // trocar a regra no gale apaga a contagem, não o ciclo
    return [...ids].map(item).filter(v => patternFamily(v.pattern) === this.cfg.analysisMode && this.book.get(v.id));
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
}

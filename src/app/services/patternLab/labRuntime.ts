import { MARKETS } from '../derivMarkets';
import { activeContractKeys } from './contracts';
import { loadHistory, type HistoryDeps } from './historyLoader';
import { disposeDiscoveryWorker, isDiscoveryWorkerBroken, runDiscovery } from './discoveryRunner';
import { disposeDigitWorker, runDigitCompute } from '../digitLab/digitRunner';
import { PatternLabEngine } from './PatternLabEngine';
import { createPayoutPoller, type PayoutPoller } from './payoutPoller';
import type { TickStore } from './tickStore';
import type { LabConfig, LabTick } from './types';

export interface RawTick { sym: string; epoch: number; quote: number }

/** Tudo que o runtime precisa do mundo externo (Deriv, IndexedDB, relógio): injetado, para testar em node. */
export interface LabRuntimeDeps {
  openStore(): Promise<TickStore>;
  fetchHistory: HistoryDeps['fetch'];
  /** Escuta os ticks já recebidos pelo DerivService (sem abrir outra assinatura). */
  subscribeTicks(cb: (t: RawTick) => void): () => void;
  toDigit(price: number, sym: string): number | null;
  /** Proposal pelo canal de trading (exige conta). */
  sendProposal(req: Record<string, unknown>): Promise<any>;
  now(): number;
  nowEpoch(): number;
}

export interface LabRuntimeStatus {
  phase: 'idle' | 'loading' | 'ready';
  storeFallback: boolean;
  pollerOn: boolean;
}

/**
 * Liga Deriv ↔ PatternLabEngine: abre o store, carrega o histórico de cada volatilidade,
 * escuta ticks e coleta payouts. Sem React. Só existe com `labOn` ligado.
 */
export class LabRuntime {
  engine: PatternLabEngine | null = null;
  status: LabRuntimeStatus = { phase: 'idle', storeFallback: false, pollerOn: false };

  private store: TickStore | null = null;
  private offTicks: (() => void) | null = null;
  private poller: PayoutPoller | null = null;
  private account = false;
  private generation = 0;
  private startPromise: Promise<PatternLabEngine> | null = null;
  private listeners = new Set<() => void>();
  /** Config alterada antes de o engine existir (entre start e a abertura do store). */
  private pendingCfg: Partial<LabConfig> | null = null;

  constructor(private deps: LabRuntimeDeps) {}

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  start(cfg: LabConfig): Promise<PatternLabEngine> {
    if (!this.startPromise) this.startPromise = this.doStart(cfg);
    return this.startPromise;
  }

  /** A conta conectada habilita a coleta de payout (canal de trading). */
  setAccount(connected: boolean): void {
    this.account = connected;
    if (!connected) this.engine?.clearPayouts(); // payout velho não pode seguir alimentando empate/margem
    this.applyPoller();
  }

  updateConfig(partial: Partial<LabConfig>): void {
    if (!this.engine) {
      if (this.startPromise) this.pendingCfg = { ...this.pendingCfg, ...partial };
      return;
    }
    this.engine.updateConfig(partial);
    this.applyPoller(true);
  }

  stop(): void {
    this.generation++;
    this.offTicks?.();
    this.offTicks = null;
    this.poller?.stop();
    this.poller = null;
    const engine = this.engine;
    const store = this.store;
    void (engine ? engine.whenIdle().then(() => engine.flush()) : Promise.resolve()).finally(() => { store?.close(); disposeDiscoveryWorker(); disposeDigitWorker(); });
    this.engine = null;
    this.store = null;
    this.pendingCfg = null;
    this.startPromise = null;
    this.setStatus({ phase: 'idle', storeFallback: false, pollerOn: false });
  }

  // ── interno ──

  private setStatus(patch: Partial<LabRuntimeStatus>): void {
    this.status = { ...this.status, ...patch };
    this.listeners.forEach(cb => cb());
  }

  private async doStart(cfg: LabConfig): Promise<PatternLabEngine> {
    const gen = this.generation;
    const aborted = () => gen !== this.generation;
    this.setStatus({ phase: 'loading' });

    const store = await this.deps.openStore();
    if (aborted()) {
      store.close();
      throw new Error('LabRuntime parado durante a inicialização');
    }
    this.store = store;
    if (this.pendingCfg) { cfg = { ...cfg, ...this.pendingCfg }; this.pendingCfg = null; }
    const engine = new PatternLabEngine(cfg, { store, now: this.deps.now, digitCompute: runDigitCompute,
      discovery: { run: runDiscovery, workerBroken: isDiscoveryWorkerBroken } });
    this.engine = engine;
    await engine.loadPaper();
    await engine.loadLab();
    if (aborted()) {
      store.close();
      throw new Error('LabRuntime parado durante a inicialização');
    }
    this.setStatus({ storeFallback: store.fallback });

    // Ticks que chegam durante a carga ficam em fila por sym e entram depois do seed.
    const ready = new Set<string>();
    const queue: Record<string, LabTick[]> = {};
    this.offTicks = this.deps.subscribeTicks((t) => {
      if (aborted()) return;
      const digit = this.deps.toDigit(t.quote, t.sym);
      if (digit === null) return;
      const tick: LabTick = { sym: t.sym, epoch: t.epoch, digit };
      if (ready.has(t.sym)) engine.onTick(tick);
      else (queue[t.sym] ??= []).push(tick);
    });

    const keep = Math.max(cfg.historyMax, 508);
    for (const m of MARKETS) {
      if (aborted()) throw new Error('LabRuntime parado durante a carga');
      engine.seed(m.sym, await store.last(m.sym, keep).catch(() => []));
      const ticks = await loadHistory(m.sym, {
        fetch: this.deps.fetchHistory, store, toDigit: this.deps.toDigit, nowEpoch: this.deps.nowEpoch,
      }, { historyMax: cfg.historyMax });
      if (aborted()) throw new Error('LabRuntime parado durante a carga');
      engine.seed(m.sym, ticks);
      ready.add(m.sym);
      for (const t of queue[m.sym] ?? []) engine.onTick(t);
      delete queue[m.sym];
    }

    this.poller = createPayoutPoller({
      send: (req) => this.deps.sendProposal(req),
      onPayout: (sym, key, ratio) => engine.setPayout(sym, key, ratio),
    });
    this.setStatus({ phase: 'ready' });
    this.applyPoller(true);
    return engine;
  }

  private applyPoller(retarget = false): void {
    const poller = this.poller;
    const engine = this.engine;
    if (!poller || !engine) { this.setStatus({ pollerOn: false }); return; }
    if (this.account) {
      if (retarget || !this.status.pollerOn) {
        poller.setTargets(MARKETS.map(m => m.sym), activeContractKeys(engine.getConfig()));
      }
      poller.start();
      this.setStatus({ pollerOn: true });
    } else {
      poller.stop();
      this.setStatus({ pollerOn: false });
    }
  }
}

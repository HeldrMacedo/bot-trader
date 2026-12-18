import { MARKETS } from '../derivMarkets';
import { loadHistory, mergeHistory, type HistoryDeps } from './historyLoader';
import { disposeDiscoveryWorker, isDiscoveryWorkerBroken, runDiscovery } from './discoveryRunner';
import { disposeDigitWorker, runDigitCompute } from '../digitLab/digitRunner';
import { PatternLabEngine } from './PatternLabEngine';
import { createPayoutPoller, type PayoutPoller } from './payoutPoller';
import type { TickStore } from './tickStore';
import { MAX_TICK_GAP_S, WINDOW_BUFFER, type LabConfig, type LabTick } from './types';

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
  private accountId: string | null = null;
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

  /** A conta conectada habilita a coleta de payout (canal de trading). O payout é da conta: trocar de conta recomeça a coleta. */
  setAccount(connected: boolean, id: string | null = null): void {
    const changed = id !== this.accountId;
    this.account = connected;
    this.accountId = id;
    if (changed) this.poller?.stop(); // resposta pedida na conta anterior é descartada
    if (!connected || changed) this.engine?.clearPayouts(); // payout velho não pode seguir alimentando empate/margem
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
    // já, e não depois da gravação: os workers são do módulo, e um runtime religado nesse meio-tempo perderia os jobs dele
    disposeDiscoveryWorker();
    disposeDigitWorker();
    void (engine ? engine.whenIdle().then(() => engine.flush()) : Promise.resolve()).finally(() => store?.close());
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

    // Ticks que chegam durante a carga (ou a busca de uma lacuna) ficam em fila por sym e entram depois do seed.
    const ready = new Set<string>();
    const queue: Record<string, { tick: LabTick; clears: number }[]> = {};
    /** Primeiro tick depois de cada LIMPAR: a busca de lacuna não traz nada de antes dele. */
    const floor: Record<string, { clears: number; epoch: number }> = {};
    const receive = (tick: LabTick): void => {
      const { sym, epoch } = tick;
      const clears = engine.clearCount(sym);
      if (clears !== (floor[sym]?.clears ?? 0)) floor[sym] = { clears, epoch };
      const last = engine.getLastEpoch(sym);
      const gap = ready.has(sym) && Number.isFinite(last) && epoch - last > MAX_TICK_GAP_S;
      if (ready.has(sym) && !gap) { engine.onTick(tick); return; }
      (queue[sym] ??= []).push({ tick, clears });
      if (gap) void refill(sym);
    };
    this.offTicks = this.deps.subscribeTicks((t) => {
      if (aborted()) return;
      const digit = this.deps.toDigit(t.quote, t.sym);
      if (digit !== null) receive({ sym: t.sym, epoch: t.epoch, digit });
    });

    // Queda do canal ou computador suspenso com o laboratório ligado: busca só a lacuna deste sym (D12).
    const refill = async (sym: string): Promise<void> => {
      ready.delete(sym);
      const clears = engine.clearCount(sym);
      const cancelled = () => aborted() || engine.clearCount(sym) !== clears;
      await engine.flush(true); // a lacuna é contada a partir do último tick gravado
      const historyMax = engine.getConfig().historyMax;
      const loaded = await loadHistory(sym, {
        fetch: this.deps.fetchHistory, store, toDigit: this.deps.toDigit, nowEpoch: this.deps.nowEpoch, cancelled, gapOnly: true,
        after: floor[sym] && floor[sym].epoch - 1,
      }, { historyMax }).catch((): LabTick[] => []);
      if (aborted()) return;
      const kept = cancelled() || !loaded.length ? engine.getTicks(sym) : loaded; // LIMPAR na leitura final: `loaded` é de antes dele
      const live = (queue[sym] ?? []).filter(q => q.clears === engine.clearCount(sym)).map(q => q.tick);
      delete queue[sym];
      // nova queda durante a espera: o que veio depois dela volta para outra busca. Só se esta trouxe algo; senão
      // a Deriv não tem o trecho, e pedir de novo não acabaria nunca
      let at = kept.length ? kept[kept.length - 1].epoch : (live[0]?.epoch ?? -Infinity);
      let usable = live.length;
      if (at > engine.getLastEpoch(sym)) {
        const broken = live.findIndex(t => { const gap = t.epoch - at > MAX_TICK_GAP_S; at = Math.max(at, t.epoch); return gap; });
        if (broken >= 0) usable = broken;
      }
      engine.refill(sym, mergeHistory(kept, live.slice(0, usable), Math.max(historyMax, WINDOW_BUFFER)));
      ready.add(sym);
      live.slice(usable).forEach(receive);
      await store.append(live.slice(0, usable)).catch(() => {});
    };

    const keep = Math.max(cfg.historyMax, 508);
    for (const m of MARKETS) {
      if (aborted()) throw new Error('LabRuntime parado durante a carga');
      const saved = await store.last(m.sym, keep).catch(() => []);
      if (!engine.clearCount(m.sym)) engine.seed(m.sym, saved); // LIMPAR durante a leitura: são ticks apagados
      let ticks = await loadHistory(m.sym, {
        fetch: this.deps.fetchHistory, store, toDigit: this.deps.toDigit, nowEpoch: this.deps.nowEpoch,
        cancelled: () => aborted() || engine.clearCount(m.sym) > 0,
      }, { historyMax: cfg.historyMax });
      if (aborted()) throw new Error('LabRuntime parado durante a carga');
      if (engine.clearCount(m.sym)) { // LIMPAR durante a carga: a resposta é de antes dele
        ticks = [];
        await store.clear(m.sym).catch(() => {});
        if (aborted()) throw new Error('LabRuntime parado durante a carga');
      }
      engine.seed(m.sym, ticks);
      ready.add(m.sym);
      const waiting = queue[m.sym] ?? [];
      delete queue[m.sym]; // antes de receber: uma lacuna na fila recomeça a espera
      for (const q of waiting) if (q.clears === engine.clearCount(m.sym)) receive(q.tick);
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
        poller.setTargets(MARKETS.map(m => m.sym), engine.payoutKeys());
      }
      poller.start();
      this.setStatus({ pollerOn: true });
    } else {
      poller.stop();
      this.setStatus({ pollerOn: false });
    }
  }
}

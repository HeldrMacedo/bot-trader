"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { DerivService } from '../services/DerivService';
import { clampLabConfig } from '../services/patternLab/contracts';
import { LabRuntime, type LabRuntimeDeps, type LabRuntimeStatus } from '../services/patternLab/labRuntime';
import { loadLabConfig, saveLabConfig } from '../services/patternLab/persistence';
import type { ExternalResult } from '../services/patternLab/decision';
import type { LabCsvOptions } from '../services/patternLab/ledger';
import type { LabView, RealBridge } from '../services/patternLab/PatternLabEngine';
import type { RealTrade } from '../services/patternLab/realTradeStore';
import type { RngHealth } from '../services/patternLab/rngHealth';
import { openTickStore } from '../services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig, type LabMode } from '../services/patternLab/types';
import { extractLastDigit } from '../services/bearbot2.types';

/** Intervalo mínimo entre atualizações da tela (os ticks chegam bem mais rápido que isso). */
const VIEW_THROTTLE_MS = 250;

const IDLE: LabRuntimeStatus = { phase: 'idle', storeFallback: false, pollerOn: false };

function createDeps(): LabRuntimeDeps {
  const deriv = DerivService.getInstance();
  return {
    openStore: () => openTickStore(),
    fetchHistory: async (req) => {
      const res = await deriv.send({ ticks_history: req.sym, end: req.end, count: req.count, style: 'ticks' });
      return { prices: res?.history?.prices ?? [], times: res?.history?.times ?? [] };
    },
    subscribeTicks: (cb) => {
      const id = deriv.observerInstance.on('deriv.tick', (data: any) => {
        const t = data?.tick;
        if (t && typeof t.symbol === 'string' && typeof t.quote === 'number' && typeof t.epoch === 'number') {
          cb({ sym: t.symbol, epoch: t.epoch, quote: t.quote });
        }
      });
      return () => deriv.observerInstance.removeById(id);
    },
    toDigit: (price, sym) => extractLastDigit(price, sym),
    sendProposal: (req) => deriv.send(req),
    now: () => Date.now(),
    nowEpoch: () => Math.floor(Date.now() / 1000),
  };
}

/**
 * Ponte React do Laboratório de Padrões W/L. Com `labOn` desligado não faz NADA:
 * não abre IndexedDB, não pede histórico, não escuta ticks, não coleta payout.
 */
/** Ações do papel operacional (a UI nunca fala com o engine direto). */
export interface LabActions {
  selectManual(sel: { sym: string; key: string; pattern: string }, opts?: { confirmUnvalidated?: boolean; mode?: LabMode }): { ok: true } | { ok: false; reason: string; needsConfirm?: boolean };
  clearManual(): { ok: true } | { ok: false; reason: string };
  resetPaper(): void;
  exportCsv(opts?: LabCsvOptions): string;
  generateNow(): Promise<void>;
  /** Troca o modo que opera (W/L | Dígitos); recusa com ciclo aberto ou com REAL na fase 1. */
  requestAnalysisMode(mode: LabConfig['analysisMode']): { ok: true } | { ok: false; reason: string };
  /** Troca manual × automático; recusa com ciclo aberto (itens 13 e 15). */
  requestExec(exec: LabConfig['exec']): { ok: true } | { ok: false; reason: string };
  /** "Analisar agora" do modo Dígitos. */
  analyzeDigitsNow(): void;
  pinPattern(id: string, on: boolean): void;
  removePattern(id: string): boolean;
  reactivatePattern(id: string): boolean;
  exportPatterns(): string;
  importPatterns(json: string): { imported: number; skipped: number };
  clearData(filter: { sym?: string; key?: string }): Promise<void>;
  // ── execução (Fase 4) ──
  setRealBridge(bridge: RealBridge | null): void;
  recordRealResult(res: Omit<ExternalResult, 'now'>): void;
  realAborted(opts?: { late?: boolean; reason?: string }): void;
  recordLateRealResult(res: Omit<ExternalResult, 'now'>): void;
  requestMode(mode: LabMode, opts?: { confirmUnvalidated?: boolean }): { ok: true; applied: boolean } | { ok: false; reason: string; needsConfirm?: boolean };
  /** A autorização do REAL acabou (conta, trava): nenhuma ordem nova; volta ao papel assim que puder. */
  revokeReal(reason: string): void;
  /** Stops e PnL REAL do dia lidos na hora; null = laboratório carregando. */
  /** Por que a ordem REAL do padrão travado não pode sair agora; null = pode. */
  realEntryBlock(): string | null;
  realLimits(): { stopWin: number; stopLoss: number; pnlToday: number; pnlForWin: number } | null;
  legacyRealTrades(): RealTrade[];
  loadRealTrades(account: string, trades: RealTrade[]): void;
  /** Encerra o ciclo de gale sem entrada aberta. */
  endCycle(): { ok: true } | { ok: false; reason: string };
  releasePause(sym: string): void;
}

export function useBearPatternLab(opts: { hasAccount: boolean; accountId?: string | null }) {
  const [config, setConfigState] = useState<LabConfig>(DEFAULT_LAB_CONFIG);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<LabView | null>(null);
  const [status, setStatus] = useState<LabRuntimeStatus>(IDLE);
  const configRef = useRef(config);
  const runtimeRef = useRef<LabRuntime | null>(null);
  const throttleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A ponte pode chegar antes de o engine existir: guarda e aplica quando ele nascer. */
  const bridgeRef = useRef<RealBridge | null>(null);

  // A config só é lida no cliente, depois da hidratação (evita divergência servidor × cliente).
  useEffect(() => {
    const c = loadLabConfig();
    configRef.current = c;
    setConfigState(c);
    setLoaded(true);
  }, []);

  const updateConfig = useCallback((partial: Partial<LabConfig>) => {
    const next = clampLabConfig({ ...configRef.current, ...partial });
    configRef.current = next;
    setConfigState(next);
    saveLabConfig(next);
    runtimeRef.current?.updateConfig(partial);
  }, []);

  // Liga/desliga o runtime conforme `labOn`.
  useEffect(() => {
    if (!loaded) return;
    if (!config.labOn) {
      if (runtimeRef.current) {
        runtimeRef.current.stop();
        runtimeRef.current = null;
      }
      setView(null);
      setStatus(IDLE);
      return;
    }
    if (runtimeRef.current) return;

    const rt = new LabRuntime(createDeps());
    runtimeRef.current = rt;
    rt.setAccount(opts.hasAccount, opts.accountId);
    let offEngine: (() => void) | null = null;
    let dead = false;

    const refresh = () => {
      if (throttleRef.current) return;
      throttleRef.current = setTimeout(() => {
        throttleRef.current = null;
        if (!dead && rt.engine) setView(rt.engine.getView());
      }, VIEW_THROTTLE_MS);
    };

    // O engine nasce logo após abrir o store: assina já, para os cards aparecerem
    // ("Coletando N/301") enquanto as volatilidades ainda carregam.
    const attach = () => {
      if (dead || offEngine || !rt.engine) return;
      rt.engine.setRealBridge(bridgeRef.current);
      offEngine = rt.engine.subscribe(refresh);
      setView(rt.engine.getView());
    };
    const offStatus = rt.onChange(() => {
      attach();
      // Ao ficar pronto, a tela já sai com o histórico completo (sem esperar o throttle).
      if (!dead && rt.status.phase === 'ready' && rt.engine) setView(rt.engine.getView());
      setStatus({ ...rt.status });
    });

    rt.start(configRef.current).then(attach).catch(() => { /* parado durante a carga */ });

    return () => {
      dead = true;
      offStatus();
      offEngine?.();
      if (throttleRef.current) { clearTimeout(throttleRef.current); throttleRef.current = null; }
      rt.stop();
      if (runtimeRef.current === rt) runtimeRef.current = null;
    };
    // a conta é tratada no efeito abaixo, sem religar o runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, config.labOn]);

  // Fechar ou esconder a aba: grava já o que está em memória (até 30 s de validação se perderiam).
  useEffect(() => {
    if (!config.labOn) return;
    const flush = () => { void runtimeRef.current?.engine?.flush(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [config.labOn]);

  useEffect(() => {
    runtimeRef.current?.setAccount(opts.hasAccount, opts.accountId);
  }, [opts.hasAccount, opts.accountId, status.phase]);

  const getRngHealth = useCallback((sym: string): RngHealth | null => {
    return runtimeRef.current?.engine?.getRngHealth(sym) ?? null;
  }, []);

  const NOT_READY = { ok: false, reason: 'O laboratório ainda está carregando.' } as const;
  const actions: LabActions = {
    selectManual: (sel, o) => runtimeRef.current?.engine?.selectManual(sel, o) ?? NOT_READY,
    clearManual: () => runtimeRef.current?.engine?.clearManual() ?? NOT_READY,
    resetPaper: () => { runtimeRef.current?.engine?.resetPaper(); },
    exportCsv: (opts?: LabCsvOptions) => runtimeRef.current?.engine?.exportTradesCSV(opts) ?? '',
    generateNow: async () => { await runtimeRef.current?.engine?.generateNow(); },
    requestAnalysisMode: (mode) => {
      const why = runtimeRef.current?.engine?.analysisModeBlock(mode) ?? null;
      if (why) return { ok: false, reason: why };
      updateConfig({ analysisMode: mode }); // sem engine (laboratório desligado) não há ciclo: troca direto
      return { ok: true };
    },
    requestExec: (exec) => {
      const why = runtimeRef.current?.engine?.execBlock(exec) ?? null;
      if (why) return { ok: false, reason: why };
      updateConfig({ exec });
      return { ok: true };
    },
    analyzeDigitsNow: () => { runtimeRef.current?.engine?.analyzeDigitsNow(); },
    pinPattern: (id, on) => { runtimeRef.current?.engine?.pinPattern(id, on); },
    removePattern: (id) => runtimeRef.current?.engine?.removePattern(id) ?? false,
    reactivatePattern: (id) => runtimeRef.current?.engine?.reactivatePattern(id) ?? false,
    exportPatterns: () => runtimeRef.current?.engine?.exportPatterns() ?? '',
    importPatterns: (json) => runtimeRef.current?.engine?.importPatterns(json) ?? { imported: 0, skipped: 0 },
    clearData: async (filter) => { await runtimeRef.current?.engine?.clearData(filter); },
    setRealBridge: (b) => { bridgeRef.current = b; runtimeRef.current?.engine?.setRealBridge(b); },
    recordRealResult: (res) => { runtimeRef.current?.engine?.recordRealResult(res); },
    realAborted: (opts) => { runtimeRef.current?.engine?.realAborted(opts); },
    recordLateRealResult: (res) => { runtimeRef.current?.engine?.recordLateRealResult(res); },
    requestMode: (mode, opts) => runtimeRef.current?.engine?.requestMode(mode, opts) ?? NOT_READY,
    revokeReal: (reason) => { runtimeRef.current?.engine?.revokeReal(reason); },
    realEntryBlock: () => (runtimeRef.current?.engine ? runtimeRef.current.engine.realEntryBlock() : NOT_READY.reason),
    realLimits: () => runtimeRef.current?.engine?.realLimits() ?? null,
    legacyRealTrades: () => runtimeRef.current?.engine?.legacyRealTrades() ?? [],
    loadRealTrades: (account, trades) => { runtimeRef.current?.engine?.loadRealTrades(account, trades); },
    endCycle: () => runtimeRef.current?.engine?.endCycle() ?? NOT_READY,
    releasePause: (sym) => { runtimeRef.current?.engine?.releasePause(sym); },
  };

  return { config, updateConfig, view, status, getRngHealth, actions };
}

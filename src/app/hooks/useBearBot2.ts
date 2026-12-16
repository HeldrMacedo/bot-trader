import { useState, useEffect, useRef, useCallback } from 'react';
import { WIN_TONES, LOSS_TONES } from './resultTones';
import { BearBotEngine, createEngine } from '../services/BearBot2Engine';
import { classicLease } from './realLeases';
import { DerivService } from '../services/DerivService';
import { persistBotOperation } from '../services/botOperationPersistence';
import {
  BotConfig, BotState, MARKETS, ProposalEntry, extractLastDigit,
} from '../services/bearbot2.types';

const SAFETY_TIMEOUT_MS = 30_000;
/** Quanto tempo esperamos o POC de um contrato que passou do timeout de segurança. */
const LATE_CONTRACT_TTL_MS = 10 * 60_000;

// extractLastDigit vive em bearbot2.types (puro); reexportado aqui para quem já importava do hook
export { extractLastDigit };

function isTerminalContract(contract: any): boolean {
  if (contract.is_valid_to_sell === 1 || contract.is_sold === 1 || contract.is_sold === true) return true;
  const status = String(contract.status || '').toLowerCase();
  return status === 'won' || status === 'lost';
}

export function useBearBot() {
  const engineRef = useRef<BearBotEngine>(createEngine());
  const [state, setState] = useState<BotState>(engineRef.current.getState());
  const [config, setConfigState] = useState<BotConfig>(engineRef.current.getConfig());
  const [isConnected, setIsConnected] = useState(false);
  const [accountInfo, setAccountInfo] = useState<any>(null);
  // Settlement runs inside a listener registered once; the ref gives it the
  // account active now, not the one captured when the listener was created.
  const accountInfoRef = useRef<any>(null);
  accountInfoRef.current = accountInfo;
  const audioCtxRef = useRef<AudioContext | null>(null);
  const safetyTimeouts = useRef<ReturnType<typeof setTimeout>[]>([]);
  /** Kind used for settlement (single mode or 'combo'). */
  const pendingKindRef = useRef<string | null>(null);
  /** contract_id → leg kind for partial combo demotion tracking */
  const openContractsRef = useRef<Map<number, string>>(new Map());
  const settledIdsRef = useRef<Set<number>>(new Set());
  /** Stake de cada contrato real aberto, para a liquidação tardia. */
  const contractInfoRef = useRef<Map<number, { stake: number }>>(new Map());
  /**
   * Contratos que passaram do timeout de segurança: o lock foi solto sem contar nada, mas o contrato
   * pode ainda estar aberto na Deriv. Quando o POC terminal chega, o resultado é contabilizado (#33).
   */
  const lateContractsRef = useRef<Map<number, { kind: string; stake: number; expires: number; group?: number }>>(new Map());
  /** Combo que passou do timeout: as pernas tardias somam num só trade (um passo de gale). */
  const lateCombosRef = useRef<Map<number, { legs: number; profit: number; stake: number; exits: number[] }>>(new Map());
  const proposalsRef = useRef<Record<string, ProposalEntry>>({});
  const playWinSoundRef = useRef<() => void>(() => { });
  const playLossSoundRef = useRef<() => void>(() => { });
  const mountedRef = useRef(true);
  const executeTradeRef = useRef<(kind: string) => Promise<void>>(async () => { });

  const clearSafetyTimeouts = useCallback(() => {
    safetyTimeouts.current.forEach(clearTimeout);
    safetyTimeouts.current = [];
  }, []);

  const armSafetyTimeout = useCallback((label: string) => {
    clearSafetyTimeouts();
    const timeout = setTimeout(() => {
      const engine = engineRef.current;
      if (engine.getState().tradeLock) {
        const now = Date.now();
        const legs = [...openContractsRef.current];
        // perna já liquidada só existe no engine, e o abort abaixo a descartaria: ela entra no grupo tardio (R07)
        const settled = pendingKindRef.current === 'combo' ? engine.comboSettled() : null;
        const combo = pendingKindRef.current === 'combo' && (legs.length > 1 || (legs.length === 1 && settled !== null));
        const group = combo ? legs[0][0] : undefined;
        if (group !== undefined) lateCombosRef.current.set(group, {
          legs: legs.length, profit: settled?.profit ?? 0, stake: settled?.stake ?? 0, exits: settled?.exits ?? [],
        });
        for (const [id, kind] of legs) {
          const info = contractInfoRef.current.get(id);
          contractInfoRef.current.delete(id);
          lateContractsRef.current.set(id, {
            kind: combo ? 'combo' : kind, stake: info?.stake ?? engine.getState().curStake,
            expires: now + LATE_CONTRACT_TTL_MS, group,
          });
        }
        openContractsRef.current.clear();
        pendingKindRef.current = null;
        engine.abortPendingTrade(`⏱ Timeout ${label} · lock liberado sem alterar PnL/gale`);
      }
    }, SAFETY_TIMEOUT_MS);
    safetyTimeouts.current.push(timeout);
  }, [clearSafetyTimeouts]);

  // ── Pre-opened Proposals (Quick Buy) ──
  const propKey = useCallback((ct: string, barrier: number) => {
    const cfg = engineRef.current.getConfig();
    const st = engineRef.current.getState();
    return `${cfg.activeSym}|${ct}|${barrier}|${+st.curStake.toFixed(2)}`;
  }, []);

  const forgetAllProposals = useCallback(() => {
    const derivService = DerivService.getInstance();
    derivService.send({ forget_all: 'proposal' }).catch((err) => {
      console.error('Forget all proposals error:', err);
    });
    proposalsRef.current = {};
  }, []);

  const ensureProposal = useCallback((ct: string, barrier: number) => {
    if (!accountInfo) return;
    const derivService = DerivService.getInstance();
    const cfg = engineRef.current.getConfig();
    const st = engineRef.current.getState();
    const key = propKey(ct, barrier);
    const p = proposalsRef.current[key];
    if (p && (p.id || p.pending)) return;

    proposalsRef.current[key] = { id: null, ready: false, pending: true, ct, barrier };
    const stakeVal = +st.curStake.toFixed(2);

    derivService.send({
      proposal: 1,
      subscribe: 1,
      amount: stakeVal,
      basis: 'stake',
      contract_type: ct,
      currency: 'USD',
      duration: 1,
      duration_unit: 't',
      underlying_symbol: cfg.activeSym,
      barrier: String(barrier),
      passthrough: { pkey: key },
    }).catch((err) => {
      if (err?.code === 'AlreadySubscribed') {
        return;
      }
      console.error('Ensure proposal error:', err);
      if (proposalsRef.current[key]) {
        proposalsRef.current[key].pending = false;
      }
    });
  }, [propKey, accountInfo]);

  const refreshProposals = useCallback(() => {
    const required = engineRef.current.getRequiredProposals();
    required.forEach(({ ct, barrier }) => {
      ensureProposal(ct, barrier);
    });
  }, [ensureProposal]);

  const getProp = useCallback((ct: string, barrier: number) => {
    const key = propKey(ct, barrier);
    const p = proposalsRef.current[key];
    return (p && p.id && p.ready) ? p : null;
  }, [propKey]);

  const invalidateConsumedProposals = useCallback(() => {
    for (const k in proposalsRef.current) {
      const p = proposalsRef.current[k];
      if (p) {
        p.id = null;
        p.ready = false;
        p.pending = false;
      }
    }
  }, []);

  const buildProposalMap = useCallback(() => {
    const map = new Map<string, string>();
    const required = engineRef.current.getRequiredProposals();
    for (const req of required) {
      const p = getProp(req.ct, req.barrier);
      if (p && p.id) {
        map.set(`${req.ct}|${req.barrier}`, p.id);
      }
    }
    return map;
  }, [getProp]);

  // ── Trade Execution ──
  const placeTrade = useCallback(async (kind: string): Promise<number | null> => {
    const engine = engineRef.current;
    // REAL: a posse é confirmada antes da compra (R08). Sem Web Locks vale só o aviso do `tradingLock`, como antes.
    const lease = classicLease();
    if (!engine.getConfig().paperMode && lease.supported && !lease.held() && !(await lease.acquire())) {
      engine.addLog('⛔ Laboratório W/L operando REAL em outra aba: ordem não enviada.', 'warn');
      return null;
    }
    if (!mountedRef.current) return null; // saiu da página durante a espera (ou antes do disparo agendado)
    const prep = engine.prepareTrade(kind, buildProposalMap());
    if (!prep) return null;
    const stillOurs = () => mountedRef.current && (!lease.supported || lease.held());

    pendingKindRef.current = prep.kind;

    if (prep.isPaper) {
      // Liquida no próximo tick com o payout real; o listener onTradeFinished
      // (abaixo) libera o timeout de segurança e toca o som.
      if (!engine.startPaperTrade(kind)) {
        engine.abortPendingTrade('Paper: ticks insuficientes para simular');
        pendingKindRef.current = null;
        return null;
      }
      armSafetyTimeout('paper');
      return null;
    }

    const derivService = DerivService.getInstance();
    const cfg = engine.getConfig();
    const st = engine.getState();
    const stakeVal = +st.curStake.toFixed(2);

    // ── Combo: two independent buys ──
    if (prep.kind === 'combo' && prep.legs?.length) {
      openContractsRef.current.clear();
      const opened: Array<{ contractId: number; legKind: string }> = [];

      // Send both legs at once so they start on the same tick (1-tick contracts)
      const responses = await Promise.all(prep.legs.map((leg) =>
        derivService.send(leg.payload, stillOurs).catch((e: unknown) => {
          console.error('Combo leg error:', e);
          return null;
        })
      ));
      responses.forEach((response, i) => {
        if (response?.buy?.contract_id == null) return null;
        const contractId = Number(response.buy.contract_id);
        const legKind = prep.legs![i].legKind;
        opened.push({ contractId, legKind });
        openContractsRef.current.set(contractId, legKind);
        contractInfoRef.current.set(contractId, { stake: stakeVal });
        derivService.subscribe({
          proposal_open_contract: 1,
          contract_id: contractId,
        }).catch(() => { });
      });

      if (opened.length === 0) {
        engine.abortPendingTrade('Combo: nenhuma perna aberta · abort sem gale');
        pendingKindRef.current = null;
        openContractsRef.current.clear();
        return null;
      }

      const comboOver = cfg.comboOver ?? 5;
      const comboUnder = cfg.comboUnder ?? 4;
      const isFast = prep.usedProposal;
      engine.addLog(`▶ COMBO Over>${comboOver} + Under<${comboUnder} · $${stakeVal}×2 · ${cfg.activeSym}${isFast ? ' ⚡' : ''}`, 'info');

      if (prep.legs.some((l) => l.usedProposal)) {
        invalidateConsumedProposals();
        refreshProposals();
      }

      if (opened.length === 1) {
        // Partial open: demote combo → single-leg settlement
        engine.demoteComboToSingle();
        pendingKindRef.current = opened[0].legKind;
        engine.getState(); // ensure notify path available
      } else {
        pendingKindRef.current = 'combo';
      }

      armSafetyTimeout('combo');
      return null;
    }

    // ── Single-leg real buy ──
    try {
      if (!prep.payload) {
        engine.abortPendingTrade('Payload de compra ausente');
        pendingKindRef.current = null;
        return null;
      }
      const response = await derivService.send(prep.payload, stillOurs);
      if (response?.buy?.contract_id != null) {
        const contractId = Number(response.buy.contract_id);
        openContractsRef.current.set(contractId, prep.kind);
        contractInfoRef.current.set(contractId, { stake: stakeVal });

        const sym = prep.kind === 'differ' ? '≠' : prep.kind === 'over' ? '>' : '<';
        const isFast = prep.usedProposal;
        engine.addLog(`▶ ${prep.kind.toUpperCase()} ${sym}${cfg.digit} · $${stakeVal} · ${cfg.activeSym}${isFast ? ' ⚡' : ''}`, 'info');

        if (prep.usedProposal) {
          invalidateConsumedProposals();
          refreshProposals();
        }

        derivService.subscribe({
          proposal_open_contract: 1,
          contract_id: contractId,
        }).catch(() => { });
        armSafetyTimeout('buy');
        return contractId;
      }
      engine.abortPendingTrade('Buy sem contract_id · lock liberado');
      pendingKindRef.current = null;
      openContractsRef.current.clear();
      contractInfoRef.current.clear();
    } catch (e: any) {
      engine.abortPendingTrade(`Erro na compra · ${e?.message || 'API'} · sem gale`);
      pendingKindRef.current = null;
      openContractsRef.current.clear();
      contractInfoRef.current.clear();
      console.error('Trade error:', e);
    }
    return null;
  }, [armSafetyTimeout, clearSafetyTimeouts, buildProposalMap, invalidateConsumedProposals, refreshProposals]);

  const executeTrade = useCallback(async (kind: string): Promise<number | null> => {
    try {
      return await placeTrade(kind);
    } finally {
      // nada ficou aberto e o robô está desligado: a posse não pode sobrar (o efeito da trava pode nem ter visto a ordem)
      const engine = engineRef.current;
      if (!engine.getConfig().autoOn && !engine.getState().tradeLock) classicLease().release();
    }
  }, [placeTrade]);

  // Saiu da página: nenhuma compra pendente vale mais, nem a que ainda espera a posse.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; classicLease().release(); };
  }, []);

  executeTradeRef.current = async (kind: string) => { await executeTrade(kind); };

  const handleContractSettlement = useCallback((contract: any) => {
    if (!isTerminalContract(contract)) return;

    const contractId = contract.contract_id != null ? Number(contract.contract_id) : null;
    // Only settle contracts bought by this hook: the shared socket replays old
    // subscriptions on reconnect and carries POCs from other modules, which
    // would otherwise show up as phantom trades and drive the gale.
    if (contractId != null && !openContractsRef.current.has(contractId) && lateContractsRef.current.has(contractId)) {
      const late = lateContractsRef.current.get(contractId)!;
      lateContractsRef.current.delete(contractId);
      if (late.expires <= Date.now()) { if (late.group !== undefined) lateCombosRef.current.delete(late.group); return; } // prazo de 10 min vale aqui também
      if (settledIdsRef.current.has(contractId)) return;
      settledIdsRef.current.add(contractId);
      const profit = Number(contract.profit);
      persistBotOperation(contract, accountInfoRef.current);
      const exit = contract.exit_spot !== undefined ? Number(String(contract.exit_spot).slice(-1)) : null;
      const stake = Number.isFinite(Number(contract.buy_price)) && Number(contract.buy_price) > 0 ? Number(contract.buy_price) : late.stake;
      if (late.group !== undefined) {
        const g = lateCombosRef.current.get(late.group);
        if (!g) return;
        g.legs--; g.profit += profit; g.stake += stake; if (exit !== null) g.exits.push(exit);
        if (g.legs > 0) return;
        lateCombosRef.current.delete(late.group);
        const net = +g.profit.toFixed(2);
        const exits = [...new Set(g.exits)];
        // como no combo normal: WIN só com ganho líquido
        engineRef.current.settleLateContract({ profit: net, isLoss: net <= 0, kind: 'combo', exitDig: exits.length > 1 ? exits.join('/') : (exits[0] ?? null), audit: null, stake: +g.stake.toFixed(2) });
        return;
      }
      engineRef.current.settleLateContract({ profit, isLoss: profit < 0, kind: late.kind, exitDig: exit, audit: null, stake, contractId });
      return;
    }
    if (contractId == null || !openContractsRef.current.has(contractId)) return;
    if (settledIdsRef.current.has(contractId)) return;
    settledIdsRef.current.add(contractId);
    // Limitar o tamanho do cache para evitar vazamento de memória
    if (settledIdsRef.current.size > 100) {
      const firstItem = settledIdsRef.current.values().next().value;
      if (firstItem !== undefined) {
        settledIdsRef.current.delete(firstItem);
      }
    }

    const profit = Number(contract.profit);
    const isLoss = profit < 0;
    let exitDig: number | null = null;
    let audit: any = null;

    if (contract.exit_spot !== undefined) {
      exitDig = Number(String(contract.exit_spot).slice(-1));
    }
    if (contract.audit_details?.all_ticks) {
      const details = contract.audit_details.all_ticks.filter(
        (t: any) => t.tick_display_value !== undefined
      );
      if (details.length >= 3) {
        audit = {
          tick_previous: details[0].tick_display_value.slice(-1),
          tick_start: details[1].tick_display_value.slice(-1),
          tick_end: details[2].tick_display_value.slice(-1),
        };
      }
    }

    // Per-contract leg kind (combo partial demotes to single-leg settlement)
    let kind = openContractsRef.current.get(contractId)!;

    // Full combo uses kind 'combo' for both legs
    if (pendingKindRef.current === 'combo' && engineRef.current.isComboPending()) {
      kind = 'combo';
    }

    openContractsRef.current.delete(contractId);
    contractInfoRef.current.delete(contractId);

    persistBotOperation(contract, accountInfoRef.current);

    engineRef.current.settleContract(profit, isLoss, kind, exitDig, audit, contractId);

    // Clear pending when lock released (single or combo finished)
    if (!engineRef.current.getState().tradeLock) {
      clearSafetyTimeouts();
      pendingKindRef.current = null;
      openContractsRef.current.clear();
      if (!isLoss) playWinSoundRef.current();
      else playLossSoundRef.current();
    }
  }, [clearSafetyTimeouts]);

  useEffect(() => {
    const derivService = DerivService.getInstance();
    const engine = engineRef.current;

    // Subscribe to engine: keep React config in sync when multi/pattern mutates activeSym/digit
    const unsubState = engine.subscribe((newState) => {
      setState(newState);
      setConfigState(engine.getConfig());
    });

    const unsubLog = engine.onLog(() => {
      // Logs already mirrored into state
    });

    const unsubAutoTrade = engine.onAutoTrade((kind) => {
      setTimeout(() => executeTradeRef.current(kind), 0);
    });

    // Papel liquida dentro do engine (próximo tick): libera timeout e toca o som.
    // Real segue por handleContractSettlement.
    const unsubTradeFinished = engine.onTradeFinished((t) => {
      if (!t.paper) return;
      clearSafetyTimeouts();
      pendingKindRef.current = null;
      if (t.resultado === 'WIN') playWinSoundRef.current();
      else playLossSoundRef.current();
    });

    const checkConnection = () => {
      setIsConnected(derivService.isMarketConnected);
    };
    checkConnection();

    const onOpenId = derivService.observerInstance.on('open', checkConnection);
    const onCloseId = derivService.observerInstance.on('close', checkConnection);
    const onMarketOpenId = derivService.observerInstance.on('market.open', checkConnection);

    const onTickId = derivService.observerInstance.on('deriv.tick', (data: any) => {
      if (data.tick) {
        const { symbol, quote: price } = data.tick;
        const lastDigit = extractLastDigit(price, symbol);
        if (lastDigit !== null) {
          engine.processTick(symbol, price, lastDigit);
        }
      }
    });

    const onPocId = derivService.observerInstance.on('deriv.proposal_open_contract', (data: any) => {
      if (data.proposal_open_contract) {
        handleContractSettlement(data.proposal_open_contract);
      }
    });

    const onProposalId = derivService.observerInstance.on('message', (data: any) => {
      if (data?.msg_type === 'proposal' && data.proposal) {
        const pkey = data.passthrough?.pkey;
        if (pkey && proposalsRef.current[pkey]) {
          proposalsRef.current[pkey].id = data.proposal.id;
          proposalsRef.current[pkey].ready = true;
          proposalsRef.current[pkey].pending = false;
        }
        // Payout real (lucro por $1) alimenta a liquidação do papel
        const ask = Number(data.proposal.ask_price);
        const payout = Number(data.proposal.payout);
        const echo = data.echo_req;
        if (ask > 0 && payout > ask && echo?.underlying_symbol && echo?.contract_type) {
          engineRef.current.setPayout(
            echo.underlying_symbol, echo.contract_type, Number(echo.barrier), (payout - ask) / ask,
          );
        }
      }
    });

    const onAccountId = derivService.observerInstance.on('account.update', (data: any) => {
      setAccountInfo(data);
    });

    const storageAccounts = derivService.getStorageDerivAccount();
    if (storageAccounts && storageAccounts.length > 0) {
      setAccountInfo(storageAccounts[0]);
    }

    return () => {
      unsubState();
      unsubLog();
      unsubAutoTrade();
      unsubTradeFinished();
      derivService.observerInstance.removeById(onOpenId);
      derivService.observerInstance.removeById(onCloseId);
      derivService.observerInstance.removeById(onMarketOpenId);
      derivService.observerInstance.removeById(onTickId);
      derivService.observerInstance.removeById(onPocId);
      derivService.observerInstance.removeById(onProposalId);
      derivService.observerInstance.removeById(onAccountId);
      safetyTimeouts.current.forEach(clearTimeout);
      forgetAllProposals();
    };
  }, [handleContractSettlement, forgetAllProposals]);

  // Synchronize proposals when parameters change
  useEffect(() => {
    if (!isConnected || !accountInfo) return;
    forgetAllProposals();
    const t = setTimeout(() => {
      refreshProposals();
    }, 50);
    return () => clearTimeout(t);
  }, [
    isConnected,
    accountInfo,
    config.activeSym,
    config.mode,
    config.digit,
    config.stake,
    config.comboOver,
    config.comboUnder,
    config.differDynamicDigit,
    state.curStake,
    forgetAllProposals,
    refreshProposals,
  ]);

  // PropKeeper: periodically ensures valid pre-opened proposals exist for active setup
  useEffect(() => {
    if (!isConnected || !accountInfo) return;
    const intervalId = setInterval(() => {
      if (!engineRef.current.getState().tradeLock) {
        refreshProposals();
      }
    }, 4000);
    return () => clearInterval(intervalId);
  }, [isConnected, accountInfo, refreshProposals]);

  useEffect(() => {
    const derivService = DerivService.getInstance();
    if (!isConnected) return;

    // Always subscribe to every market: IntelPanel sync + MarketGrid scores
    // need ticks from all symbols, not only the active one / multi mode.
    MARKETS.forEach(m => {
      derivService.subscribe({ ticks: m.sym }).catch(() => {
        // A silent failure here degrades the cross-market pillars without a trace:
        // that market's pattern freezes and its score goes stale.
        engineRef.current.addLog(`⚠ Sem stream de ticks para ${m.sym} · inteligência desse mercado fica desatualizada`, 'warn');
      });
    });
  }, [isConnected]);

  const updateConfig = useCallback((updates: Partial<BotConfig>) => {
    engineRef.current.updateConfig(updates);
    setConfigState(engineRef.current.getConfig());
  }, []);

  // ── Áudio ──
  const getAudioCtx = useCallback(() => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    return audioCtxRef.current;
  }, []);

  const playTone = useCallback((freq: number, start: number, dur: number, type: OscillatorType, gainVal: number) => {
    if (!config.soundOn) return;
    try {
      const ctx = getAudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = type; osc.frequency.value = freq;
      osc.connect(gainNode); gainNode.connect(ctx.destination);
      const t = ctx.currentTime + start;
      gainNode.gain.setValueAtTime(0, t);
      gainNode.gain.linearRampToValueAtTime(gainVal, t + 0.01);
      gainNode.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.start(t); osc.stop(t + dur + 0.02);
    } catch (e) { console.error(e); }
  }, [config.soundOn, getAudioCtx]);

  const playWinSound = useCallback(() => {
    for (const t of WIN_TONES) playTone(t.freq, t.start, t.dur, t.type, t.gain);
  }, [playTone]);

  const playLossSound = useCallback(() => {
    for (const t of LOSS_TONES) playTone(t.freq, t.start, t.dur, t.type, t.gain);
  }, [playTone]);

  playWinSoundRef.current = playWinSound;
  playLossSoundRef.current = playLossSound;

  // ── Controles ──
  const startBot = useCallback(() => {
    getAudioCtx();
    const res = engineRef.current.startBot();
    setConfigState(engineRef.current.getConfig());
    return res;
  }, [getAudioCtx]);

  const stopBot = useCallback(() => {
    engineRef.current.stopBot();
    setConfigState(engineRef.current.getConfig());
  }, []);

  const hasLateContract = useCallback((): boolean => {
    const now = Date.now();
    for (const [id, c] of lateContractsRef.current) if (c.expires <= now) {
      lateContractsRef.current.delete(id);
      if (c.group !== undefined) lateCombosRef.current.delete(c.group);
    }
    return lateContractsRef.current.size > 0;
  }, []);

  /** Devolve false quando a trava do laboratório recusa: o contrato aberto segue sendo acompanhado. */
  const abortOp = useCallback((): boolean => {
    if (!engineRef.current.abortOp()) return false;
    clearSafetyTimeouts();
    openContractsRef.current.clear();
    contractInfoRef.current.clear();
    pendingKindRef.current = null;
    settledIdsRef.current.clear();
    setConfigState(engineRef.current.getConfig());
    return true;
  }, [clearSafetyTimeouts]);

  const resetStats = useCallback(() => {
    engineRef.current.resetStats();
  }, []);

  const manualFire = useCallback((kind: string) => {
    getAudioCtx();
    // Gate only — single prepareTrade happens inside executeTrade
    if (!engineRef.current.tryManualFire()) return;
    executeTrade(kind);
  }, [executeTrade, getAudioCtx]);

  const exportCSV = useCallback(() => {
    const csv = engineRef.current.exportTradesCSV();
    if (!csv) return;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bearbot_trades_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, []);

  const switchAccount = useCallback(async (isVirtual: boolean) => {
    const derivService = DerivService.getInstance();
    if (accountInfo) {
      const targetToken = accountInfo.tokens.find((t: any) => t.is_virtual === isVirtual)?.token;
      if (targetToken) {
        await derivService.switchAccount(targetToken);
      }
    }
  }, [accountInfo]);

  const getDynamicDifferDigit = useCallback((sym?: string) => {
    return engineRef.current.computeDynamicDifferDigit(sym || engineRef.current.getConfig().activeSym);
  }, []);

  return {
    state,
    config,
    updateConfig,
    hasLateContract,
    executeTrade,
    startBot,
    stopBot,
    abortOp,
    resetStats,
    manualFire,
    setExternalHold: (reason: string | null) => engineRef.current.setExternalHold(reason),
    exportCSV,
    isConnected,
    accountInfo,
    switchAccount,
    getDynamicDifferDigit
  };
}

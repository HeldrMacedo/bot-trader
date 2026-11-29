"use client";

import { useEffect, useRef } from 'react';
import type { BotConfig, BotState } from '../services/bearbot2.types';
import type { RealEntryRequest } from '../services/patternLab/decision';
import type { RealBridge } from '../services/patternLab/PatternLabEngine';
import type { LabActions } from './useBearPatternLab';

/** O que a ponte precisa do bot clássico (vem do `useBearBot2`). */
export interface BridgeBot {
  readonly state: BotState;
  readonly config: BotConfig;
  updateConfig(updates: Partial<BotConfig>): void;
  executeTrade(kind: string): Promise<void>;
  resetGale(): void;
  /** Estado FRESCO do engine (o `state` do React só atualiza no próximo render). */
  getLiveState(): BotState;
}

type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted'>;

interface Args {
  labOn: boolean;
  hasAccount: boolean;
  bot: BridgeBot;
  actions: Actions;
}

/**
 * Ponte entre o laboratório W/L e o engine clássico para entradas REAIS (D46). O laboratório decide
 * o que e quando; aqui o pedido vira `activeSym`/`mode`/`digit` + `executeTrade`, e o `TradeLog` real
 * volta como resultado. Stake, gale, stop win/loss e taxa continuam sendo do engine clássico.
 */
export function useLabExecution({ labOn, hasAccount, bot, actions }: Args): void {
  const botRef = useRef(bot);
  const acc = useRef(hasAccount);
  const actionsRef = useRef(actions);
  botRef.current = bot;
  acc.current = hasAccount;
  actionsRef.current = actions;

  /** Pedido em andamento: quantos trades o engine tinha quando pedimos. */
  const pending = useRef<{ tradesLen: number } | null>(null);
  const prevLock = useRef(false);

  useEffect(() => {
    if (!labOn) return;
    const bridge: RealBridge = {
      available: () => {
        const b = botRef.current;
        if (!acc.current) return 'Conecte uma conta para operar no real.';
        if (b.config.paperMode) return 'Desligue o Paper Trading do bot clássico para operar no real.';
        if (b.config.autoOn) return 'Pare o robô clássico antes de operar no real do laboratório.';
        return null;
      },
      gate: () => {
        const b = botRef.current;
        const st = b.getLiveState();
        if (!acc.current) return 'Conecte uma conta para operar no real.';
        if (b.config.paperMode) return 'Desligue o Paper Trading do bot clássico para operar no real.';
        if (b.config.autoOn) return 'Robô clássico ligado: pare-o para operar no real do laboratório.';
        if (st.pnl <= -Math.abs(b.config.stopLoss)) return 'Stop Loss do real atingido.';
        if (st.pnl >= Math.abs(b.config.stopWin)) return 'Stop Win do real atingido.';
        if (st.tradeLock || pending.current) return 'Operação em andamento no bot.';
        return null;
      },
      fire: (req: RealEntryRequest) => {
        const b = botRef.current;
        if (pending.current) return false;
        const tradesLen = b.getLiveState().trades.length;
        pending.current = { tradesLen };
        b.updateConfig({ activeSym: req.sym, mode: req.kind, digit: req.barrier, differDynamicDigit: false });
        void b.executeTrade(req.kind).then(() => {
          // prepareTrade recusou (stop, taxa) ou a compra falhou: sem lock e sem trade novo
          const live = botRef.current.getLiveState();
          if (pending.current && !live.tradeLock && live.trades.length === pending.current.tradesLen) {
            pending.current = null;
            actionsRef.current.realAborted();
          }
        }, () => {
          if (pending.current) { pending.current = null; actionsRef.current.realAborted(); }
        });
        return true;
      },
      resetGale: () => botRef.current.resetGale(),
    };
    actionsRef.current.setRealBridge(bridge);
    return () => { actionsRef.current.setRealBridge(null); pending.current = null; };
  }, [labOn]);

  // Liquidação: o engine clássico grava o TradeLog real e solta o lock.
  const { state } = bot;
  useEffect(() => {
    const p = pending.current;
    const lock = state.tradeLock;
    const wasLocked = prevLock.current;
    prevLock.current = lock;
    if (!p) return;
    if (state.trades.length > p.tradesLen) {
      const t = state.trades[0];
      if (t.paper) return;
      pending.current = null;
      const stake = Number(t.stake);
      const profit = Number(t.lucro);
      const win = t.resultado === 'WIN';
      const entry = Number(t.audit?.tick_start);
      actionsRef.current.recordRealResult({
        win, profit, stake,
        payout: win && stake > 0 ? +(profit / stake).toFixed(4) : null,
        entryDigit: Number.isFinite(entry) && t.audit?.tick_start !== '—' ? entry : null,
        exitDigit: Number(t.saiu),
      });
    } else if (wasLocked && !lock) {
      // lock liberado sem trade novo: timeout de segurança ou erro depois da compra
      pending.current = null;
      actionsRef.current.realAborted();
    }
  }, [state.trades, state.tradeLock]);
}

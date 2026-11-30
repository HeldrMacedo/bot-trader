"use client";

import { useEffect, useRef } from 'react';
import type { BotConfig, BotState, TradeLog } from '../services/bearbot2.types';
import type { RealEntryRequest } from '../services/patternLab/decision';
import type { RealBridge } from '../services/patternLab/PatternLabEngine';
import type { LabActions } from './useBearPatternLab';

/** O que a ponte precisa do bot clássico (vem do `useBearBot2`). */
export interface BridgeBot {
  readonly state: BotState;
  readonly config: BotConfig;
  /** Ordem real de contrato próprio (`BearBot2Engine.fireExternal`): não altera a config da tela. */
  /** Resolve com o `contract_id` comprado (null/undefined quando não abriu contrato). */
  executeExternal(order: { sym: string; kind: 'over' | 'under' | 'differ'; barrier: number }): Promise<number | null | void>;
  resetGale(): void;
  /** Estado FRESCO do engine (o `state` do React só atualiza no próximo render). */
  getLiveState(): BotState;
  /** Config FRESCA do engine (a prop `config` do React vem um render atrasada). */
  getLiveConfig(): BotConfig;
  /** Há contrato real que passou do timeout e ainda pode liquidar (`useBearBot.hasLateContract`). */
  hasLateContract(): boolean;
  /** Trava externa do clássico (startBot e disparo manual) enquanto o ciclo REAL do laboratório está aberto. */
  setExternalHold(reason: string | null): void;
}

type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted' | 'recordLateRealResult' | 'requestMode'>;

interface Args {
  labOn: boolean;
  hasAccount: boolean;
  /** Identidade da conta Deriv ativa (o token ativo; null sem conta): o REAL foi confirmado para ela. */
  accountId: string | null;
  bot: BridgeBot;
  actions: Actions;
}

/**
 * Ponte entre o laboratório W/L e o engine clássico para entradas REAIS (D46). O laboratório decide
 * o que e quando; aqui o pedido vira `activeSym`/`mode`/`digit` + `executeTrade`, e o `TradeLog` real
 * volta como resultado. Stake, gale, stop win/loss e taxa continuam sendo do engine clássico.
 */
export function useLabExecution({ labOn, hasAccount, accountId, bot, actions }: Args): void {
  const botRef = useRef(bot);
  const acc = useRef(hasAccount);
  const actionsRef = useRef(actions);
  botRef.current = bot;
  acc.current = hasAccount;
  actionsRef.current = actions;

  /**
   * Pedido em andamento: o trade mais novo do engine quando pedimos. A liquidação é reconhecida pela
   * IDENTIDADE do topo da lista, não pelo tamanho (a lista do clássico para de crescer em 2000). Com o
   * `contract_id` da compra em mãos, TradeLog de outro contrato nunca é tomado como o resultado (#38).
   */
  const pending = useRef<Wait | null>(null);
  /** Entrada abortada por timeout cujo contrato ainda pode liquidar: o TradeLog tardio vem desse contrato (ou sym/barreira). */
  const lateWait = useRef<Wait | null>(null);
  const prevLock = useRef(false);

  useEffect(() => {
    if (!labOn) return;
    const bridge: RealBridge = {
      available: () => {
        const cfg = botRef.current.getLiveConfig();
        if (!acc.current) return 'Conecte uma conta para operar no real.';
        if (cfg.paperMode) return 'Desligue o Paper Trading do bot clássico para operar no real.';
        if (cfg.autoOn) return 'Pare o robô clássico antes de operar no real do laboratório.';
        if (cfg.galeMode === 'parc') return 'Gale por parcelas do bot clássico não é suportado no real do laboratório: use o gale multiplicador.';
        return null;
      },
      gate: () => {
        const b = botRef.current;
        const cfg = b.getLiveConfig();
        const st = b.getLiveState();
        if (!acc.current) return 'Conecte uma conta para operar no real.';
        if (cfg.paperMode) return 'Desligue o Paper Trading do bot clássico para operar no real.';
        if (cfg.autoOn) return 'Robô clássico ligado: pare-o para operar no real do laboratório.';
        if (cfg.galeMode === 'parc') return 'Gale por parcelas do bot clássico não é suportado no real do laboratório: use o gale multiplicador.';
        if (st.pnl <= -Math.abs(cfg.stopLoss)) return 'Stop Loss do real atingido.';
        if (st.pnl >= Math.abs(cfg.stopWin)) return 'Stop Win do real atingido.';
        if (st.tradeLock || pending.current) return 'Operação em andamento no bot.';
        // Contrato que passou do timeout pode liquidar a qualquer momento (até 10 min): outra ordem agora
        // teria o resultado dele misturado e o gale do clássico andaria duas vezes (#33).
        if (b.hasLateContract()) return 'Aguardando o contrato anterior liquidar na Deriv (timeout de segurança do bot).';
        return null;
      },
      fire: (req: RealEntryRequest) => {
        const b = botRef.current;
        if (pending.current) return false;
        const live0 = b.getLiveState();
        // O stake real é o do gale do clássico: ele tem de estar no mesmo nível do ciclo do laboratório.
        if (req.galeLevel === 0) {
          if (live0.galeLevel !== 0) b.resetGale();
        } else if (live0.galeLevel !== req.galeLevel) {
          return false;
        }
        pending.current = { head: live0.trades[0], sym: req.sym, barrier: req.barrier };
        void b.executeExternal({ sym: req.sym, kind: req.kind, barrier: req.barrier }).then((id) => {
          if (pending.current && typeof id === 'number') pending.current.contractId = id;
          // prepareTrade recusou (stop, taxa) ou a compra falhou: sem lock e sem trade novo
          const live = botRef.current.getLiveState();
          if (pending.current && !live.tradeLock && live.trades[0] === pending.current.head) {
            pending.current = null;
            actionsRef.current.realAborted({ late: false });
          }
        }, () => {
          if (pending.current) { pending.current = null; actionsRef.current.realAborted({ late: false }); }
        });
        return true;
      },
      resetGale: () => botRef.current.resetGale(),
      holdClassic: (reason) => botRef.current.setExternalHold(reason),
    };
    actionsRef.current.setRealBridge(bridge);
    return () => { botRef.current.setExternalHold(null); actionsRef.current.setRealBridge(null); pending.current = null; };
  }, [labOn]);

  // Conta trocou ou caiu: o REAL confirmado era de outra conta, então o laboratório volta ao papel (I2).
  const prevAccount = useRef(accountId);
  useEffect(() => {
    const prev = prevAccount.current;
    prevAccount.current = accountId;
    if (labOn && prev !== null && prev !== accountId) actionsRef.current.requestMode('PAPEL');
  }, [accountId, labOn]);

  // Liquidação: o engine clássico grava o TradeLog real e solta o lock.
  const { state } = bot;
  useEffect(() => {
    const p = pending.current;
    const lock = state.tradeLock;
    const wasLocked = prevLock.current;
    prevLock.current = lock;
    const t = state.trades[0];

    // Resultado tardio: o contrato passou do timeout e liquidou depois (#33)
    const lw = lateWait.current;
    if (lw && t && t.late && t !== lw.head && !t.paper && sameContract(t, lw)) {
      lateWait.current = null;
      lw.head = t;
      actionsRef.current.recordLateRealResult(toResult(t));
      if (p) p.head = t;
      return;
    }

    if (!p) return;
    if (t && t !== p.head) {
      // trade tardio (de um timeout anterior) nunca é o resultado da entrada em andamento
      if (t.paper || t.late) return;
      if (p.contractId != null && t.contractId != null && t.contractId !== p.contractId) { p.head = t; return; }
      pending.current = null;
      lateWait.current = null;
      actionsRef.current.recordRealResult(toResult(t));
    } else if (wasLocked && !lock) {
      // lock liberado sem trade novo: timeout de segurança (contrato pode estar aberto) ou erro de compra
      pending.current = null;
      const late = botRef.current.hasLateContract();
      if (late) lateWait.current = { head: t, sym: p.sym, barrier: p.barrier, contractId: p.contractId };
      actionsRef.current.realAborted({ late });
    }
  }, [state.trades, state.tradeLock]);
}

interface Wait { head: TradeLog | undefined; sym: string; barrier: number; contractId?: number }

/** Pelo contract_id quando os dois lados o têm; senão pelo sym/barreira. */
function sameContract(t: TradeLog, w: Wait): boolean {
  if (w.contractId != null && t.contractId != null) return t.contractId === w.contractId;
  return t.mercado === w.sym && Number(t.alvo) === w.barrier;
}

function toResult(t: TradeLog) {
  const stake = Number(t.stake);
  const profit = Number(t.lucro);
  const win = t.resultado === 'WIN';
  const entry = Number(t.audit?.tick_start);
  return {
    win, profit, stake,
    payout: win && stake > 0 ? +(profit / stake).toFixed(4) : null,
    entryDigit: Number.isFinite(entry) && t.audit?.tick_start !== '—' ? entry : null,
    exitDigit: Number(t.saiu),
  };
}

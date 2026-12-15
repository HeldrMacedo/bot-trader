"use client";

import { useEffect, useRef } from 'react';
import { labLease } from './realLeases';
import { DerivService } from '../services/DerivService';
import { persistBotOperation } from '../services/botOperationPersistence';
import { extractLastDigit } from '../services/bearbot2.types';
import { REAL_ACCOUNT_CHANGED } from '../services/patternLab/PatternLabEngine';
import { LabRealExecutor, errorText, type LabTradingPort, type SettledContract } from '../services/patternLab/realExecutor';
import type { LabActions } from './useBearPatternLab';
import type { LabMode } from '../services/patternLab/types';
import type { RealLease } from '../services/realLease';
import { LOCK_HEARTBEAT_MS, TradingLock } from '../services/tradingLock';

type Actions = Pick<LabActions, 'setRealBridge' | 'recordRealResult' | 'realAborted' | 'recordLateRealResult' | 'revokeReal' | 'realLimits'>;

interface Args {
  /** Laboratório ligado (`labOn`). Desligado, nada é registrado. */
  enabled: boolean;
  /** Conta Deriv (o mesmo objeto de `account.update`); null = sem conta. */
  accountInfo: any | null;
  actions: Actions;
  /** Modo atual do laboratório: em REAL a trava entre módulos fica com ele. */
  mode: LabMode;
}

const LAB_LOCK_REASON = 'Laboratório W/L operando REAL em outra aba: pare o REAL dele antes.';
const LEASE_LOST = 'Outro módulo ou outra aba está operando REAL: o laboratório voltou ao papel.';
const LEASE_UNSUPPORTED = 'REAL indisponível: este navegador não oferece a trava exclusiva entre abas (use HTTPS ou localhost).';

/** Id da conta ativa na corretora (nunca o token, que é segredo e muda a cada login); null = sem conta. */
function activeAccountId(info: any | null): string | null {
  const t = info?.tokens?.find((x: any) => x.token === info.activeToken);
  return t?.acct ?? t?.loginid ?? null;
}

/** Conta ativa do objeto da Deriv, ou null. */
function activeAccount(info: any | null): any | null {
  if (!info?.tokens) return null;
  return info.tokens.some((t: any) => t.token === info.activeToken) ? info : null;
}

/** Último dígito de um valor exibido pela Deriv (string com as casas decimais certas). */
function lastDigitOf(display: unknown, raw: unknown, sym: string): number | null {
  if (typeof display === 'string' && /\d$/.test(display)) return Number(display.slice(-1));
  const n = Number(raw);
  return Number.isFinite(n) ? extractLastDigit(n, sym) : null;
}

function isTerminal(c: any): boolean {
  if (c.is_sold === 1 || c.is_sold === true) return true;
  const st = String(c.status || '').toLowerCase();
  return st === 'won' || st === 'lost';
}

function derivPort(): LabTradingPort {
  const deriv = DerivService.getInstance();
  return {
    buy: async ({ sym, contractType, barrier, stake }) => {
      // o `send` rejeita com o objeto `data.error` da Deriv: vira texto aqui
      const res = await deriv.send({
        buy: 1, price: stake,
        parameters: {
          amount: stake, basis: 'stake', contract_type: contractType, currency: 'USD',
          duration: 1, duration_unit: 't',
          // A API Options nomeia o ativo como `underlying_symbol` (o `symbol` do v3 derruba a ordem).
          underlying_symbol: sym, barrier: String(barrier),
        },
      }).catch((err: unknown) => ({ error: errorText(err) }));
      const id = res?.buy?.contract_id;
      if (id != null) return { contractId: Number(id) };
      return { error: typeof res?.error === 'string' ? res.error : errorText(res?.error) };
    },
    watch: (contractId, onSettled) => {
      const listener = deriv.observerInstance.on('deriv.proposal_open_contract', (data: any) => {
        const c = data?.proposal_open_contract;
        if (!c || Number(c.contract_id) !== contractId || !isTerminal(c)) return;
        const sym = String(c.underlying ?? '');
        const buy = Number(c.buy_price);
        const settled: SettledContract = {
          profit: Number(c.profit),
          buyPrice: Number.isFinite(buy) && buy > 0 ? buy : null,
          entryDigit: lastDigitOf(c.entry_tick_display_value ?? c.entry_spot_display_value, c.entry_tick ?? c.entry_spot, sym),
          exitDigit: lastDigitOf(c.exit_tick_display_value ?? c.exit_spot_display_value, c.exit_tick ?? c.exit_spot, sym),
          raw: c,
        };
        onSettled(settled);
      });
      deriv.subscribe({ proposal_open_contract: 1, contract_id: contractId }).catch(() => { /* o POC também chega pelo stream da compra */ });
      return () => deriv.observerInstance.removeById(listener);
    },
  };
}

/**
 * Execução REAL própria do laboratório na página `/laboratorio-wl` (exec-plan 2026-12-10, módulo
 * próprio, Fase 3): registra um `LabRealExecutor` como ponte do engine, compra direto na Deriv e
 * segura a trava entre módulos (`tradingLock`) enquanto o laboratório está em REAL.
 */
export function useLabRealExecution({ enabled, accountInfo, actions, mode }: Args): void {
  const accountRef = useRef(accountInfo);
  const actionsRef = useRef(actions);
  accountRef.current = accountInfo;
  actionsRef.current = actions;
  const lockRef = useRef<TradingLock | null>(null);
  const leaseRef = useRef<RealLease | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const tabId = `lab-${Math.random().toString(36).slice(2)}`;
    const lock = new TradingLock(window.localStorage, () => Date.now(), tabId);
    lockRef.current = lock;
    const lease = labLease();
    leaseRef.current = lease;
    const executor = new LabRealExecutor({
      port: derivPort(),
      sink: {
        recordRealResult: (r) => actionsRef.current.recordRealResult(r),
        realAborted: (o) => actionsRef.current.realAborted(o),
        recordLateRealResult: (r) => actionsRef.current.recordLateRealResult(r),
      },
      persist: (raw, account) => persistBotOperation(raw, account as any),
      account: () => activeAccount(accountRef.current),
      accountId: () => {
        const shown = activeAccountId(accountRef.current);
        return shown !== null && DerivService.getInstance().getTradingAccountId() === shown ? shown : null;
      },
      lockedBy: () => (lease.supported ? lock.heldByOther('laboratorio')?.reason ?? null : LEASE_UNSUPPORTED),
      leaseHeld: () => lease.held(),
      limits: () => actionsRef.current.realLimits(),
    });
    actionsRef.current.setRealBridge(executor);
    return () => {
      lease.release();
      leaseRef.current = null;
      executor.dispose();
      actionsRef.current.setRealBridge(null);
      lock.release('laboratorio');
      lockRef.current = null;
    };
  }, [enabled]);

  // Em REAL a trava fica com o laboratório (renovada); no papel, solta.
  useEffect(() => {
    const lock = lockRef.current;
    if (!enabled || !lock) return;
    const lease = leaseRef.current;
    if (mode !== 'REAL' || !lease) { lock.release('laboratorio'); return; }
    // até a posse ser confirmada a porta recusa toda ordem (`leaseHeld`)
    let stale = false;
    void lease.acquire().then((ok) => { if (!ok && !stale) actionsRef.current.revokeReal(LEASE_LOST); });
    lock.acquire('laboratorio', LAB_LOCK_REASON);
    const id = setInterval(() => lock.acquire('laboratorio', LAB_LOCK_REASON), LOCK_HEARTBEAT_MS);
    return () => { stale = true; clearInterval(id); lease.release(); lock.release('laboratorio'); };
  }, [enabled, mode]);

  // Conta trocou ou caiu: a autorização era da conta anterior. Vale também com o REAL só pedido, e não
  // depende do `mode` da tela, que chega até 250 ms atrasado.
  const account = activeAccountId(accountInfo);
  const prevAccount = useRef(account);
  useEffect(() => {
    if (prevAccount.current !== account) actionsRef.current.revokeReal(REAL_ACCOUNT_CHANGED);
    prevAccount.current = account;
  }, [account]);
}

"use client";

import { useCallback, useEffect, useRef } from 'react';
import { LOCK_HEARTBEAT_MS, TradingLock } from '../services/tradingLock';

/** Intervalo para conferir se o laboratório entrou ou saiu do REAL em outra aba. */
export const CLASSIC_LOCK_POLL_MS = 2_000;

const CLASSIC_LOCK_REASON = 'Bot clássico operando REAL em outra aba: pare o robô (ou desligue o real) antes.';

interface Args {
  /** O clássico está operando real agora (robô ligado ou ordem aberta, fora do Paper Trading). */
  realActive: boolean;
  /** Trava do engine clássico (`BearBot2Engine.setExternalHold`): bloqueia ligar o robô e disparo manual. */
  setExternalHold(reason: string | null): void;
}

/**
 * Lado do clássico na trava de REAL entre módulos (exec-plan 2026-12-10, módulo próprio, Tarefa 3.4).
 * - Enquanto o clássico opera real, segura a trava (o laboratório em outra aba não liga o REAL).
 * - Se o laboratório está em REAL em outra aba, trava o clássico com o motivo dele.
 * Devolve o setter da trava da aba do laboratório dentro do próprio Ultra 2 (`useLabExecution`), que
 * tem prioridade: as duas fontes dividem a única trava do engine.
 * Sem laboratório em REAL e sem real no clássico, não chama nada: o clássico segue como antes.
 */
export function useClassicTradingLock({ realActive, setExternalHold }: Args): (reason: string | null) => void {
  const setHoldRef = useRef(setExternalHold);
  setHoldRef.current = setExternalHold;
  const labTab = useRef<string | null>(null);
  const crossTab = useRef<string | null>(null);
  const applied = useRef<string | null>(null);
  const lockRef = useRef<TradingLock | null>(null);
  if (!lockRef.current && typeof window !== 'undefined') {
    lockRef.current = new TradingLock(window.localStorage, () => Date.now(), `classico-${Math.random().toString(36).slice(2)}`);
  }

  const apply = useCallback(() => {
    const want = labTab.current ?? crossTab.current;
    if (want === applied.current) return;
    applied.current = want;
    setHoldRef.current(want);
  }, []);

  // Olha a trava do laboratório (outra aba).
  useEffect(() => {
    const lock = lockRef.current;
    if (!lock) return;
    const check = () => {
      const h = lock.heldByOther('classico');
      crossTab.current = h && h.owner === 'laboratorio' ? h.reason : null;
      apply();
    };
    check();
    const id = setInterval(check, CLASSIC_LOCK_POLL_MS);
    window.addEventListener('storage', check);
    return () => { clearInterval(id); window.removeEventListener('storage', check); };
  }, [apply]);

  // Segura a trava enquanto o clássico opera real.
  useEffect(() => {
    const lock = lockRef.current;
    if (!lock || !realActive) return;
    lock.acquire('classico', CLASSIC_LOCK_REASON);
    const id = setInterval(() => lock.acquire('classico', CLASSIC_LOCK_REASON), LOCK_HEARTBEAT_MS);
    return () => { clearInterval(id); lock.release('classico'); };
  }, [realActive]);

  return useCallback((reason: string | null) => {
    labTab.current = reason;
    apply();
  }, [apply]);
}

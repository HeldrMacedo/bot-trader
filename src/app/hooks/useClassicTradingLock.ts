"use client";

import { useCallback, useEffect, useRef } from 'react';
import { classicLease } from './realLeases';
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
 * Sem laboratório em REAL e sem real no clássico, não chama nada: o clássico segue como antes.
 */
export function useClassicTradingLock({ realActive, setExternalHold }: Args): void {
  const setHoldRef = useRef(setExternalHold);
  setHoldRef.current = setExternalHold;
  const crossTab = useRef<string | null>(null);
  const applied = useRef<string | null>(null);
  const lockRef = useRef<TradingLock | null>(null);
  if (!lockRef.current && typeof window !== 'undefined') {
    lockRef.current = new TradingLock(window.localStorage, () => Date.now(), `classico-${Math.random().toString(36).slice(2)}`);
  }

  const apply = useCallback(() => {
    const want = crossTab.current;
    if (want === applied.current) return;
    applied.current = want;
    setHoldRef.current(want);
  }, []);

  const check = useCallback(() => {
    const lock = lockRef.current;
    if (!lock) return;
    const h = lock.heldByOther('classico');
    crossTab.current = h && h.owner === 'laboratorio' ? h.reason : null;
    apply();
  }, [apply]);

  // Olha a trava do laboratório (outra aba).
  useEffect(() => {
    if (!lockRef.current) return;
    check();
    const id = setInterval(check, CLASSIC_LOCK_POLL_MS);
    window.addEventListener('storage', check);
    return () => { clearInterval(id); window.removeEventListener('storage', check); };
  }, [check]);

  // Segura a trava enquanto o clássico opera real.
  useEffect(() => {
    const lock = lockRef.current;
    if (!lock || !realActive) return;
    // trava tomada pelo laboratório (a nossa expirou ou corrida ao ligar): trava o clássico já
    const hold = () => { if (!lock.acquire('classico', CLASSIC_LOCK_REASON)) check(); };
    hold();
    void classicLease().acquire(); // o robô ligado segura a posse entre uma ordem e outra
    const id = setInterval(hold, LOCK_HEARTBEAT_MS);
    return () => { clearInterval(id); lock.release('classico'); classicLease().release(); };
  }, [realActive, check]);
}

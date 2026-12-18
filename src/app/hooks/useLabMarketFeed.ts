"use client";

import { useEffect, useState } from 'react';
import { DerivService } from '../services/DerivService';
import { MARKETS } from '../services/derivMarkets';

/** Id da conta ativa na corretora (nunca o token, que é segredo e muda a cada login); null = sem conta. */
export function activeAccountId(info: any | null): string | null {
  const t = info?.tokens?.find((x: any) => x.token === info.activeToken);
  return t?.acct ?? t?.loginid ?? null;
}

/** Tipo da conta ativa e quais tipos o login tem. */
export interface LabAccount { virtual: boolean; hasVirtual: boolean; hasReal: boolean }

export function labAccount(info: any | null): LabAccount | null {
  const tokens: any[] = info?.tokens ?? [];
  const active = tokens.find(t => t.token === info.activeToken);
  if (!active) return null;
  return { virtual: active.is_virtual === true, hasVirtual: tokens.some(t => t.is_virtual === true), hasReal: tokens.some(t => t.is_virtual !== true) };
}

/** Troca a conta desta aba para a virtual ou a real do mesmo login. Rejeita com o motivo. */
export async function switchLabAccount(info: any | null, virtual: boolean): Promise<void> {
  const target = info?.tokens?.find((t: any) => (t.is_virtual === true) === virtual);
  if (!target) throw new Error(`Este login não tem conta ${virtual ? 'VIRTUAL' : 'REAL'}.`);
  await DerivService.getInstance().switchAccount(target.token);
}

/**
 * Conexão e conta do laboratório na página própria (`/laboratorio-wl`). No Ultra 2 quem faz isso, e
 * assina os ticks, é o `useBearBot2`. Os ticks daqui são do `useLabTicks`.
 */
export function useLabMarketFeed(): { connected: boolean; hasAccount: boolean; accountInfo: any | null } {
  const [connected, setConnected] = useState(false);
  const [accountInfo, setAccountInfo] = useState<any>(null);

  useEffect(() => {
    const deriv = DerivService.getInstance();
    const check = () => setConnected(deriv.isMarketConnected);
    check();
    const ids = [
      deriv.observerInstance.on('open', check),
      deriv.observerInstance.on('close', check),
      deriv.observerInstance.on('market.open', check),
    ];
    ids.push(deriv.observerInstance.on('account.update', (data: any) => setAccountInfo(data)));
    const stored = deriv.getStorageDerivAccount();
    if (stored && stored.length > 0) setAccountInfo(stored[0]);
    return () => ids.forEach(id => deriv.observerInstance.removeById(id));
  }, []);

  const hasAccount = !!accountInfo?.tokens?.find((t: any) => t.token === accountInfo.activeToken);
  return { connected, hasAccount, accountInfo };
}

/** Assina os ticks dos sete mercados só com o laboratório ligado (item 19). Ao sair não desassina: outros módulos usam. */
export function useLabTicks(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const deriv = DerivService.getInstance();
    // Falha numa volatilidade deixa só ela sem ticks; o card mostra "Coletando" parado.
    MARKETS.forEach(m => { deriv.subscribe({ ticks: m.sym }).catch(() => {}); });
  }, [active]);
}

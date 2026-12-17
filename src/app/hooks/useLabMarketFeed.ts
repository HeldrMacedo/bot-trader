"use client";

import { useEffect, useState } from 'react';
import { DerivService } from '../services/DerivService';
import { MARKETS } from '../services/derivMarkets';

/** Id da conta ativa na corretora (nunca o token, que é segredo e muda a cada login); null = sem conta. */
export function activeAccountId(info: any | null): string | null {
  const t = info?.tokens?.find((x: any) => x.token === info.activeToken);
  return t?.acct ?? t?.loginid ?? null;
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

"use client";

import { useEffect, useState } from 'react';
import { DerivService } from '../services/DerivService';
import { MARKETS } from '../services/derivMarkets';

/**
 * Fonte de ticks e de conta do laboratório na página própria (`/laboratorio-wl`).
 * No Ultra 2 quem assina os ticks de todos os mercados e acompanha a conta é o `useBearBot2`;
 * fora dele o laboratório faz isso sozinho. `DerivService.subscribe` ignora assinatura repetida
 * e reassina os mercados na reconexão.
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

  useEffect(() => {
    if (!connected) return;
    const deriv = DerivService.getInstance();
    // Falha numa volatilidade deixa só ela sem ticks; o card mostra "Coletando" parado.
    MARKETS.forEach(m => { deriv.subscribe({ ticks: m.sym }).catch(() => {}); });
  }, [connected]);

  const hasAccount = !!accountInfo?.tokens?.find((t: any) => t.token === accountInfo.activeToken);
  return { connected, hasAccount, accountInfo };
}

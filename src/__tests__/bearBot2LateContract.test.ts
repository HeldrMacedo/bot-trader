import { describe, it, expect } from 'vitest';
import { BearBotEngine } from '../app/services/BearBot2Engine';

function eng(over: Record<string, unknown> = {}) {
  const e = new BearBotEngine();
  e.updateConfig({ paperMode: false, mode: 'under', digit: 7, activeSym: 'R_100', stake: 1, ...over });
  return e;
}
describe('BearBot2Engine.settleLateContract (#33)', () => {
  const late = (over: Record<string, unknown> = {}) => ({ profit: 0.2, isLoss: false, kind: 'over', exitDig: 7, audit: null, stake: 1, ...over });

  it('contrato que liquidou depois do timeout entra no PnL, no log e no gale sem mexer no lock', () => {
    const e = eng({ gale: 2 });
    e.prepareTrade('under');
    e.abortPendingTrade('⏱ Timeout buy');
    expect(e.getState().trades).toHaveLength(0);
    e.settleLateContract(late({ profit: -1, isLoss: true, exitDig: 0 }));
    const st = e.getState();
    expect(st.pnl).toBe(-1);
    expect(st.trades[0]).toMatchObject({ mercado: 'R_100', alvo: 7, resultado: 'LOSS', stake: '1.00', paper: false });
    expect(st.galeLevel).toBe(1);
    expect(st.curStake).toBe(2);
    expect(st.tradeLock).toBe(false);
  });

  it('com outra operação em andamento mantém lock, stake e ordem dela', () => {
    const e = eng();
    e.prepareTrade('under');                       // trade do clássico em andamento
    e.settleLateContract(late());
    expect(e.getState().tradeLock).toBe(true);
    e.settleContract(-1, true, 'under', 9, null);   // o trade em andamento liquida normal
    expect(e.getState().trades[0]).toMatchObject({ mercado: 'R_100', alvo: 7, stake: '1.00' });
    expect(e.getState().trades[1]).toMatchObject({ mercado: 'R_100', late: true });
  });

  it('avisa os ouvintes de trade finalizado', () => {
    const e = eng();
    const seen: string[] = [];
    e.onTradeFinished(t => seen.push(`${t.mercado}:${t.resultado}`));
    e.settleLateContract(late());
    expect(seen).toEqual(['R_100:WIN']);
  });
});

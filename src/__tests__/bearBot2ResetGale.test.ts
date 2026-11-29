import { describe, it, expect } from 'vitest';
import { BearBotEngine } from '../app/services/BearBot2Engine';

const SYM = 'R_100';

function lossOnce(e: BearBotEngine) {
  e.processTick(SYM, 100.0, 5);
  e.prepareTrade('over');
  e.startPaperTrade('over');
  e.processTick(SYM, 100.0, 0); // LOSS
}

describe('BearBot2Engine.resetGale', () => {
  it('zera nível e stake do gale sem desligar o robô nem mexer no PnL', () => {
    const e = new BearBotEngine();
    e.updateConfig({ paperMode: true, mode: 'over', digit: 1, activeSym: SYM, stake: 1, gale: 2 });
    e.updateConfig({ autoOn: true });
    lossOnce(e);
    lossOnce(e);
    expect(e.getState().galeLevel).toBe(2);
    expect(e.getState().curStake).toBe(4);
    const pnl = e.getState().pnl;
    e.resetGale();
    const st = e.getState();
    expect(st.galeLevel).toBe(0);
    expect(st.curStake).toBe(1);
    expect(st.lossAcum).toBe(0);
    expect(st.pnl).toBe(pnl);
    expect(e.getConfig().autoOn).toBe(true);
  });

  it('não solta uma operação em andamento', () => {
    const e = new BearBotEngine();
    e.updateConfig({ paperMode: true, mode: 'over', digit: 1, activeSym: SYM, stake: 1 });
    e.processTick(SYM, 100.0, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.resetGale();
    expect(e.getState().tradeLock).toBe(true);
  });
});

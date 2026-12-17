import { describe, it, expect, vi } from 'vitest';
import { BearBotEngine } from '../app/services/BearBot2Engine';

/**
 * Paper deve liquidar no PRÓXIMO tick (como o contrato real de 1 tick) e com o
 * payout real da proposal, não no dígito do gatilho nem com 0.94 fixo.
 */

const SYM = 'R_100';

function paperEngine(over: Record<string, unknown> = {}) {
  const e = new BearBotEngine();
  e.updateConfig({ paperMode: true, mode: 'over', digit: 1, activeSym: SYM, stake: 1, ...over });
  return e;
}

describe('papel liquida no próximo tick', () => {
  it('usa o dígito do tick SEGUINTE, não o do gatilho', () => {
    const e = paperEngine();
    e.processTick(SYM, 100.05, 5); // gatilho: 5 seria WIN no Over 1
    expect(e.prepareTrade('over')).not.toBeNull();
    expect(e.startPaperTrade('over')).toBe(true);
    expect(e.getState().trades).toHaveLength(0); // ainda não liquidou
    e.processTick(SYM, 100.0, 0); // próximo tick: 0 → LOSS
    expect(e.getState().trades[0].resultado).toBe('LOSS');
    expect(e.getState().tradeLock).toBe(false);
  });

  it('o dígito do gatilho perdedor não decide: próximo tick vencedor dá WIN', () => {
    const e = paperEngine();
    e.processTick(SYM, 100.0, 0); // gatilho: 0 seria LOSS
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades[0].resultado).toBe('WIN');
  });

  it('usa o payout real da proposal', () => {
    const e = paperEngine();
    e.setPayout(SYM, 'DIGITOVER', 1, 0.2);
    expect(e.getPayout(SYM, 'DIGITOVER', 1)).toBe(0.2);
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades[0].lucro).toBe('0.20');
  });

  it('sem payout conhecido usa 0.94 e avisa uma única vez', () => {
    const e = paperEngine();
    expect(e.getPayout(SYM, 'DIGITOVER', 1)).toBeNull();
    for (let i = 0; i < 2; i++) {
      e.processTick(SYM, 100.05, 5);
      e.prepareTrade('over');
      e.startPaperTrade('over');
      e.processTick(SYM, 100.07, 7);
    }
    expect(e.getState().trades.map(t => t.lucro)).toEqual(['0.94', '0.94']);
    const warns = e.getState().logLines.filter(l => l.msg.includes('Paper sem payout real'));
    expect(warns).toHaveLength(1);
  });

  it('ignora payout inválido', () => {
    const e = paperEngine();
    e.setPayout(SYM, 'DIGITOVER', 1, NaN);
    e.setPayout(SYM, 'DIGITOVER', 1, 0);
    e.setPayout(SYM, 'DIGITOVER', 1, -1);
    expect(e.getPayout(SYM, 'DIGITOVER', 1)).toBeNull();
  });

  it('startPaperTrade devolve false enquanto o mercado não tem dígito', () => {
    const e = paperEngine();
    e.prepareTrade('over');
    expect(e.startPaperTrade('over')).toBe(false);
  });

  it('tick de outro mercado não liquida', () => {
    const e = paperEngine();
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.processTick('R_50', 50.07, 7);
    expect(e.getState().trades).toHaveLength(0);
    expect(e.getState().tradeLock).toBe(true);
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades).toHaveLength(1);
  });

  it('abortPendingTrade descarta a pendência: o próximo tick não liquida', () => {
    const e = paperEngine();
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.abortPendingTrade('teste');
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades).toHaveLength(0);
    expect(e.getState().pnl).toBe(0);
  });

  it('liquida antes da decisão do tick: o gale já vale no mesmo tick', () => {
    const e = paperEngine({ gale: 2 });
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.processTick(SYM, 100.0, 0); // LOSS
    expect(e.getState().galeLevel).toBe(1);
    expect(e.getState().curStake).toBe(2);
  });

  it('combo em papel: cada perna usa o seu payout no próximo tick', () => {
    const e = paperEngine({ mode: 'combo', comboUnder: 4, comboOver: 5 });
    e.setPayout(SYM, 'DIGITOVER', 5, 0.5);
    e.setPayout(SYM, 'DIGITUNDER', 4, 0.4);
    e.processTick(SYM, 100.0, 4);
    e.prepareTrade('combo');
    e.startPaperTrade('combo');
    e.processTick(SYM, 100.09, 9); // Over 5 vence (+0.50), Under 4 perde (-1)
    const t = e.getState().trades[0];
    expect(t.lucro).toBe('-0.50');
    expect(t.resultado).toBe('LOSS');
  });
});

describe('onTradeFinished', () => {
  it('dispara 1x com o TradeLog liquidado (papel)', () => {
    const e = paperEngine();
    const cb = vi.fn();
    const off = e.onTradeFinished(cb);
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.processTick(SYM, 100.07, 7);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0]).toMatchObject({ resultado: 'WIN', paper: true });
    off();
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.processTick(SYM, 100.07, 7);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('dispara também em liquidação real', () => {
    const e = new BearBotEngine({ mode: 'over', digit: 1, activeSym: SYM, stake: 1 });
    const cb = vi.fn();
    e.onTradeFinished(cb);
    e.settleContract(0.2, false, 'over', 7, null);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb.mock.calls[0][0]).toMatchObject({ resultado: 'WIN', paper: false });
  });
});

describe('simulateTrade com exitDigit', () => {
  it('avalia o dígito informado e mantém o comportamento antigo sem ele', () => {
    const e = paperEngine();
    e.processTick(SYM, 100.0, 5);
    e.processTick(SYM, 100.0, 5);
    expect(e.simulateTrade('over', 0)).toMatchObject({ isLoss: true, exitDig: 0, profit: -1 });
    expect(e.simulateTrade('over')).toMatchObject({ isLoss: false, exitDig: 5 });
  });
});

describe('pendência de papel é descartada', () => {
  const open = () => {
    const e = paperEngine();
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    expect(e.startPaperTrade('over')).toBe(true);
    return e;
  };
  it('por abortOp', () => {
    const e = open();
    e.abortOp();
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades).toHaveLength(0);
    expect(e.getState().tradeLock).toBe(false);
  });
  it('por resetStats', () => {
    const e = open();
    e.resetStats();
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades).toHaveLength(0);
    expect(e.getState().pnl).toBe(0);
  });
  it('pela troca de paperMode', () => {
    const e = open();
    e.updateConfig({ paperMode: false });
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades).toHaveLength(0);
    expect(e.getState().tradeLock).toBe(false);
  });
});

describe('papel: mercado do TradeLog (#15)', () => {
  it('grava o sym da pendência, mesmo se o activeSym mudou com o lock ligado', () => {
    const e = paperEngine();
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.updateConfig({ activeSym: 'R_50' });
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades[0].mercado).toBe(SYM);
  });
});

describe('papel congela o payout na abertura', () => {
  it('cotação que muda entre o disparo e o próximo tick não altera a operação aberta', () => {
    const e = paperEngine();
    e.setPayout(SYM, 'DIGITOVER', 1, 0.2);
    e.processTick(SYM, 100.05, 5);
    e.prepareTrade('over');
    e.startPaperTrade('over');
    e.setPayout(SYM, 'DIGITOVER', 1, 0.5);
    e.processTick(SYM, 100.07, 7);
    expect(e.getState().trades[0].lucro).toBe('0.20');
  });
});

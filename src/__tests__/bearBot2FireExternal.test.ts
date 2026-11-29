import { describe, it, expect } from 'vitest';
import { BearBotEngine } from '../app/services/BearBot2Engine';

function eng(over: Record<string, unknown> = {}) {
  const e = new BearBotEngine();
  e.updateConfig({ paperMode: false, mode: 'under', digit: 7, activeSym: 'R_100', stake: 1, ...over });
  return e;
}
const ORDER = { sym: 'R_50', kind: 'over' as const, barrier: 3 };

describe('BearBot2Engine.fireExternal', () => {
  it('monta a compra do contrato pedido sem mexer em activeSym/mode/digit da tela', () => {
    const e = eng();
    const prep = e.fireExternal(ORDER);
    expect(prep).not.toBeNull();
    expect(prep!.isPaper).toBe(false);
    expect(prep!.payload).toMatchObject({
      buy: 1, price: 1,
      parameters: { contract_type: 'DIGITOVER', underlying_symbol: 'R_50', barrier: '3', amount: 1, duration: 1, duration_unit: 't' },
    });
    expect(e.getConfig()).toMatchObject({ activeSym: 'R_100', mode: 'under', digit: 7 });
    expect(e.getState().tradeLock).toBe(true);
  });

  it('nunca usa proposal do clássico (a do activeSym não vale para outro sym)', () => {
    const e = eng();
    const prep = e.fireExternal(ORDER);
    expect(prep!.usedProposal).toBeFalsy();
    expect((prep!.payload as { buy: unknown }).buy).toBe(1);
  });

  it('liquidação grava o TradeLog com o sym e a barreira da ordem e solta o pedido', () => {
    const e = eng();
    e.fireExternal(ORDER);
    e.settleContract(0.2, false, 'over', 7, null);
    const t = e.getState().trades[0];
    expect(t).toMatchObject({ mercado: 'R_50', alvo: 3, resultado: 'WIN', paper: false });
    expect(e.getConfig()).toMatchObject({ activeSym: 'R_100', digit: 7 });
    expect(e.getState().tradeLock).toBe(false);
    // o trade seguinte do clássico volta a usar a config
    e.prepareTrade('under');
    e.settleContract(-1, true, 'under', 9, null);
    expect(e.getState().trades[0]).toMatchObject({ mercado: 'R_100', alvo: 7 });
  });

  it('abortPendingTrade, abortOp e resetStats soltam o pedido', () => {
    for (const release of [(e: BearBotEngine) => e.abortPendingTrade('x'), (e: BearBotEngine) => e.abortOp(), (e: BearBotEngine) => e.resetStats()]) {
      const e = eng();
      e.fireExternal(ORDER);
      release(e);
      expect(e.getState().tradeLock).toBe(false);
      e.prepareTrade('under');
      e.settleContract(-1, true, 'under', 9, null);
      expect(e.getState().trades[0]).toMatchObject({ mercado: 'R_100', alvo: 7 });
    }
  });

  it('recusa com operação em andamento, stop loss, stop win e paper', () => {
    const a = eng();
    a.prepareTrade('under');
    expect(a.fireExternal(ORDER)).toBeNull();
    const b = eng({ stopLoss: 1 });
    b.prepareTrade('under'); b.settleContract(-2, true, 'under', 9, null);
    expect(b.fireExternal(ORDER)).toBeNull();
    const c = eng({ stopWin: 1 });
    c.prepareTrade('under'); c.settleContract(2, false, 'under', 1, null);
    expect(c.fireExternal(ORDER)).toBeNull();
    expect(eng({ paperMode: true }).fireExternal(ORDER)).toBeNull();
  });

  it('um pedido recusado não deixa resíduo para o próximo trade', () => {
    const e = eng({ stopLoss: 1 });
    e.prepareTrade('under'); e.settleContract(-2, true, 'under', 9, null);
    expect(e.fireExternal(ORDER)).toBeNull();
    e.updateConfig({ stopLoss: 100 });
    e.prepareTrade('under');
    e.settleContract(0.5, false, 'under', 1, null);
    expect(e.getState().trades[0]).toMatchObject({ mercado: 'R_100', alvo: 7 });
  });

  it('a trava externa do laboratório não bloqueia a própria ordem do laboratório', () => {
    const e = eng();
    e.setExternalHold('Ciclo REAL do laboratório em andamento.');
    expect(e.fireExternal(ORDER)).not.toBeNull();
  });

  it('differ usa a barreira pedida mesmo com dígito dinâmico ligado', () => {
    const e = eng({ mode: 'differ', differDynamicDigit: true });
    const prep = e.fireExternal({ sym: 'R_25', kind: 'differ', barrier: 4 });
    expect(prep!.payload).toMatchObject({ parameters: { contract_type: 'DIGITDIFF', barrier: '4', underlying_symbol: 'R_25' } });
  });

  it('o stake é o do gale do clássico', () => {
    const e = eng({ gale: 2, tradeCooldownMs: 0 });
    e.prepareTrade('under'); e.settleContract(-1, true, 'under', 9, null);
    const prep = e.fireExternal(ORDER);
    expect(prep!.payload).toMatchObject({ price: 2, parameters: { amount: 2 } });
  });
});

describe('BearBot2Engine.settleLateContract (#33)', () => {
  const late = (over: Record<string, unknown> = {}) => ({ profit: 0.2, isLoss: false, kind: 'over', exitDig: 7, audit: null, stake: 1, order: ORDER, ...over });

  it('contrato que liquidou depois do timeout entra no PnL, no log e no gale sem mexer no lock', () => {
    const e = eng({ gale: 2 });
    e.fireExternal(ORDER);
    e.abortPendingTrade('⏱ Timeout buy');
    expect(e.getState().trades).toHaveLength(0);
    e.settleLateContract(late({ profit: -1, isLoss: true, exitDig: 0 }));
    const st = e.getState();
    expect(st.pnl).toBe(-1);
    expect(st.trades[0]).toMatchObject({ mercado: 'R_50', alvo: 3, resultado: 'LOSS', stake: '1.00', paper: false });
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
    expect(e.getState().trades[1]).toMatchObject({ mercado: 'R_50', alvo: 3 });
  });

  it('avisa os ouvintes de trade finalizado', () => {
    const e = eng();
    const seen: string[] = [];
    e.onTradeFinished(t => seen.push(`${t.mercado}:${t.resultado}`));
    e.settleLateContract(late());
    expect(seen).toEqual(['R_50:WIN']);
  });
});

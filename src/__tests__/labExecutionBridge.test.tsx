// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useLabExecution, type BridgeBot } from '../app/hooks/useLabExecution';
import type { RealBridge } from '../app/services/patternLab/PatternLabEngine';
import type { BotConfig, BotState, TradeLog } from '../app/services/bearbot2.types';

afterEach(cleanup);

const trade = (over: Partial<TradeLog> = {}): TradeLog => ({
  t: '2026-11-28T15:00:00.000Z', mercado: 'R_100', modo: 'OVER', alvo: 1,
  audit: { tick_previous: '3', tick_start: '0', tick_end: '7' }, saiu: 7, stake: '1.00', resultado: 'WIN',
  lucro: '0.20', acumulado: '0.20', paper: false, ...over,
});

function mk() {
  let state = { pnl: 0, tradeLock: false, galeLevel: 0, trades: [] as TradeLog[] } as unknown as BotState;
  let config = { paperMode: false, autoOn: false, stopLoss: 20, stopWin: 20, activeSym: 'R_50', mode: 'under', digit: 3, galeMode: 'mult' } as unknown as BotConfig;
  const executeExternal = vi.fn(async (_o: unknown) => { /* a compra real segue em background */ });
  const resetGale = vi.fn();
  let staleConfig: BotConfig | null = null; // props do React um render atrasado
  const setExternalHold = vi.fn();
  let lateFlag = false;
  const bot: BridgeBot = {
    get state() { return state; }, get config() { return staleConfig ?? config; },
    executeExternal, resetGale, getLiveState: () => state,
    getLiveConfig: () => config, setExternalHold, hasLateContract: () => lateFlag,
  };
  const actions = { setRealBridge: vi.fn(), recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn() };
  return { bot, actions, executeExternal, setLate: (v: boolean) => { lateFlag = v; }, resetGale, setExternalHold,
    freezeProps: () => { staleConfig = { ...config }; },
    set: (s: Partial<BotState>) => { state = { ...state, ...s } as BotState; },
    setCfg: (c: Partial<BotConfig>) => { config = { ...config, ...c } as BotConfig; } };
}

function setup(over: { hasAccount?: boolean; labOn?: boolean } = {}) {
  const m = mk();
  const hook = renderHook((p: { tick: number }) => useLabExecution({
    labOn: over.labOn ?? true, hasAccount: over.hasAccount ?? true, bot: m.bot, actions: m.actions, _t: p.tick,
  } as never), { initialProps: { tick: 0 } });
  const bridge = () => m.actions.setRealBridge.mock.calls.filter(c => c[0]).at(-1)![0] as RealBridge;
  let n = 0;
  const rerender = () => hook.rerender({ tick: ++n });
  return { ...m, hook, bridge, rerender };
}
const REQ = { sym: 'R_100', key: 'over:1', pattern: 'LLLL', galeLevel: 0, kind: 'over' as const, barrier: 1, payout: 0.2, stake: 1 };

describe('useLabExecution — registro da ponte', () => {
  it('registra a ponte com labOn e a remove ao desligar ou desmontar', () => {
    const t = setup();
    expect(t.actions.setRealBridge).toHaveBeenCalledWith(expect.objectContaining({ fire: expect.any(Function) }));
    t.hook.unmount();
    expect(t.actions.setRealBridge).toHaveBeenLastCalledWith(null);
  });

  it('labOn desligado não registra nada', () => {
    const t = setup({ labOn: false });
    expect(t.actions.setRealBridge.mock.calls.every(c => c[0] === null)).toBe(true);
  });
});

describe('available / gate', () => {
  it('available: sem conta, paper do clássico, robô clássico ligado', () => {
    const t = setup({ hasAccount: false });
    expect(t.bridge().available()).toMatch(/conta/i);
    const u = setup();
    expect(u.bridge().available()).toBeNull();
    u.setCfg({ paperMode: true });
    expect(u.bridge().available()).toMatch(/Paper/i);
    u.setCfg({ paperMode: false, autoOn: true });
    expect(u.bridge().available()).toMatch(/robô clássico/i);
  });

  it('gate: stop loss, stop win, operação em andamento, robô clássico, paper e sem conta', () => {
    const t = setup();
    expect(t.bridge().gate()).toBeNull();
    t.set({ pnl: -20 });
    expect(t.bridge().gate()).toBe('Stop Loss do real atingido.');
    t.set({ pnl: 20 });
    expect(t.bridge().gate()).toBe('Stop Win do real atingido.');
    t.set({ pnl: 0, tradeLock: true });
    expect(t.bridge().gate()).toMatch(/em andamento/i);
    t.set({ tradeLock: false });
    t.setCfg({ autoOn: true });
    expect(t.bridge().gate()).toMatch(/robô clássico/i);
    t.setCfg({ autoOn: false, paperMode: true });
    expect(t.bridge().gate()).toMatch(/Paper/i);
  });
});

describe('fire', () => {
  it('pede a ordem pelo contrato próprio, sem mexer na config da tela', () => {
    const t = setup();
    expect(t.bridge().fire(REQ)).toBe(true);
    expect(t.executeExternal).toHaveBeenCalledWith({ sym: 'R_100', kind: 'over', barrier: 1 });
  });

  it('não dispara uma segunda entrada enquanto a primeira não liquidou', () => {
    const t = setup();
    expect(t.bridge().fire(REQ)).toBe(true);
    expect(t.bridge().fire(REQ)).toBe(false);
    expect(t.executeExternal).toHaveBeenCalledTimes(1);
  });

  it('recusa e avisa quando prepareTrade não travou (stop, taxa, erro de compra)', async () => {
    const t = setup();
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(t.actions.realAborted).toHaveBeenCalledTimes(1);
    expect(t.bridge().fire(REQ)).toBe(true); // libera para a próxima
  });

  it('com a compra aberta (lock ligado) espera a liquidação', async () => {
    const t = setup();
    t.set({ tradeLock: true });
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(t.actions.realAborted).not.toHaveBeenCalled();
  });
});

describe('liquidação', () => {
  async function fired() {
    const t = setup();
    t.set({ tradeLock: true });
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    t.rerender(); // a tela já viu o lock ligado
    return t;
  }

  it('um TradeLog real novo vira recordRealResult com stake, lucro e dígitos', async () => {
    const t = await fired();
    t.set({ tradeLock: false, trades: [trade()] });
    t.rerender();
    expect(t.actions.recordRealResult).toHaveBeenCalledTimes(1);
    expect(t.actions.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.2, stake: 1, payout: 0.2, entryDigit: 0, exitDigit: 7 });
  });

  it('derrota: profit negativo e payout null', async () => {
    const t = await fired();
    t.set({ tradeLock: false, trades: [trade({ resultado: 'LOSS', lucro: '-1.00', saiu: 0, audit: { tick_previous: '3', tick_start: '—', tick_end: '0' } })] });
    t.rerender();
    expect(t.actions.recordRealResult).toHaveBeenCalledWith({ win: false, profit: -1, stake: 1, payout: null, entryDigit: null, exitDigit: 0 });
  });

  it('trade de papel ou do bot clássico sem pedido pendente é ignorado', async () => {
    const t = setup();
    t.set({ trades: [trade()] });
    t.rerender();
    expect(t.actions.recordRealResult).not.toHaveBeenCalled();
    const u = await fired();
    u.set({ trades: [trade({ paper: true })] });
    u.rerender();
    expect(u.actions.recordRealResult).not.toHaveBeenCalled();
  });

  it('lock solto sem trade novo (timeout de segurança) vira realAborted', async () => {
    const t = await fired();
    t.set({ tradeLock: false });
    t.rerender();
    expect(t.actions.realAborted).toHaveBeenCalledTimes(1);
    expect(t.actions.recordRealResult).not.toHaveBeenCalled();
  });

  it('#38: com o contract_id da compra, TradeLog de outro contrato não é tomado como o resultado', async () => {
    const t = setup();
    t.executeExternal.mockResolvedValueOnce(555 as never);
    t.set({ tradeLock: true });
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    t.rerender();
    t.set({ trades: [trade({ contractId: 999, resultado: 'LOSS', lucro: '-1.00' })] });
    t.rerender();
    expect(t.actions.recordRealResult).not.toHaveBeenCalled();
    t.set({ tradeLock: false, trades: [trade({ contractId: 555 }), ...t.bot.state.trades] });
    t.rerender();
    expect(t.actions.recordRealResult).toHaveBeenCalledTimes(1);
    expect(t.actions.recordRealResult.mock.calls[0][0]).toMatchObject({ win: true });
  });

  it('uma liquidação só é entregue uma vez', async () => {
    const t = await fired();
    t.set({ tradeLock: false, trades: [trade()] });
    t.rerender(); t.rerender();
    expect(t.actions.recordRealResult).toHaveBeenCalledTimes(1);
  });
});

describe('resetGale', () => {
  it('a ponte repassa o reset ao engine clássico', () => {
    const t = setup();
    t.bridge().resetGale();
    expect(t.resetGale).toHaveBeenCalledTimes(1);
  });
});

describe('revisão da Fase 4 — dinheiro real', () => {
  it('C1: com o histórico do clássico cheio (2000), a liquidação é reconhecida pela identidade do trade', async () => {
    const t = setup();
    const full = Array.from({ length: 2000 }, () => trade({ resultado: 'LOSS', lucro: '-1.00' }));
    t.set({ trades: full, tradeLock: true });
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    t.rerender();
    t.set({ tradeLock: false, trades: [trade({ resultado: 'LOSS', lucro: '-1.00', saiu: 0 }), ...full].slice(0, 2000) });
    t.rerender();
    expect(t.actions.recordRealResult).toHaveBeenCalledTimes(1);
    expect(t.actions.realAborted).not.toHaveBeenCalled();
  });

  it('C1: compra recusada com o histórico cheio continua virando realAborted', async () => {
    const t = setup();
    t.set({ trades: Array.from({ length: 2000 }, () => trade()) });
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(t.actions.realAborted).toHaveBeenCalledTimes(1);
  });

  it('C2: início de ciclo (gale 0) zera o gale do clássico antes de comprar', () => {
    const t = setup();
    const order: string[] = [];
    t.resetGale.mockImplementation(() => { order.push('reset'); });
    t.executeExternal.mockImplementation(async () => { order.push('buy'); });
    t.set({ galeLevel: 2 });
    expect(t.bridge().fire(REQ)).toBe(true);
    expect(order).toEqual(['reset', 'buy']);
  });

  it('C2: gale do laboratório diferente do gale do clássico recusa a entrada', () => {
    const t = setup();
    t.set({ galeLevel: 0 });
    expect(t.bridge().fire({ ...REQ, galeLevel: 1 })).toBe(false);
    expect(t.executeExternal).not.toHaveBeenCalled();
    t.set({ galeLevel: 1 });
    expect(t.bridge().fire({ ...REQ, galeLevel: 1 })).toBe(true);
    expect(t.resetGale).not.toHaveBeenCalled();
  });

  it('C2: gale por parcelas do clássico bloqueia o real do laboratório', () => {
    const t = setup();
    t.setCfg({ galeMode: 'parc' } as Partial<BotConfig>);
    expect(t.bridge().available()).toMatch(/parcel/i);
    expect(t.bridge().gate()).toMatch(/parcel/i);
  });
});


describe('config viva (props do React atrasadas)', () => {
  it('gate e available leem a config viva do engine, não as props', () => {
    const t = setup();
    t.freezeProps();
    t.setCfg({ autoOn: true });
    expect(t.bridge().gate()).toMatch(/robô clássico/i);
    expect(t.bridge().available()).toMatch(/robô clássico/i);
    t.setCfg({ autoOn: false, paperMode: true });
    expect(t.bridge().available()).toMatch(/Paper/i);
  });

  it('stop loss usa o stopLoss vivo', () => {
    const t = setup();
    t.freezeProps();
    t.setCfg({ stopLoss: 5 });
    t.set({ pnl: -6 });
    expect(t.bridge().gate()).toBe('Stop Loss do real atingido.');
  });
});

describe('trava do clássico durante ciclo REAL', () => {
  it('holdClassic liga e desliga a trava externa do engine clássico', () => {
    const t = setup();
    t.bridge().holdClassic('Ciclo REAL do laboratório em andamento.');
    expect(t.setExternalHold).toHaveBeenLastCalledWith('Ciclo REAL do laboratório em andamento.');
    t.bridge().holdClassic(null);
    expect(t.setExternalHold).toHaveBeenLastCalledWith(null);
  });

  it('ao desmontar solta a trava', () => {
    const t = setup();
    t.hook.unmount();
    expect(t.setExternalHold).toHaveBeenLastCalledWith(null);
  });
});

describe('lock solto por timeout (#33)', () => {
  async function timeoutCase(late: boolean) {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-28T15:00:00Z'));
    const t = setup();
    t.set({ tradeLock: true });
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    t.rerender();
    t.setLate(late);
    t.set({ tradeLock: false });          // timeout de segurança soltou o lock sem trade novo
    t.rerender();
    return t;
  }
  afterEach(() => vi.useRealTimers());

  it('com contrato ainda aberto: aborta marcando "tardio" e fecha o gate enquanto ele puder liquidar', async () => {
    const t = await timeoutCase(true);
    expect(t.actions.realAborted).toHaveBeenCalledTimes(1);
    expect(t.actions.realAborted).toHaveBeenCalledWith({ late: true });
    expect(t.bridge().gate()).toMatch(/contrato anterior/i);
    vi.setSystemTime(new Date('2026-11-28T15:05:00Z'));        // bem depois de 60 s: o contrato segue aberto
    expect(t.bridge().gate()).toMatch(/contrato anterior/i);
    t.setLate(false);                                          // liquidou ou passou o prazo de 10 min
    expect(t.bridge().gate()).toBeNull();
  });

  it('C1: TradeLog tardio nunca é tomado como o resultado da entrada em andamento', async () => {
    const t = await timeoutCase(true);
    t.setLate(false);
    t.set({ tradeLock: true });
    expect(t.bridge().fire(REQ)).toBe(true);                  // nova entrada
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    t.rerender();
    t.set({ trades: [trade({ resultado: 'LOSS', lucro: '-1.00', saiu: 0, late: true }), ...t.bot.state.trades] });
    t.rerender();
    expect(t.actions.recordRealResult).not.toHaveBeenCalled();
    expect(t.actions.recordLateRealResult).toHaveBeenCalledTimes(1);
    t.set({ trades: [trade({ resultado: 'WIN' }), ...t.bot.state.trades], tradeLock: false });
    t.rerender();
    expect(t.actions.recordRealResult).toHaveBeenCalledTimes(1);
    expect(t.actions.recordRealResult.mock.calls[0][0]).toMatchObject({ win: true });
  });

  it('erro de compra (sem contrato aberto) não espera nada', async () => {
    const t = await timeoutCase(false);
    expect(t.actions.realAborted).toHaveBeenCalledWith({ late: false });
    expect(t.bridge().gate()).toBeNull();
  });

  it('o resultado tardio chega como TradeLog e vira recordLateRealResult; a espera acaba', async () => {
    const t = await timeoutCase(true);
    t.set({ trades: [trade({ mercado: 'R_100', alvo: 1, resultado: 'LOSS', lucro: '-1.00', saiu: 0, late: true })] });
    t.setLate(false);
    t.rerender();
    expect(t.actions.recordLateRealResult).toHaveBeenCalledTimes(1);
    expect(t.actions.recordLateRealResult).toHaveBeenCalledWith({ win: false, profit: -1, stake: 1, payout: null, entryDigit: 0, exitDigit: 0 });
    expect(t.actions.recordRealResult).not.toHaveBeenCalled();
    expect(t.bridge().gate()).toBeNull();
    t.rerender();
    expect(t.actions.recordLateRealResult).toHaveBeenCalledTimes(1);
  });

  it('trade de outro sym ou contrato não é tomado como o tardio', async () => {
    const t = await timeoutCase(true);
    t.set({ trades: [trade({ mercado: 'R_50', alvo: 1, late: true })] });
    t.rerender();
    expect(t.actions.recordLateRealResult).not.toHaveBeenCalled();
    t.set({ trades: [trade({ mercado: 'R_100', alvo: 4, late: true }), ...t.bot.state.trades] });
    t.rerender();
    expect(t.actions.recordLateRealResult).not.toHaveBeenCalled();
  });

  it('#38: o tardio é casado pelo contract_id quando a compra o devolveu', async () => {
    vi.useFakeTimers();
    const t = setup();
    t.executeExternal.mockResolvedValueOnce(555 as never);
    t.set({ tradeLock: true });
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    t.rerender();
    t.setLate(true);
    t.set({ tradeLock: false });
    t.rerender();
    // mesmo sym e barreira, outro contrato: não é o nosso
    t.set({ trades: [trade({ mercado: 'R_100', alvo: 1, late: true, contractId: 999 })] });
    t.rerender();
    expect(t.actions.recordLateRealResult).not.toHaveBeenCalled();
    t.set({ trades: [trade({ mercado: 'R_100', alvo: 1, late: true, contractId: 555, resultado: 'LOSS', lucro: '-1.00' }), ...t.bot.state.trades] });
    t.rerender();
    expect(t.actions.recordLateRealResult).toHaveBeenCalledTimes(1);
    expect(t.actions.recordLateRealResult.mock.calls[0][0]).toMatchObject({ win: false });
  });

  it('recusa do prepareTrade (nunca travou) não abre a espera', async () => {
    const t = setup();
    t.bridge().fire(REQ);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(t.actions.realAborted).toHaveBeenCalledTimes(1);
    expect(t.bridge().gate()).toBeNull();
  });
});

describe('troca de conta (I2)', () => {
  function withAccount(acc: string | null) {
    const m = mk();
    const actions = { ...m.actions, requestMode: vi.fn() };
    const hook = renderHook((p: { acc: string | null }) => useLabExecution({
      labOn: true, hasAccount: p.acc !== null, accountId: p.acc, bot: m.bot, actions,
    }), { initialProps: { acc } });
    return { hook, actions };
  }

  it('conta mudou com o laboratório ligado: o laboratório volta para PAPEL (o REAL foi confirmado em outra conta)', () => {
    const t = withAccount('VRTC1');
    expect(t.actions.requestMode).not.toHaveBeenCalled();
    t.hook.rerender({ acc: 'CR1' });
    expect(t.actions.requestMode).toHaveBeenCalledWith('PAPEL');
  });

  it('conta caiu (id → null) também volta para PAPEL', () => {
    const t = withAccount('CR1');
    t.hook.rerender({ acc: null });
    expect(t.actions.requestMode).toHaveBeenCalledWith('PAPEL');
  });

  it('primeira conta carregada (null → id) não mexe no modo', () => {
    const t = withAccount(null);
    t.hook.rerender({ acc: 'CR1' });
    expect(t.actions.requestMode).not.toHaveBeenCalled();
  });
});

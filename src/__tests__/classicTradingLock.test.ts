// @vitest-environment jsdom
// Lado do clássico na trava de REAL entre módulos (exec-plan 2026-12-10, módulo próprio, Tarefa 3.4).
// Sem o laboratório em REAL em outra aba, o clássico não recebe trava nenhuma: nada muda nele.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useClassicTradingLock, CLASSIC_LOCK_POLL_MS } from '../app/hooks/useClassicTradingLock';
import { TRADING_LOCK_KEY } from '../app/services/tradingLock';

const LAB_REASON = 'Laboratório W/L operando REAL em outra aba: pare o REAL dele antes.';
const labLock = (expires = Date.now() + 60_000) =>
  localStorage.setItem(TRADING_LOCK_KEY, JSON.stringify({ owner: 'laboratorio', tabId: 'outra', reason: LAB_REASON, expires }));

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

type P = Parameters<typeof useClassicTradingLock>[0];
const mount = (over: Partial<P> = {}) => {
  const setExternalHold = vi.fn();
  const props: P = { realActive: false, setExternalHold, ...over };
  const r = renderHook((p: P) => useClassicTradingLock(p), { initialProps: props });
  return { ...r, setExternalHold, props };
};

describe('useClassicTradingLock', () => {
  it('sem laboratório em REAL e clássico fora do real: não trava nem grava nada', () => {
    const { setExternalHold } = mount();
    vi.advanceTimersByTime(CLASSIC_LOCK_POLL_MS * 3);
    expect(setExternalHold).not.toHaveBeenCalled();
    expect(localStorage.getItem(TRADING_LOCK_KEY)).toBeNull();
  });

  it('clássico operando real segura a trava; parando, solta', () => {
    const { rerender, props } = mount({ realActive: true });
    expect(JSON.parse(localStorage.getItem(TRADING_LOCK_KEY)!)).toMatchObject({ owner: 'classico' });
    rerender({ ...props, realActive: false });
    expect(localStorage.getItem(TRADING_LOCK_KEY)).toBeNull();
  });

  it('laboratório em REAL em outra aba trava o clássico; quando solta, libera', () => {
    labLock();
    const { setExternalHold } = mount();
    expect(setExternalHold).toHaveBeenLastCalledWith(LAB_REASON);
    localStorage.removeItem(TRADING_LOCK_KEY);
    act(() => { vi.advanceTimersByTime(CLASSIC_LOCK_POLL_MS); });
    expect(setExternalHold).toHaveBeenLastCalledWith(null);
  });

  it('trava do laboratório expirada (aba fechada) não trava', () => {
    labLock(Date.now() - 1);
    const { setExternalHold } = mount();
    expect(setExternalHold).not.toHaveBeenCalled();
  });

  it('a trava da aba do laboratório no próprio Ultra 2 tem prioridade e, solta, volta a valer a de outra aba', () => {
    const { result, setExternalHold } = mount();
    act(() => result.current('Ciclo REAL do laboratório em andamento: espere terminar.'));
    expect(setExternalHold).toHaveBeenLastCalledWith('Ciclo REAL do laboratório em andamento: espere terminar.');
    labLock();
    act(() => { vi.advanceTimersByTime(CLASSIC_LOCK_POLL_MS); });
    expect(setExternalHold).toHaveBeenLastCalledWith('Ciclo REAL do laboratório em andamento: espere terminar.');
    act(() => result.current(null));
    expect(setExternalHold).toHaveBeenLastCalledWith(LAB_REASON);
  });

  it('desmontar solta a trava do clássico e para de olhar', () => {
    const { unmount, setExternalHold } = mount({ realActive: true });
    unmount();
    expect(localStorage.getItem(TRADING_LOCK_KEY)).toBeNull();
    labLock();
    vi.advanceTimersByTime(CLASSIC_LOCK_POLL_MS * 2);
    expect(setExternalHold).not.toHaveBeenCalled();
  });
});

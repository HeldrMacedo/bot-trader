// Trava de REAL entre módulos (exec-plan 2026-12-10, módulo próprio, Tarefa 3.4 / M3).
// As páginas do clássico e do laboratório nunca ficam montadas juntas na mesma aba do navegador,
// então a trava vive no localStorage (vale entre abas) e expira sozinha se a aba fechar sem soltar.
import { describe, it, expect } from 'vitest';
import { TradingLock, LOCK_TTL_MS, TRADING_LOCK_KEY } from '../app/services/tradingLock';

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); },
    raw: m,
  };
}

describe('TradingLock', () => {
  it('livre: o primeiro dono pega; outro módulo vê o dono e não pega', () => {
    const st = memStorage();
    let now = 1_000;
    const lab = new TradingLock(st, () => now, 'tab-a');
    const classic = new TradingLock(st, () => now, 'tab-b');
    expect(classic.heldByOther('classico')).toBeNull();
    expect(lab.acquire('laboratorio', 'Laboratório W/L em REAL')).toBe(true);
    expect(classic.heldByOther('classico')).toMatchObject({ owner: 'laboratorio', reason: 'Laboratório W/L em REAL' });
    expect(classic.acquire('classico', 'x')).toBe(false);
    expect(lab.heldByOther('laboratorio')).toBeNull();
  });

  it('o mesmo módulo em outra aba também conflita', () => {
    const st = memStorage();
    const a = new TradingLock(st, () => 0, 'tab-a');
    const b = new TradingLock(st, () => 0, 'tab-b');
    a.acquire('laboratorio', 'r');
    expect(b.heldByOther('laboratorio')).not.toBeNull();
  });

  it('acquire de novo renova a validade (heartbeat)', () => {
    const st = memStorage();
    let now = 0;
    const lab = new TradingLock(st, () => now, 'tab-a');
    const other = new TradingLock(st, () => now, 'tab-b');
    lab.acquire('laboratorio', 'r');
    now = LOCK_TTL_MS - 1;
    lab.acquire('laboratorio', 'r');
    now = LOCK_TTL_MS + 10;
    expect(other.heldByOther('classico')).not.toBeNull();
  });

  it('expira sozinha quando a aba some sem soltar', () => {
    const st = memStorage();
    let now = 0;
    new TradingLock(st, () => now, 'tab-a').acquire('laboratorio', 'r');
    const classic = new TradingLock(st, () => now, 'tab-b');
    now = LOCK_TTL_MS + 1;
    expect(classic.heldByOther('classico')).toBeNull();
    expect(classic.acquire('classico', 'c')).toBe(true);
  });

  it('release só solta a trava do próprio dono e aba', () => {
    const st = memStorage();
    const a = new TradingLock(st, () => 0, 'tab-a');
    const b = new TradingLock(st, () => 0, 'tab-b');
    a.acquire('laboratorio', 'r');
    b.release('laboratorio');
    expect(b.heldByOther('classico')).not.toBeNull();
    a.release('laboratorio');
    expect(st.raw.has(TRADING_LOCK_KEY)).toBe(false);
  });

  it('valor corrompido ou storage que lança contam como livre e nunca lançam', () => {
    const st = memStorage();
    st.setItem(TRADING_LOCK_KEY, '{lixo');
    const l = new TradingLock(st, () => 0, 'tab-a');
    expect(l.heldByOther('classico')).toBeNull();
    const broken = { getItem: () => { throw new Error('negado'); }, setItem: () => { throw new Error('negado'); }, removeItem: () => { throw new Error('negado'); } };
    const lb = new TradingLock(broken, () => 0, 'tab-a');
    expect(lb.heldByOther('classico')).toBeNull();
    expect(lb.acquire('laboratorio', 'r')).toBe(true);
    expect(() => lb.release('laboratorio')).not.toThrow();
  });
});

// Posse exclusiva do REAL (exec-plan 2026-12-15, execução REAL, R08).
import { describe, it, expect } from 'vitest';
import { RealLease } from '../app/services/realLease';
import { fakeLocks } from './helpers/fakeLocks';

const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe('RealLease', () => {
  it('duas abas do laboratório pedindo ao mesmo tempo: só uma ganha', async () => {
    const { mgr } = fakeLocks();
    const a = new RealLease(mgr, 'exclusive'), b = new RealLease(mgr, 'exclusive');
    const r = await Promise.all([a.acquire(), b.acquire()]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect([a.held(), b.held()].filter(Boolean)).toHaveLength(1);
  });

  it('laboratório × clássico se excluem; duas abas do clássico convivem', async () => {
    const { mgr } = fakeLocks();
    const lab = new RealLease(mgr, 'exclusive');
    const c1 = new RealLease(mgr, 'shared'), c2 = new RealLease(mgr, 'shared');
    expect(await c1.acquire()).toBe(true);
    expect(await c2.acquire()).toBe(true);
    expect(await lab.acquire()).toBe(false);
    c1.release(); await flush();
    expect(await lab.acquire()).toBe(false);
    c2.release(); await flush();
    expect(await lab.acquire()).toBe(true);
    expect(await c1.acquire()).toBe(false);
  });

  it('não expira: só solta quando o dono solta', async () => {
    const { mgr, count } = fakeLocks();
    const a = new RealLease(mgr, 'exclusive');
    await a.acquire(); await a.acquire();
    expect(count()).toBe(1);
    a.release(); await flush();
    expect(a.held()).toBe(false);
    expect(count()).toBe(0);
  });

  it('soltar antes de a trava chegar não deixa posse presa', async () => {
    const { mgr, count } = fakeLocks();
    const a = new RealLease(mgr, 'exclusive');
    const p = a.acquire();
    a.release();
    expect(await p).toBe(false);
    await flush();
    expect(a.held()).toBe(false);
    expect(count()).toBe(0);
  });

  it('soltar e pegar de novo na sequência: o fim do pedido antigo não apaga a posse nova', async () => {
    const { mgr, count } = fakeLocks();
    const a = new RealLease(mgr, 'shared');       // shared: o novo pedido entra antes de o antigo terminar
    await a.acquire();
    a.release();
    expect(await a.acquire()).toBe(true);
    await flush();
    expect(a.held()).toBe(true);
    a.release(); await flush();
    expect(count()).toBe(0);
  });

  it('sem Web Locks, ou com a API falhando, nunca confirma a posse', async () => {
    const none = new RealLease(null, 'exclusive');
    expect(none.supported).toBe(false);
    expect(await none.acquire()).toBe(false);
    const broken = new RealLease({ request: async () => { throw new Error('SecurityError'); } }, 'exclusive');
    expect(await broken.acquire()).toBe(false);
    expect(broken.held()).toBe(false);
  });
});

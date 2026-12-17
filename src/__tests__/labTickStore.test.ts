import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { openTickStore, memoryTickStore, type TickStore } from '../app/services/patternLab/tickStore';

let n = 0;
const uniq = () => `lab_test_${++n}_${Math.random().toString(36).slice(2)}`;
const tk = (sym: string, epoch: number, digit = epoch % 10) => ({ sym, epoch, digit });

function suite(name: string, make: () => Promise<TickStore>) {
  describe(name, () => {
    it('append + last devolve em ordem crescente e respeita n', async () => {
      const s = await make();
      await s.append([tk('R_10', 3), tk('R_10', 1), tk('R_10', 2), tk('R_50', 9)]);
      expect((await s.last('R_10', 10)).map(t => t.epoch)).toEqual([1, 2, 3]);
      expect((await s.last('R_10', 2)).map(t => t.epoch)).toEqual([2, 3]);
      expect((await s.last('R_50', 5)).map(t => t.epoch)).toEqual([9]);
      expect(await s.last('R_100', 5)).toEqual([]);
    });

    it('epoch duplicado é ignorado (idempotente)', async () => {
      const s = await make();
      await s.append([tk('R_10', 1, 4), tk('R_10', 2, 5)]);
      await s.append([tk('R_10', 2, 7), tk('R_10', 3, 6)]);
      const all = await s.last('R_10', 10);
      expect(all.map(t => t.epoch)).toEqual([1, 2, 3]);
      expect(all[1].digit).toBe(5); // mantém o primeiro
    });

    it('lastEpoch', async () => {
      const s = await make();
      expect(await s.lastEpoch('R_10')).toBeNull();
      await s.append([tk('R_10', 5), tk('R_10', 8), tk('R_25', 99)]);
      expect(await s.lastEpoch('R_10')).toBe(8);
    });

    it('trim mantém os N mais novos só do sym', async () => {
      const s = await make();
      await s.append([1, 2, 3, 4, 5].map(e => tk('R_10', e)).concat([tk('R_50', 1)]));
      await s.trim('R_10', 2);
      expect((await s.last('R_10', 10)).map(t => t.epoch)).toEqual([4, 5]);
      expect(await s.last('R_50', 10)).toHaveLength(1);
    });

    it('clear(sym) mantém os outros; clear() apaga todos os ticks e preserva o estado', async () => {
      const s = await make();
      await s.append([tk('R_10', 1), tk('R_50', 1)]);
      await s.clear('R_10');
      expect(await s.last('R_10', 5)).toEqual([]);
      expect(await s.last('R_50', 5)).toHaveLength(1);
      await s.setState('papel', { saldo: 7 });
      await s.clear();
      expect(await s.last('R_50', 5)).toEqual([]);
      expect(await s.getState('papel')).toEqual({ saldo: 7 });
    });

    it('replace troca só os ticks do sym', async () => {
      const s = await make();
      await s.append([tk('R_10', 1), tk('R_10', 2), tk('R_50', 1)]);
      await s.replace('R_10', [tk('R_10', 8), tk('R_10', 9)]);
      expect((await s.last('R_10', 10)).map(t => t.epoch)).toEqual([8, 9]);
      expect(await s.last('R_50', 10)).toHaveLength(1);
    });

    it('estado: chave inexistente é undefined; set/get roundtrip', async () => {
      const s = await make();
      expect(await s.getState('nada')).toBeUndefined();
      await s.setState('k', { a: 1, b: [1, 2] });
      expect(await s.getState('k')).toEqual({ a: 1, b: [1, 2] });
      await s.setState('k', 'novo');
      expect(await s.getState('k')).toBe('novo');
    });
  });
}

suite('IndexedDB', async () => {
  const s = await openTickStore(uniq());
  expect(s.fallback).toBe(false);
  return s;
});
suite('memória', async () => memoryTickStore());

it('IndexedDB: replace que falha ao gravar mantém os ticks antigos', async () => {
  const s = await openTickStore(uniq());
  await s.append([tk('R_10', 1), tk('R_10', 2)]);
  await expect(s.replace('R_10', [tk('R_10', 8), { sym: 'R_10', epoch: NaN, digit: 1 }])).rejects.toBeTruthy();
  expect((await s.last('R_10', 10)).map(t => t.epoch)).toEqual([1, 2]);
});

describe('fallback', () => {
  it('sem indexedDB cai para memória, sinaliza e continua funcionando', async () => {
    const saved = (globalThis as any).indexedDB;
    delete (globalThis as any).indexedDB;
    try {
      const s = await openTickStore(uniq());
      expect(s.fallback).toBe(true);
      await s.append([tk('R_10', 1)]);
      expect(await s.last('R_10', 5)).toHaveLength(1);
    } finally {
      (globalThis as any).indexedDB = saved;
    }
  });

  it('falha ao abrir também cai para memória', async () => {
    const saved = (globalThis as any).indexedDB;
    (globalThis as any).indexedDB = { open: () => { throw new Error('bloqueado'); } };
    try {
      const s = await openTickStore(uniq());
      expect(s.fallback).toBe(true);
    } finally {
      (globalThis as any).indexedDB = saved;
    }
  });
});

describe('close', () => {
  it('memória: close existe e não quebra', async () => {
    const s = memoryTickStore();
    expect(() => s.close()).not.toThrow();
  });
  it('IndexedDB: depois de close, reabrir o mesmo banco funciona', async () => {
    const a = await openTickStore('bb2_lab_close');
    await a.append([{ sym: 'R_10', epoch: 1, digit: 1 }]);
    a.close();
    const b = await openTickStore('bb2_lab_close');
    expect(await b.last('R_10', 5)).toHaveLength(1);
    b.close();
  });
});

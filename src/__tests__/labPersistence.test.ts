import { describe, it, expect, vi } from 'vitest';
import { loadLabConfig, saveLabConfig, LAB_CONFIG_KEY } from '../app/services/patternLab/persistence';
import { DEFAULT_LAB_CONFIG } from '../app/services/patternLab/types';

const mem = (initial?: string) => {
  let v: string | null = initial ?? null;
  return {
    getItem: vi.fn(() => v),
    setItem: vi.fn((_k: string, val: string) => { v = val; }),
    get value() { return v; },
  };
};

describe('loadLabConfig', () => {
  it('sem nada salvo devolve o padrão (laboratório desligado)', () => {
    const c = loadLabConfig(mem());
    expect(c).toEqual(DEFAULT_LAB_CONFIG);
    expect(c.labOn).toBe(false);
  });
  it('JSON corrompido ou de tipo errado cai no padrão', () => {
    for (const bad of ['{nao e json', 'null', '123', '"x"', '[1,2]', '']) {
      expect(loadLabConfig(mem(bad))).toEqual(DEFAULT_LAB_CONFIG);
    }
  });
  it('config parcial é mesclada e limitada às faixas', () => {
    const c = loadLabConfig(mem(JSON.stringify({ labOn: true, windowSize: 9999, sprtMinEntries: 3, lixo: 1 })));
    expect(c.labOn).toBe(true);
    expect(c.windowSize).toBe(500);
    expect(c.sprtMinEntries).toBe(50);
    expect(c.minLen).toBe(4);
    expect('lixo' in c).toBe(false);
  });
  it('getItem lançando erro cai no padrão; sem storage também', () => {
    const boom = { getItem: () => { throw new Error('negado'); } };
    expect(loadLabConfig(boom)).toEqual(DEFAULT_LAB_CONFIG);
    expect(loadLabConfig(null)).toEqual(DEFAULT_LAB_CONFIG);
  });
});

describe('saveLabConfig', () => {
  it('grava na chave certa e relê igual', () => {
    const s = mem();
    const cfg = { ...DEFAULT_LAB_CONFIG, labOn: true, windowSize: 200 };
    expect(saveLabConfig(cfg, s)).toBe(true);
    expect(s.setItem).toHaveBeenCalledWith(LAB_CONFIG_KEY, expect.any(String));
    expect(LAB_CONFIG_KEY).toBe('bb2_lab_config');
    expect(loadLabConfig(s)).toEqual(cfg);
  });
  it('storage cheio ou negado só devolve false, sem lançar', () => {
    const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(saveLabConfig(DEFAULT_LAB_CONFIG, full)).toBe(false);
    expect(saveLabConfig(DEFAULT_LAB_CONFIG, null)).toBe(false);
    warn.mockRestore();
  });
});

describe('estouros para reprovar (D42 revisto, 2026-11-30)', () => {
  it('o padrão passa a ser 2', () => {
    expect(DEFAULT_LAB_CONFIG.approveMaxBusts).toBe(2);
  });
  it('config salva antes da revisão com o 0 antigo migra para 2 (não havia tela para escolher)', () => {
    expect(loadLabConfig(mem(JSON.stringify({ labOn: true, approveMaxBusts: 0 }))).approveMaxBusts).toBe(2);
  });
  it('config antiga com outro valor fica como está', () => {
    expect(loadLabConfig(mem(JSON.stringify({ labOn: true, approveMaxBusts: 4 }))).approveMaxBusts).toBe(4);
  });
  it('depois da revisão, 0 escolhido na tela é respeitado ao recarregar', () => {
    const s = mem();
    saveLabConfig({ ...DEFAULT_LAB_CONFIG, approveMaxBusts: 0 }, s);
    expect(loadLabConfig(s).approveMaxBusts).toBe(0);
  });
});

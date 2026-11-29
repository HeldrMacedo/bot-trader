import { describe, it, expect } from 'vitest';
import { VolatilityPause, type PauseCfg } from '../app/services/patternLab/pause';

const cfg = (over: Partial<PauseCfg> = {}): PauseCfg => ({ on: true, trigger: 'bust', losses: 3, minutes: 10, ...over });
const MIN = 60_000;

describe('VolatilityPause', () => {
  it('estouro pausa só aquela volatilidade pelo tempo configurado', () => {
    const p = new VolatilityPause();
    p.onResult('R_100', { loss: true, bust: true }, 1000, cfg());
    expect(p.isPaused('R_100', 1000 + 5 * MIN)).toBe(true);
    expect(p.isPaused('R_50', 1000 + 5 * MIN)).toBe(false);
    expect(p.remainingMs('R_100', 1000 + 4 * MIN)).toBe(6 * MIN);
    expect(p.isPaused('R_100', 1000 + 10 * MIN)).toBe(false);
    expect(p.remainingMs('R_100', 1000 + 11 * MIN)).toBe(0);
  });

  it('gatilho "estouro" ignora loss comum; gatilho "losses" conta seguidos e zera na vitória', () => {
    const p = new VolatilityPause();
    p.onResult('R_100', { loss: true, bust: false }, 0, cfg());
    expect(p.isPaused('R_100', 1)).toBe(false);
    const q = new VolatilityPause();
    const c = cfg({ trigger: 'losses', losses: 3 });
    q.onResult('R_100', { loss: true, bust: false }, 0, c);
    q.onResult('R_100', { loss: true, bust: false }, 0, c);
    q.onResult('R_100', { loss: false, bust: false }, 0, c);
    q.onResult('R_100', { loss: true, bust: false }, 0, c);
    q.onResult('R_100', { loss: true, bust: false }, 0, c);
    expect(q.isPaused('R_100', 1)).toBe(false);
    q.onResult('R_100', { loss: true, bust: false }, 0, c);
    expect(q.isPaused('R_100', 1)).toBe(true);
  });

  it('losses seguidos são contados por volatilidade', () => {
    const q = new VolatilityPause();
    const c = cfg({ trigger: 'losses', losses: 2 });
    q.onResult('R_100', { loss: true, bust: false }, 0, c);
    q.onResult('R_50', { loss: true, bust: false }, 0, c);
    expect(q.isPaused('R_100', 1)).toBe(false);
    expect(q.isPaused('R_50', 1)).toBe(false);
  });

  it('Liberar encerra a pausa e zera a contagem', () => {
    const p = new VolatilityPause();
    p.onResult('R_100', { loss: true, bust: true }, 0, cfg());
    p.release('R_100');
    expect(p.isPaused('R_100', 1)).toBe(false);
    expect(p.list(1)).toEqual([]);
  });

  it('desligada não pausa', () => {
    const p = new VolatilityPause();
    p.onResult('R_100', { loss: true, bust: true }, 0, cfg({ on: false }));
    expect(p.isPaused('R_100', 1)).toBe(false);
  });

  it('list traz sym e tempo restante só das pausas ativas', () => {
    const p = new VolatilityPause();
    p.onResult('R_100', { loss: true, bust: true }, 0, cfg({ minutes: 1 }));
    p.onResult('R_50', { loss: true, bust: true }, 0, cfg({ minutes: 5 }));
    expect(p.list(30_000).sort((a, b) => a.sym.localeCompare(b.sym))).toEqual([
      { sym: 'R_100', remainingMs: 30_000 }, { sym: 'R_50', remainingMs: 270_000 },
    ]);
    expect(p.list(2 * MIN).map(x => x.sym)).toEqual(['R_50']);
  });

  it('nova pausa depois do fim começa do zero', () => {
    const p = new VolatilityPause();
    p.onResult('R_100', { loss: true, bust: true }, 0, cfg({ minutes: 1 }));
    p.onResult('R_100', { loss: true, bust: true }, 2 * MIN, cfg({ minutes: 1 }));
    expect(p.remainingMs('R_100', 2 * MIN)).toBe(MIN);
  });
});

import { describe, it, expect } from 'vitest';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { DEFAULT_LAB_CONFIG } from '../app/services/patternLab/types';

describe('config do modo por dígitos', () => {
  it('padrões: modo W/L, 10 ciclos mínimos, recálculo a cada 200 ticks, payout real, cota de dígitos 40', () => {
    expect(DEFAULT_LAB_CONFIG).toMatchObject({ analysisMode: 'wl', digitMinCycles: 10, digitRecalcEvery: 200, digitPayout: null, digitMaxActive: 40 });
  });

  it('config antiga sem os campos carrega com os padrões', () => {
    expect(clampLabConfig({ labOn: true })).toMatchObject({ analysisMode: 'wl', digitMinCycles: 10, digitRecalcEvery: 200, digitPayout: null, digitMaxActive: 40 });
  });

  it('storage corrompido cai no padrão; faixas aplicadas', () => {
    const c = clampLabConfig({ analysisMode: 'x', digitMinCycles: NaN, digitRecalcEvery: 'a', digitPayout: 'b', digitMaxActive: null } as never);
    expect(c).toMatchObject({ analysisMode: 'wl', digitMinCycles: 10, digitRecalcEvery: 200, digitPayout: null, digitMaxActive: 40 });
    expect(clampLabConfig({ analysisMode: 'digits' }).analysisMode).toBe('digits');
    expect(clampLabConfig({ digitMinCycles: 5000 }).digitMinCycles).toBe(1000);
    expect(clampLabConfig({ digitRecalcEvery: 1 }).digitRecalcEvery).toBe(50);
    expect(clampLabConfig({ digitPayout: 0.23 }).digitPayout).toBe(0.23);
    expect(clampLabConfig({ digitPayout: 0 }).digitPayout).toBeNull();
    expect(clampLabConfig({ digitMaxActive: 5000 }).digitMaxActive).toBe(400);
    expect(clampLabConfig({ digitMaxActive: 0 }).digitMaxActive).toBe(1);
    // config salva antes desta mudança: o campo antigo é ignorado
    expect('digitRecoveryMult' in clampLabConfig({ digitRecoveryMult: 3 } as never)).toBe(false);
  });
});

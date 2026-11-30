import { describe, it, expect } from 'vitest';
import { BearBotEngine } from '../app/services/BearBot2Engine';

describe('BearBot2Engine — trava externa (ciclo REAL do laboratório)', () => {
  it('startBot é recusado e logado enquanto a trava existe; depois de solta liga', () => {
    const e = new BearBotEngine();
    e.updateConfig({ exec: 'auto', mode: 'over', digit: 1 });
    e.setExternalHold('Ciclo REAL do laboratório em andamento.');
    expect(e.startBot()).toBe(false);
    expect(e.getConfig().autoOn).toBe(false);
    expect(e.getState().logLines.some(l => /Ciclo REAL do laboratório/.test(l.msg))).toBe(true);
    e.setExternalHold(null);
    expect(e.startBot()).toBe(true);
    expect(e.getConfig().autoOn).toBe(true);
  });

  it('tryManualFire também é recusado com a trava', () => {
    const e = new BearBotEngine();
    e.updateConfig({ exec: 'manual', mode: 'over', digit: 1 });
    e.setExternalHold('Ciclo REAL do laboratório em andamento.');
    expect(e.tryManualFire()).toBe(false);
    e.setExternalHold(null);
    expect(e.tryManualFire()).toBe(true);
  });

  it('getExternalHold devolve o motivo atual', () => {
    const e = new BearBotEngine();
    expect(e.getExternalHold()).toBeNull();
    e.setExternalHold('x');
    expect(e.getExternalHold()).toBe('x');
  });

  it('com a trava, ligar o Paper é recusado e logado; o resto da config passa', () => {
    const e = new BearBotEngine();
    (e as any).state.galeLevel = 2;
    e.setExternalHold('Ciclo REAL do laboratório em andamento.');
    e.updateConfig({ paperMode: true, stake: 2 });
    expect(e.getConfig().paperMode).toBe(false);
    expect(e.getConfig().stake).toBe(2);
    expect(e.getState().galeLevel).toBe(2);
    expect(e.getState().logLines.some(l => /Ciclo REAL do laboratório/.test(l.msg))).toBe(true);
    e.setExternalHold(null);
    e.updateConfig({ paperMode: true });
    expect(e.getConfig().paperMode).toBe(true);
  });

  it('com a trava, abortOp é recusado: não zera gale nem solta o lock da ordem do laboratório', () => {
    const e = new BearBotEngine();
    (e as any).state.galeLevel = 1;
    (e as any).state.tradeLock = true;
    e.setExternalHold('Ciclo REAL do laboratório em andamento.');
    expect(e.abortOp()).toBe(false);
    expect(e.getState().galeLevel).toBe(1);
    expect(e.getState().tradeLock).toBe(true);
    expect(e.getState().logLines.some(l => /Ciclo REAL do laboratório/.test(l.msg))).toBe(true);
    e.setExternalHold(null);
    expect(e.abortOp()).toBe(true);
    expect(e.getState().galeLevel).toBe(0);
  });

  it('a trava não impede o prepareTrade do próprio laboratório (a ordem real passa por ele)', () => {
    const e = new BearBotEngine();
    e.updateConfig({ paperMode: true, mode: 'over', digit: 1, activeSym: 'R_100' });
    e.setExternalHold('x');
    e.processTick('R_100', 100.0, 5);
    expect(e.prepareTrade('over')).not.toBeNull();
  });
});

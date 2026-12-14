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

  // O laboratório compra com o executor próprio (não passa mais pelo clássico): com a trava, o
  // clássico não abre ordem REAL nem segue ligado em REAL (trava simétrica entre módulos).
  it('com a trava, prepareTrade REAL é recusado sem prender o tradeLock; Paper passa', () => {
    const e = new BearBotEngine();
    e.updateConfig({ paperMode: false, mode: 'over', digit: 1, activeSym: 'R_100' });
    e.processTick('R_100', 100.0, 5);
    expect(e.prepareTrade('over')).not.toBeNull();
    (e as any).state.tradeLock = false;
    e.setExternalHold('Laboratório W/L operando REAL em outra aba.');
    expect(e.prepareTrade('over')).toBeNull();
    expect(e.getState().tradeLock).toBe(false);
    e.setExternalHold(null);
    e.updateConfig({ paperMode: true });
    e.setExternalHold('x');
    expect(e.prepareTrade('over')).not.toBeNull();
  });

  it('trava chegando com o robô ligado em REAL desliga o robô e loga; em Paper segue', () => {
    const e = new BearBotEngine();
    e.updateConfig({ exec: 'auto', mode: 'over', digit: 1, paperMode: false });
    expect(e.startBot()).toBe(true);
    e.setExternalHold('Laboratório W/L operando REAL em outra aba.');
    expect(e.getConfig().autoOn).toBe(false);
    expect(e.getState().logLines.some(l => /Laboratório W\/L operando REAL/.test(l.msg))).toBe(true);

    const p = new BearBotEngine();
    p.updateConfig({ exec: 'auto', mode: 'over', digit: 1, paperMode: true });
    p.startBot();
    p.setExternalHold('x');
    expect(p.getConfig().autoOn).toBe(true);
  });
});

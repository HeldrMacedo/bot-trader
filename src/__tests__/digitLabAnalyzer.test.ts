import { describe, it, expect } from 'vitest';
import { perfMs } from './perfBudget';
import { DigitLabAnalyzer, type DigitLabSettings } from '../app/services/digitLab/DigitLabAnalyzer';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG } from '../app/services/patternLab/types';
import { mulberry32 } from '../app/services/patternLab/stats';

const SET: DigitLabSettings = { keys: ['over:1'], minCycles: 1, recalcEvery: 200, payout: null, galeMult: 2, maxGales: 1, z: 1.96 };
const random = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

function deps(digits: number[], payout: number | null = 0.2) {
  const d = { digits, seq: 0, payout, scans: 0 };
  return {
    d,
    deps: {
      getDigits: () => { d.scans++; return d.digits; },
      getTickSeq: () => d.seq,
      getPayout: () => d.payout,
      getHistorySize: () => d.digits.length,
    },
  };
}

describe('DigitLabAnalyzer', () => {
  it('recalcula só a cada recalcEvery ticks, com config nova ou forçado', () => {
    const { d, deps: dp } = deps(random(3000, 1));
    const a = new DigitLabAnalyzer(dp, SET);
    a.view('R_100');
    expect(d.scans).toBe(1);
    d.seq += 199;
    a.view('R_100');
    expect(d.scans).toBe(1);
    d.seq += 1;
    a.view('R_100');
    expect(d.scans).toBe(2);
    a.configure({ ...SET, minCycles: 2 });
    a.view('R_100');
    expect(d.scans).toBe(3);
    a.view('R_100', true);
    expect(d.scans).toBe(4);
  });

  it('configure com os mesmos parâmetros não descarta o cache', () => {
    const { d, deps: dp } = deps(random(3000, 1));
    const a = new DigitLabAnalyzer(dp, SET);
    a.view('R_100');
    a.configure({ ...SET, keys: [...SET.keys] });
    a.view('R_100');
    expect(d.scans).toBe(1);
  });

  it('histórico carregado ou apagado (tamanho muda sem tick ao vivo) recalcula', () => {
    const { d, deps: dp } = deps([]);
    const a = new DigitLabAnalyzer({ ...dp, getHistorySize: () => d.digits.length }, SET);
    expect(a.view('R_100').ticks).toBe(0);
    d.digits = random(3000, 9); // carga do histórico: tickSeq não anda
    expect(a.view('R_100').ticks).toBe(3000);
    d.digits = [];              // LIMPAR
    expect(a.view('R_100').ticks).toBe(0);
  });

  it('usa o payout real quando o fixo é null, e o fixo quando houver', () => {
    const { deps: dp } = deps(random(3000, 2), 0.2);
    const a = new DigitLabAnalyzer(dp, SET);
    expect(a.view('R_100')).toMatchObject({ payoutSource: 'real', payouts: { 'over:1': 0.2 } });
    a.configure({ ...SET, payout: 0.23 });
    expect(a.view('R_100')).toMatchObject({ payoutSource: 'fixo', payouts: { 'over:1': 0.23 } });
  });

  it('payout real que muda (conta conectada depois) recalcula na hora', () => {
    const { d, deps: dp } = deps(random(3000, 6), null);
    const a = new DigitLabAnalyzer(dp, SET);
    expect(a.view('R_100').reason).toMatch(/payout/i);
    d.payout = 0.2;
    expect(a.view('R_100')).toMatchObject({ reason: null, payouts: { 'over:1': 0.2 } });
  });

  it('sem payout: sem ranking e com motivo', () => {
    const { deps: dp } = deps(random(3000, 3), null);
    const v = new DigitLabAnalyzer(dp, SET).view('R_100');
    expect(v.rows).toEqual([]);
    expect(v.reason).toMatch(/payout/i);
  });

  it('ranking com 20.000 ticks: ticks e histórico necessário', () => {
    const { deps: dp } = deps(random(20000, 4), 0.25);
    const v = new DigitLabAnalyzer(dp, SET).view('R_100');
    expect(v.ticks).toBe(20000);
    expect(v.neededTicks).toBe(1300);
  });

  it('20.000 ticks × 3 contratos < 50 ms', () => {
    const { deps: dp } = deps(random(20000, 5));
    const a = new DigitLabAnalyzer(dp, { ...SET, keys: ['over:1', 'under:7', 'under:8'] });
    a.view('R_100'); // aquece o JIT
    // melhor de 3: com a suíte rodando em paralelo uma rodada isolada pode pegar a CPU ocupada
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      a.view('R_100', true);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(perfMs(50));
  });

  it('galeMult e maxGales do laboratório entram na simulação e na view', () => {
    const { deps: dp } = deps([5, 2, 2, 0, 9, 5, 2, 2, 7], 0.2);
    const v = new DigitLabAnalyzer(dp, { ...SET, galeMult: 3, maxGales: 2 }).view('R_100');
    expect(v).toMatchObject({ galeMult: 3, maxGales: 2 });
    expect(v.rows).toEqual([]); // 9 ticks: períodos de 3, nenhum ciclo completo na Descoberta
  });

  it('20.000 ticks × 19 contratos: recálculo de uma volatilidade < 300 ms', () => {
    const keys = [...Array.from({ length: 9 }, (_, d) => `over:${d}`), ...Array.from({ length: 9 }, (_, d) => `under:${d + 1}`), 'differ:5'];
    const { deps: dp } = deps(random(20000, 11));
    const a = new DigitLabAnalyzer(dp, { ...SET, keys });
    a.view('R_100'); // aquece o JIT
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      a.view('R_100', true);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(perfMs(300));
  });
});

describe('PatternLabEngine — acessores usados pelo modo por dígitos', () => {
  it('getTickSeq conta os ticks ao vivo e getPayout lê o payout do contrato', () => {
    const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => 0, seed: 1 });
    e.setPayout('R_100', 'over:1', 0.21);
    e.onTick({ sym: 'R_100', epoch: 1, digit: 3 });
    e.onTick({ sym: 'R_100', epoch: 2, digit: 4 });
    expect(e.getTickSeq('R_100')).toBe(2);
    expect(e.getTickSeq('R_75')).toBe(0);
    expect(e.getHistorySize('R_100')).toBe(2);
    expect(e.getPayout('R_100', 'over:1')).toBe(0.21);
    expect(e.getPayout('R_100', 'under:7')).toBeNull();
  });
});

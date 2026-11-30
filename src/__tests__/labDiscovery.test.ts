import { describe, it, expect } from 'vitest';
import { discover, type DiscoveryInput } from '../app/services/patternLab/discovery';
import { runDiscovery } from '../app/services/patternLab/discoveryRunner';
import { binomialSf, mulberry32 } from '../app/services/patternLab/stats';

const fairDigits = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

function input(over: Partial<DiscoveryInput> = {}): DiscoveryInput {
  return {
    histories: { R_100: fairDigits(5000, 1) },
    keys: ['over:1', 'under:7'],
    minLen: 4, maxLen: 8, maxGales: 2, bhMinOcc: 30, q: 0.05,
    ...over,
  };
}

/** Depois de WWWW (4 dígitos > 1 seguidos em Over 1), o próximo é W com 99% de chance. */
function planted(n: number, seed: number): number[] {
  const r = mulberry32(seed);
  const out: number[] = [];
  let winRun = 0;
  while (out.length < n) {
    let d = Math.floor(r() * 10);
    if (winRun >= 4 && r() < 0.99) d = 2 + Math.floor(r() * 8);
    out.push(d);
    winRun = d >= 2 ? winRun + 1 : 0;
  }
  return out;
}

describe('discover', () => {
  it('RNG justo: quase nenhum candidato em 10 seeds', () => {
    let total = 0;
    for (let s = 1; s <= 10; s++) {
      const histories: Record<string, number[]> = {};
      for (const sym of ['R_100', 'R_75', 'R_50', 'R_25', 'R_10', 'RDBEAR', 'RDBULL']) histories[sym] = fairDigits(5000, s * 31 + sym.length + sym.charCodeAt(2));
      total += discover(input({ histories })).candidates.length;
    }
    expect(total).toBeLessThanOrEqual(2);
  });

  it('RNG justo em contrato de taxa baixa (Over 8, Under 2): p-valor binomial exato não infla candidatos (D15)', () => {
    // com a aproximação normal, Over 8 dava candidatos em ~10 de 60 rodadas
    let rounds = 0;
    for (let s = 1; s <= 30; s++) {
      const r = discover(input({ histories: { R_100: fairDigits(5000, 700 + s) }, keys: ['over:8', 'under:2'] }));
      if (r.candidates.length) rounds++;
    }
    expect(rounds).toBeLessThanOrEqual(2);
  });

  it('p-valor da descoberta é o binomial exato com o p0 teórico', () => {
    const r = discover(input({ histories: { R_100: planted(5000, 3) }, keys: ['over:1'] }));
    const hit = r.candidates.find(c => c.pattern === 'WWWW')!;
    expect(hit.pValue).toBeCloseTo(binomialSf(hit.stats.wins, hit.stats.occurrences, 0.8), 12);
  });

  it('viés plantado: o padrão WWWW em Over 1 é encontrado', () => {
    const r = discover(input({ histories: { R_100: planted(5000, 3) }, keys: ['over:1'] }));
    const hit = r.candidates.find(c => c.sym === 'R_100' && c.key === 'over:1' && c.pattern === 'WWWW');
    expect(hit).toBeTruthy();
    expect(hit!.pValue).toBeLessThan(0.001);
    expect(hit!.stats.occurrences).toBeGreaterThanOrEqual(30);
  });

  it('N conta só padrões com ocorrências ≥ bhMinOcc (por sym × contrato × padrão)', () => {
    const a = discover(input({ bhMinOcc: 30 }));
    const b = discover(input({ bhMinOcc: 200 }));
    expect(a.N).toBeGreaterThan(b.N);
    expect(a.N).toBeLessThanOrEqual(2 * (16 + 32 + 64 + 128 + 256));
  });

  it('p-valor usa o p0 teórico, não a taxa medida (D15)', () => {
    const r = discover(input({ histories: { R_100: planted(5000, 3) }, keys: ['over:1'] }));
    const hit = r.candidates.find(c => c.pattern === 'WWWW')!;
    // com p0 teórico 0,8 e acerto ~0,99 em n ≥ 30 o z passa de 4
    expect(hit.stats.rawAccuracy).toBeGreaterThan(0.9);
  });

  it('histórico curto (< 500) é pulado', () => {
    const r = discover(input({ histories: { R_100: fairDigits(400, 1) } }));
    expect(r.N).toBe(0);
    expect(r.candidates).toEqual([]);
  });

  it('sem contratos ou sem históricos devolve vazio', () => {
    expect(discover(input({ keys: [] }))).toEqual({ N: 0, candidates: [] });
    expect(discover(input({ histories: {} }))).toEqual({ N: 0, candidates: [] });
  });

  it('é determinístico e ordena por p-valor crescente', () => {
    const inp = input({ histories: { R_100: planted(5000, 3) }, keys: ['over:1'] });
    const a = discover(inp), b = discover(inp);
    expect(a).toEqual(b);
    const ps = a.candidates.map(c => c.pValue);
    expect([...ps].sort((x, y) => x - y)).toEqual(ps);
  });
});

describe('runDiscovery (sem Worker)', () => {
  it('fallback síncrono dá o mesmo resultado de discover', async () => {
    const inp = input({ histories: { R_100: planted(5000, 3) }, keys: ['over:1'] });
    const r = await runDiscovery(inp);
    expect(r).toEqual(discover(inp));
  });

  it('descarta a rodada quando a anterior ainda está ocupada', async () => {
    const inp = input({ histories: { R_100: planted(5000, 3) }, keys: ['over:1'] });
    const first = runDiscovery(inp);
    const second = runDiscovery(inp);
    expect(await second).toBeNull();
    expect(await first).not.toBeNull();
    expect(await runDiscovery(inp)).not.toBeNull();
  });
});

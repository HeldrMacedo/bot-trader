import { describe, it, expect } from 'vitest';
import { PatternLabEngine, type DiscoveryRunner } from '../app/services/patternLab/PatternLabEngine';
import type { DiscoveryInput } from '../app/services/patternLab/discovery';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { mulberry32 } from '../app/services/patternLab/stats';
import { DEFAULT_LAB_CONFIG } from '../app/services/patternLab/types';

// Dívida 45: o runner da descoberta (worker) entra por injeção (GOLDEN_PRINCIPLES nº 2).

function make(discovery?: DiscoveryRunner) {
  const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => 0, seed: 1, discovery });
  const r = mulberry32(3);
  e.seed('R_100', Array.from({ length: 1500 }, (_, i) => ({ sym: 'R_100', epoch: i + 1, digit: Math.floor(r() * 10) })));
  return e;
}

describe('engine — runner da descoberta injetado (dívida 45)', () => {
  it('GERAR AGORA usa o runner injetado (rodada manual) e a tela mostra o estado do worker dele', async () => {
    const calls: { input: DiscoveryInput; auto?: boolean }[] = [];
    const e = make({
      run: async (input, opts) => { calls.push({ input, auto: opts?.auto }); return { N: 42, candidates: [] }; },
      workerBroken: () => true,
    });
    await e.generateNow();
    expect(calls).toHaveLength(1);
    expect(calls[0].auto).toBeFalsy();
    expect(Object.keys(calls[0].input.histories)).toEqual(['R_100']);
    const g = e.getView().generated;
    expect(g.round?.N).toBe(42);
    expect(g.workerBroken).toBe(true);
  });

  it('sem runner injetado a descoberta roda na própria thread', async () => {
    const e = make();
    await e.generateNow();
    expect(e.getView().generated.round?.N).toBeGreaterThan(0);
    expect(e.getView().generated.workerBroken).toBe(false);
  });
});

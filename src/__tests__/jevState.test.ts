import { describe, it, expect } from 'vitest';
import { buildJevState, estimateTokens, JEV_BUCKETS, type AiSnapshot } from '@/app/services/ai/shared/jevState';
import { JEV_QUESTIONS_V1 } from '@/app/services/ai/shared/jevQuestions';

const base: AiSnapshot = {
  symbol: '1HZ100V', displayName: 'Volatility 100 (1s)', kind: 'differ', barrier: 7,
  opportunityScore: 80, virtualLossCount: 3, virtualLossTrigger: 3,
  digitFreqDeviation: 0.1, crossMarketSync: 20,
  recentVirtualAccuracy: 0.5, sessionVirtualAccuracy: 0.6,
  sessionDrawdown: 0.05, consecutiveLosses: 0, candidate: 'single', isPaper: false,
};
const eps = 1e-6;
const st = (o: Partial<AiSnapshot>) => buildJevState({ ...base, ...o });

describe('buildJevState', () => {
  it('gera o exemplo da arquitetura', () => {
    expect(buildJevState(base)).toEqual({
      market: 'Volatility 100 (1s)',
      contract: 'DIFFER contra o dígito 7',
      opportunity: 'alta',
      virtual_loss: 'gatilho atingido agora, 3 de 3 perdas virtuais',
      recent_digits_pattern: 'dígito 7 apareceu acima do esperado nos últimos 20 ticks',
      cross_market_sync: 'fraca',
      recent_virtual_accuracy: 'abaixo da média da sessão',
      session_drawdown: 'moderado',
      consecutive_losses: 'nenhuma',
      candidate_entry: 'simples',
    });
  });

  const edges: Array<[string, keyof AiSnapshot, number, string[]]> = [
    ['opportunity', 'opportunityScore', 40, ['baixa', 'média']],
    ['opportunity', 'opportunityScore', 70, ['média', 'alta']],
    ['cross_market_sync', 'crossMarketSync', 34, ['fraca', 'moderada']],
    ['cross_market_sync', 'crossMarketSync', 67, ['moderada', 'forte']],
    ['session_drawdown', 'sessionDrawdown', 0.02, ['nenhum', 'leve']],
    ['session_drawdown', 'sessionDrawdown', 0.05, ['leve', 'moderado']],
    ['session_drawdown', 'sessionDrawdown', 0.1, ['moderado', 'severo']],
    ['recent_digits_pattern', 'digitFreqDeviation', -0.05, ['abaixo', 'dentro']],
    ['recent_digits_pattern', 'digitFreqDeviation', 0.05, ['dentro', 'acima']],
  ];
  it.each(edges)('fronteira %s @ %s', (field, key, limit, [below, atOrAbove]) => {
    const get = (v: number) => (buildJevState({ ...base, [key]: v }) as unknown as Record<string, string>)[field];
    const delta = limit === 0 ? eps : Math.abs(limit) * 1e-6;
    if (key === 'digitFreqDeviation' && limit < 0) {
      expect(get(limit - delta)).toContain(below);
      expect(get(limit)).toContain(atOrAbove);
      expect(get(limit + delta)).toContain(atOrAbove);
      return;
    }
    expect(get(limit - delta)).toContain(below);
    expect(get(limit)).toContain(atOrAbove);
    expect(get(limit + delta)).toContain(atOrAbove);
  });

  it('precisão vs média da sessão (±0.05)', () => {
    const f = (r: number) => st({ recentVirtualAccuracy: r, sessionVirtualAccuracy: 0.6 }).recent_virtual_accuracy;
    expect(f(0.55 - eps)).toBe('abaixo da média da sessão');
    expect(f(0.55)).toBe('na média da sessão');
    expect(f(0.65)).toBe('acima da média da sessão');
    expect(f(0.65 - eps)).toBe('na média da sessão');
  });

  it('perdas consecutivas', () => {
    expect(st({ consecutiveLosses: 0 }).consecutive_losses).toBe('nenhuma');
    expect(st({ consecutiveLosses: 1 }).consecutive_losses).toBe('uma');
    expect(st({ consecutiveLosses: 2 }).consecutive_losses).toBe('duas');
    expect(st({ consecutiveLosses: 3 }).consecutive_losses).toBe('três ou mais');
    expect(st({ consecutiveLosses: 9 }).consecutive_losses).toBe('três ou mais');
  });

  it('perda virtual: gatilho não atingido', () => {
    expect(st({ virtualLossCount: 1, virtualLossTrigger: 3 }).virtual_loss).toBe('gatilho não atingido, 1 de 3 perdas virtuais');
  });

  it('contratos e candidato', () => {
    expect(st({ kind: 'over', barrier: 2 }).contract).toBe('OVER com barreira 2');
    expect(st({ kind: 'under', barrier: 6 }).contract).toBe('UNDER com barreira 6');
    expect(st({ kind: 'combo', barrier: 4 }).contract).toBe('COMBO (OVER e UNDER) com barreira 4');
    expect(st({ candidate: 'combo' }).candidate_entry).toBe('combo');
  });

  it('dígito alvo no padrão só para differ; demais usam o barrier', () => {
    expect(st({ kind: 'over', barrier: 2 }).recent_digits_pattern).toContain('dígito 2');
  });

  it('paper e real geram o mesmo state, sem isPaper', () => {
    const a = buildJevState({ ...base, isPaper: true });
    const b = buildJevState({ ...base, isPaper: false });
    expect(a).toEqual(b);
    expect(JSON.stringify(a).toLowerCase()).not.toContain('paper');
  });

  it('sem números crus além de contagens VL, dígito/barreira e nome do mercado', () => {
    const s = buildJevState({ ...base, opportunityScore: 83.456, crossMarketSync: 41.234, sessionDrawdown: 0.0733, digitFreqDeviation: 0.1234, recentVirtualAccuracy: 0.4321 });
    const { market, contract, virtual_loss, recent_digits_pattern, ...rest } = s as unknown as Record<string, string>;
    expect(Object.values(rest).join(' ')).not.toMatch(/\d/);
    expect(contract.replace(/\d/, '')).not.toMatch(/\d/);
    expect(recent_digits_pattern.replace(/dígito \d/, '').replace(/20 ticks/, '')).not.toMatch(/\d/);
    expect(virtual_loss.replace(/\d de \d/, '')).not.toMatch(/\d/);
  });

  it('buckets customizáveis', () => {
    const custom = { ...JEV_BUCKETS, opportunity: [{ below: 99, label: 'x' }, { below: Infinity, label: 'y' }] };
    expect(buildJevState(base, custom).opportunity).toBe('x');
  });

  it('pior caso ≤ 350 tokens (state + perguntas)', () => {
    const worst: AiSnapshot = {
      ...base, displayName: 'Volatility 100 (1s) Index', kind: 'combo', virtualLossCount: 12, virtualLossTrigger: 12,
      consecutiveLosses: 10, sessionDrawdown: 0.9, candidate: 'combo', digitFreqDeviation: -0.5,
      recentVirtualAccuracy: 0.1, sessionVirtualAccuracy: 0.9, crossMarketSync: 50, opportunityScore: 50,
    };
    expect(estimateTokens(buildJevState(worst), JEV_QUESTIONS_V1)).toBeLessThanOrEqual(350);
  });

  it('estimateTokens = ceil(chars/4)', () => {
    expect(estimateTokens('abcde')).toBe(Math.ceil(JSON.stringify('abcde').length / 4));
  });
});

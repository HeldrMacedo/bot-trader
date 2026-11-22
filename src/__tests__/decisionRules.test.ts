import { describe, it, expect } from 'vitest';
import { BearBot2AiConfigSchema } from '../app/services/ai/shared/aiConfig.schema';
import {
  decidePreTrade,
  fallbackDecision,
  type JevPreTradeAnswers,
} from '../app/services/ai/shared/decisionRules';

const cfg = (o: Record<string, unknown> = {}) => BearBot2AiConfigSchema.parse(o);

const answers = (o: Partial<{ approve: number; probs: number[]; mode: string; fits: number }> = {}): JevPreTradeAnswers => ({
  approve_entry: { noul: o.approve ?? 0.9 },
  market_risk: {
    score: 1,
    probabilities: Object.fromEntries(
      (o.probs ?? [0.5, 0.3, 0.1, 0.05, 0.05]).map((p, i) => [String(i), p]),
    ),
    confidence: 0.9,
  },
  recommended_mode: {
    choice: o.mode ?? 'combo',
    probabilities: { single: 0.2, combo: 0.7, skip: 0.1 },
    confidence: 0.8,
  },
  any_mode_fits: { noul: o.fits ?? 0.8 },
});

describe('decidePreTrade', () => {
  it('aprova quando approve >= min e risco acima do máximo < 0.5', () => {
    const d = decidePreTrade(answers(), cfg()); // max=2 -> índices 2,3,4 (níveis 3..5) = 0.2
    expect(d.action).toBe('approve');
    expect(d.fallbackApplied).toBe(false);
    expect(d.approveEntry).toBe(0.9);
    expect(d.riskAboveMax).toBeCloseTo(0.2);
  });

  it('aprova no limite exato (0.75 com 0.75)', () => {
    expect(decidePreTrade(answers({ approve: 0.75 }), cfg()).action).toBe('approve');
    expect(decidePreTrade(answers({ approve: 0.7 + 0.05 }), cfg()).action).toBe('approve');
  });

  it('tolera ruído de ponto flutuante no limiar e veta abaixo dele', () => {
    expect(decidePreTrade(answers({ approve: 0.75 - 1e-12 }), cfg()).action).toBe('approve');
    expect(decidePreTrade(answers({ approve: 0.74 }), cfg()).action).toBe('veto');
  });

  it('fail-closed: noul ausente/NaN veta por low_approval', () => {
    const a = answers();
    const d1 = decidePreTrade({ ...a, approve_entry: { noul: undefined as unknown as number } }, cfg());
    expect(d1.action).toBe('veto');
    expect(d1.reason).toContain('low_approval');
    const d2 = decidePreTrade({ ...a, approve_entry: { noul: NaN } }, cfg());
    expect(d2.action).toBe('veto');
  });

  it('chaves ausentes em probabilities contam 0; array ou não-objeto veta', () => {
    const a = answers();
    const sparse = { ...a, market_risk: { ...a.market_risk, probabilities: { '0': 0.6, '2': 0.1 } } };
    expect(decidePreTrade(sparse, cfg()).riskAboveMax).toBeCloseTo(0.1);
    for (const bad of [[0.1, 0.2, 0.3, 0.2, 0.2], 'x', null]) {
      const d = decidePreTrade(
        { ...a, market_risk: { ...a.market_risk, probabilities: bad as never } },
        cfg(),
      );
      expect(d.action).toBe('veto');
      expect(d.reason).toContain('high_risk');
    }
  });

  it('fail-closed: probabilities ausentes/NaN veta por high_risk', () => {
    const a = answers();
    const d1 = decidePreTrade(
      { ...a, market_risk: { score: 1, confidence: 1 } as unknown as JevPreTradeAnswers['market_risk'] },
      cfg(),
    );
    expect(d1.action).toBe('veto');
    expect(d1.reason).toContain('high_risk');
    const d2 = decidePreTrade(answers({ probs: [0.5, NaN, 0, 0, 0] }), cfg());
    expect(d2.action).toBe('veto');
    expect(d2.reason).toContain('high_risk');
  });

  it('veta por aprovação baixa', () => {
    const d = decidePreTrade(answers({ approve: 0.6 }), cfg());
    expect(d.action).toBe('veto');
    expect(d.reason).toBe('low_approval');
  });

  it('veta por risco alto', () => {
    const d = decidePreTrade(answers({ probs: [0.1, 0.1, 0.2, 0.3, 0.3] }), cfg());
    expect(d.action).toBe('veto');
    expect(d.reason).toBe('high_risk');
    expect(d.riskAboveMax).toBeCloseTo(0.8);
  });

  it('risco exatamente 0.5 veta (estritamente < 0.5)', () => {
    const d = decidePreTrade(answers({ probs: [0.25, 0.25, 0, 0.25, 0.25] }), cfg());
    expect(d.action).toBe('veto');
  });

  it('veta quando ambas as condições falham', () => {
    const d = decidePreTrade(answers({ approve: 0.1, probs: [0, 0, 0, 0.5, 0.5] }), cfg());
    expect(d.action).toBe('veto');
    expect(d.reason).toContain('low_approval');
    expect(d.reason).toContain('high_risk');
  });

  it('respeita maxRiskScore configurado', () => {
    const probs = [0.1, 0.1, 0.1, 0.3, 0.4];
    expect(decidePreTrade(answers({ probs }), cfg({ maxRiskScore: 2 })).action).toBe('veto');
    expect(decidePreTrade(answers({ probs }), cfg({ maxRiskScore: 4 })).action).toBe('approve');
    expect(decidePreTrade(answers({ probs }), cfg({ maxRiskScore: 5 })).action).toBe('approve');
  });

  it('índice i = nível i+1: max=2 soma índices 2,3,4; max=1 soma 1..4; max=5 é 0', () => {
    const probs = [0.1, 0.2, 0.3, 0.15, 0.25];
    expect(decidePreTrade(answers({ probs }), cfg({ maxRiskScore: 2 })).riskAboveMax).toBeCloseTo(0.7);
    expect(decidePreTrade(answers({ probs }), cfg({ maxRiskScore: 1 })).riskAboveMax).toBeCloseTo(0.9);
    expect(decidePreTrade(answers({ probs }), cfg({ maxRiskScore: 5 })).riskAboveMax).toBe(0);
  });

  it('recommendedMode ignorado (null) se allowComboRouting=false', () => {
    const d = decidePreTrade(answers(), cfg({ allowComboRouting: false }));
    expect(d.recommendedMode).toBeNull();
  });

  it('recommendedMode ignorado se any_mode_fits < 0.3', () => {
    const d = decidePreTrade(answers({ fits: 0.29 }), cfg({ allowComboRouting: true }));
    expect(d.recommendedMode).toBeNull();
  });

  it('recommendedMode repassado se permitido e any_mode_fits >= 0.3', () => {
    const d = decidePreTrade(answers({ fits: 0.3 }), cfg({ allowComboRouting: true }));
    expect(d.recommendedMode).toBe('combo');
  });
});

describe('fallbackDecision', () => {
  it('fallback_local aprova', () => {
    const d = fallbackDecision(cfg({ fallbackPolicy: 'fallback_local' }), 'timeout');
    expect(d).toMatchObject({ action: 'approve', fallbackApplied: true, reason: 'timeout' });
  });
  it('skip_entry veta', () => {
    const d = fallbackDecision(cfg({ fallbackPolicy: 'skip_entry' }), 'circuit_open');
    expect(d).toMatchObject({ action: 'veto', fallbackApplied: true, reason: 'circuit_open' });
  });
});

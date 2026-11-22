import { describe, it, expect } from 'vitest';
import { JEV_QUESTIONS_V1, QUESTIONS_VERSION } from '@/app/services/ai/shared/jevQuestions';

describe('JEV_QUESTIONS_V1', () => {
  it('versão v1', () => expect(QUESTIONS_VERSION).toBe('v1'));
  it('approve_entry e any_mode_fits são noul', () => {
    expect(JEV_QUESTIONS_V1.approve_entry.type).toBe('noul');
    expect(JEV_QUESTIONS_V1.any_mode_fits.type).toBe('noul');
    expect(JEV_QUESTIONS_V1.approve_entry.instructions.length).toBeGreaterThan(20);
  });
  it('market_risk é score com 5 níveis', () => {
    const q = JEV_QUESTIONS_V1.market_risk;
    expect(q.type).toBe('score');
    expect(q.criteria).toHaveLength(5);
    q.criteria.forEach((c) => expect(c.length).toBeLessThanOrEqual(255));
  });
  it('recommended_mode é choice single/combo/skip', () => {
    const q = JEV_QUESTIONS_V1.recommended_mode;
    expect(q.type).toBe('choice');
    expect(Object.keys(q.criteria).sort()).toEqual(['combo', 'single', 'skip']);
    Object.values(q.criteria).forEach((c) => expect(c.length).toBeLessThanOrEqual(255));
  });
  it('objeto profundamente congelado', () => {
    expect(Object.isFrozen(JEV_QUESTIONS_V1)).toBe(true);
    expect(Object.isFrozen(JEV_QUESTIONS_V1.approve_entry)).toBe(true);
    expect(Object.isFrozen(JEV_QUESTIONS_V1.market_risk.criteria)).toBe(true);
    expect(Object.isFrozen(JEV_QUESTIONS_V1.recommended_mode.criteria)).toBe(true);
  });
});

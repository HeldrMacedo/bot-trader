import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { BearBot2AiConfigSchema } from '../app/services/ai/shared/aiConfig.schema';

describe('BearBot2AiConfigSchema', () => {
  it('zod instalado', () => {
    expect(z.object({}).parse({})).toEqual({});
  });

  it('parse({}) devolve config padrão completa', () => {
    const c = BearBot2AiConfigSchema.parse({});
    expect(c.mode).toBe('normal');
    expect(c.accessSource).toBe('system_credits');
    expect(c.onZeroCredits).toBe('fallback_normal');
    expect(c.lowCreditsAlertThreshold).toBe(50);
    expect(c.jevEnabled).toBe(true);
    expect(c.llmEnabled).toBe(true);
    expect(c.llmProvider).toBe('gemini');
    expect(c.jevModelVersion).toBe('jev-1.14.0');
    expect(c.preTradeGateEnabled).toBe(true);
    expect(c.minApprovalProbability).toBe(0.75);
    expect(c.maxRiskScore).toBe(2);
    expect(c.allowComboRouting).toBe(false);
    expect(c.marketRadarIntervalSec).toBe(15);
    expect(c.marketRadarAction).toBe('highlight_only');
    expect(c.postLossTriageEnabled).toBe(true);
    expect(c.postLossTriggerCount).toBe(1);
    expect(c.postLossRegimeAction).toBe('cooldown');
    expect(c.postLossCooldownSec).toBe(60);
    expect(c.dynamicDigitAssistEnabled).toBe(false);
    expect(c.reportTrigger).toBe('on_session_end');
    expect(c.reportEveryNTrades).toBe(20);
    expect(c.calibrationMode).toBe('suggest');
    expect(c.calibrationMaxDeltaPct).toBe(15);
    expect(c.calibrationIntervalTrades).toBe(15);
    expect(c.explainOnVetoOrLoss).toBe(false);
    expect(c.jevTimeoutMs).toBe(400);
    expect(c.fallbackPolicy).toBe('fallback_local');
    expect(c.maxConsecutiveApiErrors).toBe(3);
    expect(c.maxJevCallsPerSession).toBe(500);
    expect(c.maxLlmCallsPerSession).toBe(20);
    expect(c.persistAiMetadata).toBe(true);
    expect(c.trackVetoedOutcomes).toBe(true);
  });

  it('aceita minApprovalProbability válidos (múltiplos de 0.05)', () => {
    for (const v of [0.5, 0.55, 0.7, 0.75, 0.95]) {
      expect(BearBot2AiConfigSchema.safeParse({ minApprovalProbability: v }).success).toBe(true);
    }
  });

  it('rejeita minApprovalProbability fora de 0.50-0.95 ou passo != 0.05', () => {
    for (const v of [0.45, 0.96, 1, 0.77, 0.51, 0.725]) {
      expect(BearBot2AiConfigSchema.safeParse({ minApprovalProbability: v }).success).toBe(false);
    }
  });

  it('rejeita jevTimeoutMs fora de 200-1000', () => {
    expect(BearBot2AiConfigSchema.safeParse({ jevTimeoutMs: 199 }).success).toBe(false);
    expect(BearBot2AiConfigSchema.safeParse({ jevTimeoutMs: 1001 }).success).toBe(false);
    expect(BearBot2AiConfigSchema.safeParse({ jevTimeoutMs: 200 }).success).toBe(true);
    expect(BearBot2AiConfigSchema.safeParse({ jevTimeoutMs: 1000 }).success).toBe(true);
  });

  it('rejeita jevModelVersion jev-latest / jev-preview', () => {
    for (const v of ['jev-latest', 'jev-preview', 'jev-latest-2', 'jev-preview-1']) {
      expect(BearBot2AiConfigSchema.safeParse({ jevModelVersion: v }).success).toBe(false);
    }
    expect(BearBot2AiConfigSchema.safeParse({ jevModelVersion: 'jev-1.13.0' }).success).toBe(true);
  });

  it('valida enums e faixas restantes', () => {
    const bad = (o: object) => BearBot2AiConfigSchema.safeParse(o).success;
    expect(bad({ mode: 'turbo' })).toBe(false);
    expect(bad({ mode: 'shadow' })).toBe(true);
    expect(bad({ mode: 'active' })).toBe(true);
    expect(bad({ accessSource: 'own_api_key' })).toBe(true);
    expect(bad({ fallbackPolicy: 'skip_entry' })).toBe(true);
    expect(bad({ fallbackPolicy: 'x' })).toBe(false);
    expect(bad({ maxRiskScore: 0 })).toBe(false);
    expect(bad({ maxRiskScore: 6 })).toBe(false);
    expect(bad({ maxConsecutiveApiErrors: 1 })).toBe(false);
    expect(bad({ maxConsecutiveApiErrors: 11 })).toBe(false);
    expect(bad({ postLossTriggerCount: 0 })).toBe(false);
    expect(bad({ postLossTriggerCount: 6 })).toBe(false);
    expect(bad({ marketRadarIntervalSec: 25 })).toBe(false);
    expect(bad({ marketRadarIntervalSec: 0 })).toBe(true);
    expect(bad({ reportEveryNTrades: 9 })).toBe(false);
    expect(bad({ reportEveryNTrades: 101 })).toBe(false);
    expect(bad({ maxJevCallsPerSession: -1 })).toBe(false);
    expect(bad({ maxLlmCallsPerSession: 1.5 })).toBe(false);
  });
});

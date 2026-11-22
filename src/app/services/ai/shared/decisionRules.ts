// Regras de decisão pré-trade (puro: só tipos do módulo shared).
import type { BearBot2AiConfig } from './aiConfig.schema';

export interface JevNoulAnswer { type?: 'noul'; noul: number }
export interface JevScoreAnswer {
  type?: 'score';
  /** nível esperado (fracionário) */
  score: number;
  /** chave = nível "0".."4" (string); nível i = escala de config i+1 */
  probabilities: Record<string, number>;
  legend?: Record<string, string>;
  confidence: number;
}
export interface JevChoiceAnswer {
  type?: 'choice';
  choice: string;
  probabilities: Record<string, number>;
  confidence: number;
}

export interface JevPreTradeAnswers {
  approve_entry: JevNoulAnswer;
  market_risk: JevScoreAnswer;
  recommended_mode: JevChoiceAnswer;
  any_mode_fits: JevNoulAnswer;
}

export type RecommendedMode = 'single' | 'combo' | 'skip';

export interface PreTradeDecision {
  action: 'approve' | 'veto';
  approveEntry?: number;
  riskAboveMax?: number;
  recommendedMode?: RecommendedMode | null;
  fallbackApplied: boolean;
  reason?: string;
}

const MAX_RISK_LEVEL_INDEX = 4;
const EPSILON = 1e-9;
const RISK_VETO_THRESHOLD = 0.5;
const ANY_MODE_FITS_MIN = 0.3;

type RulesConfig = Pick<
  BearBot2AiConfig,
  'minApprovalProbability' | 'maxRiskScore' | 'allowComboRouting' | 'fallbackPolicy'
>;

export function decidePreTrade(
  answers: JevPreTradeAnswers,
  config: RulesConfig,
): PreTradeDecision {
  const approveEntry = answers.approve_entry.noul;
  const probs = answers.market_risk?.probabilities;
  const validProbs =
    probs !== null && typeof probs === 'object' && !Array.isArray(probs) &&
    Object.values(probs).every((p) => Number.isFinite(p));
  let riskAboveMax = NaN; // fail-closed se ausente/inválido
  if (validProbs) {
    riskAboveMax = 0;
    // nível i = nível de config i+1 > max  <=>  i >= maxRiskScore
    for (let i = config.maxRiskScore; i <= MAX_RISK_LEVEL_INDEX; i++) {
      riskAboveMax += (probs as Record<string, number>)[String(i)] ?? 0;
    }
  }

  const failures: string[] = [];
  // fail-closed: valor ausente/NaN também veta
  if (!(approveEntry + EPSILON >= config.minApprovalProbability)) failures.push('low_approval');
  if (!(riskAboveMax < RISK_VETO_THRESHOLD)) failures.push('high_risk');

  const choice = answers.recommended_mode.choice;
  const modeUsable =
    config.allowComboRouting &&
    answers.any_mode_fits.noul >= ANY_MODE_FITS_MIN - EPSILON &&
    (choice === 'single' || choice === 'combo' || choice === 'skip');
  const recommendedMode = modeUsable ? (choice as RecommendedMode) : null;

  const base = { approveEntry, riskAboveMax, recommendedMode, fallbackApplied: false };
  return failures.length === 0
    ? { action: 'approve', ...base }
    : { action: 'veto', ...base, reason: failures.join('+') };
}

export function fallbackDecision(
  config: Pick<BearBot2AiConfig, 'fallbackPolicy'>,
  reason: string,
): PreTradeDecision {
  return {
    action: config.fallbackPolicy === 'fallback_local' ? 'approve' : 'veto',
    fallbackApplied: true,
    reason,
  };
}

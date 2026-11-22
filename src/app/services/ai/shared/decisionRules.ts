// Regras de decisão pré-trade (puro: só tipos do módulo shared).
import type { BearBot2AiConfig } from './aiConfig.schema';

export interface JevNoulAnswer { noul: number }
export interface JevScoreAnswer {
  score: number;
  /** índice i = nível de risco i+1 (1 Muito Baixo … 5 Sem filtro) */
  probabilities: number[];
  legend?: unknown;
  confidence: number;
}
export interface JevChoiceAnswer {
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
  const riskAboveMax = !Array.isArray(probs) || probs.some((p) => !Number.isFinite(p))
    ? NaN
    : probs.reduce(
    (sum, p, i) => (i >= config.maxRiskScore ? sum + p : sum), // nível i+1 > max
    0,
  );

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

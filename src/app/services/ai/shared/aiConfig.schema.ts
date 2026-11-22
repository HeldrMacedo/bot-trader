// Schema da configuração de IA do BearBot2 (puro: só importa zod).
// Estrutura FLAT (a spec aninha em billing/providers/jev/llm/safety/telemetry;
// os nomes dos campos foram mantidos, apenas sem o aninhamento).
import { z } from 'zod';

export const AiExecutionModeSchema = z.enum(['normal', 'shadow', 'active']);
export const AiAccessSourceSchema = z.enum(['system_credits', 'own_api_key']);
export const AiLlmProviderSchema = z.enum(['gemini', 'openai', 'anthropic', 'deepseek']);
export const ZeroCreditsPolicySchema = z.enum(['fallback_normal', 'pause_session']);
export const JevFallbackPolicySchema = z.enum(['fallback_local', 'skip_entry']);
export const MarketRadarActionSchema = z.enum(['highlight_only', 'block_hostile', 'auto_switch_leader']);
export const PostLossAiActionSchema = z.enum(['alert_only', 'cooldown', 'pause_session']);
export const LlmReportTriggerSchema = z.enum(['manual', 'on_session_end', 'every_n_trades', 'both']);
export const LlmCalibrationModeSchema = z.enum(['off', 'suggest', 'auto_bounded']);
export const JevScanIntervalSecSchema = z.union([
  z.literal(0), z.literal(10), z.literal(15), z.literal(20), z.literal(30),
]);

/** Múltiplo de 0.05 com tolerância de ponto flutuante. */
const isStep005 = (v: number) => {
  const n = v / 0.05;
  return Math.abs(n - Math.round(n)) < 1e-6;
};

export const BearBot2AiConfigSchema = z.object({
  // Bloco 1
  mode: AiExecutionModeSchema.default('normal'),
  jevEnabled: z.boolean().default(true),
  llmEnabled: z.boolean().default(true),
  llmProvider: AiLlmProviderSchema.default('gemini'),
  jevModelVersion: z
    .string()
    .refine((v) => !/^jev-(latest|preview)/.test(v), 'jev-latest/jev-preview são proibidos')
    .default('jev-1.14.0'),
  // Bloco 2
  accessSource: AiAccessSourceSchema.default('system_credits'),
  onZeroCredits: ZeroCreditsPolicySchema.default('fallback_normal'),
  lowCreditsAlertThreshold: z.number().int().min(0).default(50),
  // Bloco 3
  preTradeGateEnabled: z.boolean().default(true),
  minApprovalProbability: z
    .number()
    .min(0.5)
    .max(0.95)
    .refine(isStep005, 'passo deve ser 0.05')
    .default(0.75),
  maxRiskScore: z.number().int().min(1).max(5).default(2),
  allowComboRouting: z.boolean().default(false),
  marketRadarIntervalSec: JevScanIntervalSecSchema.default(15),
  marketRadarAction: MarketRadarActionSchema.default('highlight_only'),
  postLossTriageEnabled: z.boolean().default(true),
  postLossTriggerCount: z.number().int().min(1).max(5).default(1),
  postLossRegimeAction: PostLossAiActionSchema.default('cooldown'),
  postLossCooldownSec: z.number().int().min(30).max(120).default(60),
  dynamicDigitAssistEnabled: z.boolean().default(false),
  // Bloco 4
  reportTrigger: LlmReportTriggerSchema.default('on_session_end'),
  reportEveryNTrades: z.number().int().min(10).max(100).default(20),
  calibrationMode: LlmCalibrationModeSchema.default('suggest'),
  calibrationMaxDeltaPct: z.number().min(0).max(100).default(15),
  calibrationIntervalTrades: z.number().int().min(1).default(15),
  explainOnVetoOrLoss: z.boolean().default(false),
  // Bloco 5
  jevTimeoutMs: z.number().int().min(200).max(1000).default(400),
  fallbackPolicy: JevFallbackPolicySchema.default('fallback_local'),
  maxConsecutiveApiErrors: z.number().int().min(2).max(10).default(3),
  maxJevCallsPerSession: z.number().int().min(0).default(500),
  maxLlmCallsPerSession: z.number().int().min(0).default(20),
  // Bloco 6
  persistAiMetadata: z.boolean().default(true),
  trackVetoedOutcomes: z.boolean().default(true),
});

export type BearBot2AiConfig = z.infer<typeof BearBot2AiConfigSchema>;
export type AiExecutionMode = z.infer<typeof AiExecutionModeSchema>;
export type AiAccessSource = z.infer<typeof AiAccessSourceSchema>;
export type AiLlmProvider = z.infer<typeof AiLlmProviderSchema>;
export type ZeroCreditsPolicy = z.infer<typeof ZeroCreditsPolicySchema>;
export type JevFallbackPolicy = z.infer<typeof JevFallbackPolicySchema>;
export type MarketRadarAction = z.infer<typeof MarketRadarActionSchema>;
export type PostLossAiAction = z.infer<typeof PostLossAiActionSchema>;
export type LlmReportTrigger = z.infer<typeof LlmReportTriggerSchema>;
export type LlmCalibrationMode = z.infer<typeof LlmCalibrationModeSchema>;
export type JevScanIntervalSec = z.infer<typeof JevScanIntervalSecSchema>;

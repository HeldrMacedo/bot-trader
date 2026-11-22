// Carrega a config de IA do usuário (UserAiSettings). O servidor é a autoridade: nunca usar config
// enviada pelo cliente. Sem linha ou config inválida -> padrões. Erro de banco propaga (quem chama decide).
import { BearBot2AiConfigSchema, type BearBot2AiConfig } from '@/app/services/ai/shared/aiConfig.schema';

export async function loadAiConfig(prisma: any, userId: number): Promise<BearBot2AiConfig> {
  const row = await prisma.userAiSettings.findUnique({ where: { userId } });
  const parsed = BearBot2AiConfigSchema.safeParse(row?.config ?? {});
  return parsed.success ? parsed.data : BearBot2AiConfigSchema.parse({});
}

export const defaultAiConfig = (): BearBot2AiConfig => BearBot2AiConfigSchema.parse({});

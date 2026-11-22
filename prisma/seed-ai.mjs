// Seed idempotente da fundação de IA: preços (AiPricing) e Module `bear-bot-ai`.
// Uso: npm run db:seed:ai
import { fileURLToPath } from 'node:url';

export const AI_PRICING = {
  jev_pre_trade: 1000,
  jev_market_scan: 1000,
  jev_post_loss: 1000,
  jev_digit_assist: 1000,
  llm_explain: 5000,
  llm_report: 10000,
  llm_calibrate: 10000,
  llm_text_to_config: 10000,
};

// Module é identificado por `name` (unique), como os demais módulos.
export const AI_MODULE_NAME = 'bear-bot-ai';

export async function seedAi(prisma) {
  for (const [feature, priceMilli] of Object.entries(AI_PRICING)) {
    await prisma.aiPricing.upsert({
      where: { feature },
      update: { priceMilli },
      create: { feature, priceMilli },
    });
  }
  await prisma.module.upsert({
    where: { name: AI_MODULE_NAME },
    update: {},
    create: { name: AI_MODULE_NAME, description: 'Camada de IA híbrida do Bear Bot Ultra 2.0', isActive: true },
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    await seedAi(prisma);
    console.log('seed-ai ok');
  } finally {
    await prisma.$disconnect();
  }
}

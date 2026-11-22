import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error módulo ESM JS sem tipos
import { AI_PRICING, AI_MODULE_NAME } from '../../prisma/seed-ai.mjs';

const root = join(__dirname, '..', '..');
const schema = readFileSync(join(root, 'prisma/schema.prisma'), 'utf8');

function modelBlock(name: string): string {
  const m = schema.match(new RegExp(`model ${name} \\{([\\s\\S]*?)\\n\\}`));
  if (!m) throw new Error(`model ${name} ausente`);
  return m[1];
}

const MODELS = ['UserAiSettings', 'UserAiCredential', 'UserCreditBalance', 'CreditLedger', 'AiPricing', 'AiSession', 'AiDecisionLog'];
const TABLES = MODELS;

describe('prisma schema IA híbrida', () => {
  it.each(MODELS)('modelo %s existe', (m) => {
    expect(() => modelBlock(m)).not.toThrow();
  });

  it('colunas de milicréditos são BigInt (nunca Float)', () => {
    expect(modelBlock('UserCreditBalance')).toMatch(/balanceMilli\s+BigInt/);
    expect(modelBlock('CreditLedger')).toMatch(/deltaMilli\s+BigInt/);
    expect(modelBlock('CreditLedger')).toMatch(/balanceAfterMilli\s+BigInt/);
    expect(modelBlock('AiSession')).toMatch(/spentMilli\s+BigInt/);
  });

  it('UserAiCredential tem unique (userId, provider)', () => {
    expect(modelBlock('UserAiCredential')).toContain('@@unique([userId, provider])');
  });

  it('CreditOrder (Fase 4) não foi adicionado', () => {
    expect(schema).not.toMatch(/model CreditOrder/);
  });

  it('User tem back-relations para todos os modelos novos', () => {
    const user = modelBlock('User');
    for (const m of MODELS.filter((x) => x !== 'AiPricing')) expect(user).toMatch(new RegExp(`\\b${m}\\b`));
  });

  it('migração add_ai_hybrid_foundation cria todas as tabelas', () => {
    const dir = readdirSync(join(root, 'prisma/migrations')).find((d) => d.endsWith('_add_ai_hybrid_foundation'));
    expect(dir).toBeDefined();
    const file = join(root, 'prisma/migrations', dir!, 'migration.sql');
    expect(existsSync(file)).toBe(true);
    const sql = readFileSync(file, 'utf8');
    for (const t of TABLES) expect(sql).toContain(`CREATE TABLE \`${t}\``);
  });
});

describe('seed AiPricing', () => {
  it('preços iniciais conforme 8.2', () => {
    expect(AI_PRICING).toEqual({
      jev_pre_trade: 1000,
      jev_market_scan: 1000,
      jev_post_loss: 1000,
      jev_digit_assist: 1000,
      llm_explain: 5000,
      llm_report: 10000,
      llm_calibrate: 10000,
      llm_text_to_config: 10000,
    });
  });
  it('módulo se chama bear-bot-ai', () => {
    expect(AI_MODULE_NAME).toBe('bear-bot-ai');
  });
});

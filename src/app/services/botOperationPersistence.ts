import { saveOperation } from './operationService';
import { buildOperationRecord } from '../(withSidebar)/home/components/finishedTrade';

/**
 * Metadados de IA gravados em Operation.audit.ai (ARQUITETURA_IA.md 8.3).
 * Com IA, o audit vira { ticks, ai }; sem IA continua sendo a lista de ticks.
 */
export interface AiOperationMeta {
  mode: 'shadow' | 'active';
  accessSource: 'system_credits' | 'own_api_key' | null;
  sessionId: string;
  jevModel: string | null;
  approveEntry?: number;
  riskAboveMax?: number;
  action: 'approve' | 'veto';
  latencyMs: number;
  fallbackApplied: boolean;
  reason?: string;
}

interface AccountLike {
  name?: string;
  activeToken?: string | null;
  tokens?: Array<{ token: string; is_virtual: boolean }>;
}

/**
 * Persists a settled real-account contract in the Operation table, the same
 * way the manual trading screen (home) does. Bots call this on settlement.
 *
 * Only the real account is saved. When the active account cannot be resolved
 * the contract is skipped: recording a demo trade as real would corrupt the
 * user's operation history, which is worse than missing one row.
 *
 * Never throws: a failed save must not break the bot's settlement flow,
 * which drives PnL, martingale and the trade lock.
 */
export function persistBotOperation(
  poc: any,
  accountInfo: AccountLike | null | undefined,
  ai?: AiOperationMeta | null,
): void {
  try {
    if (!poc || !accountInfo?.tokens) return;
    const active = accountInfo.tokens.find((t) => t.token === accountInfo.activeToken);
    if (!active || active.is_virtual) return;

    const built = buildOperationRecord(poc, accountInfo.name || 'Conta Deriv');
    const record = ai
      ? { ...built, audit: { ticks: Array.isArray(built.audit) ? built.audit : [], ai } }
      : built;
    const token = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;

    Promise.resolve(saveOperation({ ...record, token, isVirtual: false })).catch((err: unknown) => {
      console.error('Falha ao salvar operação real:', err);
    });
  } catch (err) {
    console.error('Falha ao montar operação real:', err);
  }
}

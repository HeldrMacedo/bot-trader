/**
 * Converts an operation payload (as built by buildOperationRecord) into the
 * data persisted in the Operation table. Shared by POST /api/operation and
 * server-side bots so both store contracts the same way.
 */

const toFloatOrNull = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = parseFloat(String(value));
  return Number.isNaN(parsed) ? null : parsed;
};

const toStringOrNull = (value: unknown): string | null =>
  value === undefined || value === null || value === '' ? null : String(value);

const toIntOrNull = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = parseInt(String(value), 10);
  return Number.isNaN(parsed) ? null : parsed;
};

// Deriv sends epoch seconds.
const epochToDate = (value: unknown): Date | null => {
  const seconds = toIntOrNull(value);
  return seconds === null ? null : new Date(seconds * 1000);
};

export interface OperationPayload {
  operationId: string;
  account: string;
  deposit: string | number;
  result: string | number;
  contractId?: unknown;
  transactionId?: unknown;
  derivAccountId?: unknown;
  symbol?: unknown;
  contractType?: unknown;
  barrier?: unknown;
  payout?: unknown;
  currency?: unknown;
  entrySpot?: unknown;
  exitSpot?: unknown;
  exitDigit?: unknown;
  purchaseTime?: unknown;
  expiryTime?: unknown;
  shortcode?: unknown;
  audit?: unknown;
}

/**
 * audit aceito: a lista de ticks da Deriv, ou { ticks, ai } quando o bot rodou
 * com IA (ARQUITETURA_IA.md 8.3). Qualquer outra forma é descartada.
 */
const toAuditOrUndefined = (audit: unknown) => {
  if (Array.isArray(audit)) return audit;
  if (audit && typeof audit === 'object' && Array.isArray((audit as any).ticks)) {
    const { ticks, ai } = audit as { ticks: unknown[]; ai?: unknown };
    return ai && typeof ai === 'object' && !Array.isArray(ai) ? { ticks, ai } : { ticks };
  }
  return undefined;
};

export function toOperationData(userId: number, payload: OperationPayload) {
  const profit = parseFloat(String(payload.result));
  return {
    operationId: payload.operationId,
    account: payload.account,
    operationDate: new Date(),
    deposit: parseFloat(String(payload.deposit)),
    result: profit,
    // Settled on is_valid_to_sell, when Deriv still reports status "open": the profit sign decides.
    outcome: profit > 0 ? 'won' : 'lost',
    userId,
    contractId: toStringOrNull(payload.contractId),
    transactionId: toStringOrNull(payload.transactionId),
    derivAccountId: toStringOrNull(payload.derivAccountId),
    symbol: toStringOrNull(payload.symbol),
    contractType: toStringOrNull(payload.contractType),
    barrier: toStringOrNull(payload.barrier),
    payout: toFloatOrNull(payload.payout),
    currency: toStringOrNull(payload.currency),
    entrySpot: toStringOrNull(payload.entrySpot),
    exitSpot: toStringOrNull(payload.exitSpot),
    exitDigit: toIntOrNull(payload.exitDigit),
    purchaseTime: epochToDate(payload.purchaseTime),
    expiryTime: epochToDate(payload.expiryTime),
    shortcode: toStringOrNull(payload.shortcode),
    // Prisma rejects a plain null on Json columns; undefined leaves the column NULL.
    audit: toAuditOrUndefined(payload.audit),
  };
}

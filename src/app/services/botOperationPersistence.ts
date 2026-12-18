import { saveOperation } from './operationService';
import { buildOperationRecord } from '../(withSidebar)/home/components/finishedTrade';

interface AccountLike {
  name?: string;
  activeToken?: string | null;
  tokens?: Array<{ token: string; is_virtual: boolean }>;
}

export type Owner = number | string | null;

const PENDING_PREFIX = 'op_pending:';
const sending = new Set<string>();
/** User this page was opened for: `access_token` is shared by all tabs, and another one may log in as someone else. */
let pageOwner: Owner = null;

/** User id inside the app JWT; null when there is no readable token. */
function ownerOf(token: string | null): Owner {
  try {
    return JSON.parse(atob(token!.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).userId ?? null;
  } catch { return null; }
}

const storedToken = (): string | null => (typeof window !== 'undefined' ? localStorage.getItem('access_token') : null);

/** Called by the logged-in layout as it opens, with the same token it authenticates. */
export function setPageOwner(): void {
  try { pageOwner = ownerOf(storedToken()); } catch { pageOwner = null; }
}

/** User who owns a trade made now in this page. */
export function operationOwner(): Owner {
  try { return pageOwner ?? ownerOf(storedToken()); } catch { return null; }
}

/** Sends one operation; leaves the queue only when the server has the row (400 = already registered). */
async function send(key: string, record: object, token: string | null): Promise<void> {
  sending.add(key);
  try {
    const res = await saveOperation({ ...record, token, isVirtual: false });
    if (res && !res.ok && res.status !== 400) throw new Error(`HTTP ${res.status}`);
    localStorage.removeItem(key);
  } catch (err) {
    console.error('Falha ao salvar operação real:', err);
  } finally { sending.delete(key); }
}

/**
 * Resends operations whose save failed, with the current login. A row belongs to the user who made the
 * trade and is never sent under another login. Never throws.
 */
export async function flushPendingOperations(): Promise<void> {
  try {
    const token = localStorage.getItem('access_token');
    const owner = ownerOf(token);
    if (owner === null) return;
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PENDING_PREFIX) || sending.has(key)) continue;
      try {
        const item = JSON.parse(localStorage.getItem(key)!);
        if (item.owner === owner) await send(key, item.record, token);
      } catch { /* unreadable entry: skip it, the others still go */ }
    }
  } catch { /* storage denied */ }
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
 *
 * `owner`: user who bought the contract, when the caller knows it (the lab keeps it with the order).
 */
export function persistBotOperation(poc: any, accountInfo: AccountLike | null | undefined, owner: Owner = operationOwner()): void {
  try {
    if (!poc || !accountInfo?.tokens) return;
    const active = accountInfo.tokens.find((t) => t.token === accountInfo.activeToken);
    if (!active || active.is_virtual) return;

    // settledAt: a resend on another day must not move the operation to that day's report
    const record = { ...buildOperationRecord(poc, accountInfo.name || 'Conta Deriv'), settledAt: Date.now() };
    const token = storedToken();

    // Stored before sending, so closing the page or a failed request does not lose the row.
    const key = `${PENDING_PREFIX}${record.operationId}`;
    if (owner !== null) {
      try { localStorage.setItem(key, JSON.stringify({ owner, record })); } catch { /* storage full or denied: send once, as before */ }
    }
    if (owner !== null && ownerOf(token) !== owner) return; // someone else is logged in now: waits for the owner
    void send(key, record, token);
  } catch (err) {
    console.error('Falha ao montar operação real:', err);
  }
}

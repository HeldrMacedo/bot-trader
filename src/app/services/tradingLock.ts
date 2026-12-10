// Trava de operação REAL entre módulos (exec-plan 2026-12-10, módulo próprio, Tarefa 3.4 / M3).
// O clássico e o laboratório ficam em rotas diferentes e nunca montam juntos na mesma aba, então a
// trava vive num storage compartilhado entre abas (o localStorage, injetado pelo hook) e expira
// sozinha: o dono renova a cada poucos segundos enquanto opera; aba fechada solta em LOCK_TTL_MS.
// Nunca lança: storage negado ou valor corrompido contam como trava livre (o módulo segue como antes).

export const TRADING_LOCK_KEY = 'bb_trading_lock';
/** Validade de uma renovação. O dono renova bem antes disso (ver LOCK_HEARTBEAT_MS). */
export const LOCK_TTL_MS = 15_000;
export const LOCK_HEARTBEAT_MS = 5_000;

export type LockOwner = 'laboratorio' | 'classico';

export interface LockHolder {
  owner: LockOwner;
  tabId: string;
  reason: string;
  expires: number;
}

export interface LockStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class TradingLock {
  constructor(private storage: LockStorage, private now: () => number, private tabId: string) {}

  /** Quem segura a trava, se não for este módulo nesta aba; null = livre para `owner`. */
  heldByOther(owner: LockOwner): LockHolder | null {
    const h = this.read();
    if (!h || h.expires <= this.now()) return null;
    return h.owner === owner && h.tabId === this.tabId ? null : h;
  }

  /** Pega ou renova a trava. false = outro módulo (ou outra aba) segura. */
  acquire(owner: LockOwner, reason: string): boolean {
    if (this.heldByOther(owner)) return false;
    const holder: LockHolder = { owner, tabId: this.tabId, reason, expires: this.now() + LOCK_TTL_MS };
    try { this.storage.setItem(TRADING_LOCK_KEY, JSON.stringify(holder)); } catch { /* sem storage: segue sem trava */ }
    return true;
  }

  /** Solta só a trava deste módulo nesta aba. */
  release(owner: LockOwner): void {
    const h = this.read();
    if (!h || h.owner !== owner || h.tabId !== this.tabId) return;
    try { this.storage.removeItem(TRADING_LOCK_KEY); } catch { /* nada a fazer */ }
  }

  private read(): LockHolder | null {
    try {
      const raw = this.storage.getItem(TRADING_LOCK_KEY);
      if (!raw) return null;
      const h = JSON.parse(raw) as Partial<LockHolder>;
      if ((h.owner !== 'laboratorio' && h.owner !== 'classico') || typeof h.tabId !== 'string'
        || typeof h.reason !== 'string' || typeof h.expires !== 'number' || !Number.isFinite(h.expires)) return null;
      return h as LockHolder;
    } catch {
      return null;
    }
  }
}

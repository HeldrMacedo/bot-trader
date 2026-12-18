import type { RealEntryRequest } from './decision';
import type { LabTradeRecord } from './types';

/**
 * Registro durável do REAL do laboratório (exec-plan 2026-12-15, persistência, R03 e R06): uma linha por
 * conta × contrato, gravada uma vez só. Banco próprio (`bb2_lab_real`), separado do `bb2_lab`: o snapshot do
 * papel, o LIMPAR e o ZERAR PAPEL não alcançam estas linhas, e voltar a versão do app não esbarra em
 * versão de schema.
 */

/** Liquidação REAL sem os campos que o ledger em memória calcula. */
export type RealTrade = Omit<LabTradeRecord, 'id' | 'balance'> & { contractId: number };

/** Quem comprou, congelado na compra (sem token): na liquidação o login e a conta guardada podem ser outros. */
export interface RealBuyer {
  /** Usuário do app. */
  owner: number | string | null;
  name: string;
  virtual: boolean;
}

/** Ordem enviada (ou prestes a ser) e ainda sem liquidação gravada. */
export interface PendingReal {
  id: string;
  account: string;
  /** null = a compra ainda não respondeu. */
  contractId: number | null;
  /** Relógio local, em ms. */
  openedAt: number;
  req: RealEntryRequest;
  /** Quem comprou; ausente em ordem de versão anterior. */
  buyer?: RealBuyer;
}

/** Conta das linhas anteriores a este banco, que não guardavam a conta. */
export const LEGACY_ACCOUNT = 'legado';

export interface RealTradeStore {
  /** true = IndexedDB indisponível: nada sobrevive à recarga, então o REAL não pode ligar. */
  fallback: boolean;
  /** Grava a liquidação e apaga a pendência na mesma transação. false = o contrato já estava gravado. */
  settle(account: string, trade: RealTrade, pendingId?: string): Promise<boolean>;
  list(account: string): Promise<RealTrade[]>;
  putPending(p: PendingReal): Promise<void>;
  /** Anota o contrato da ordem, se ela ainda estiver em aberto (nunca recria uma já liquidada). */
  setContract(id: string, contractId: number): Promise<void>;
  /** Apaga a ordem só se o contrato dela ainda for `contractId`. false = mudou desde a leitura. */
  removePending(id: string, contractId: number | null): Promise<boolean>;
  listPending(account: string): Promise<PendingReal[]>;
  close(): void;
}

export function memoryRealTradeStore(fallback = false): RealTradeStore {
  const trades = new Map<string, { account: string; trade: RealTrade }>();
  const pending = new Map<string, PendingReal>();
  return {
    fallback,
    async settle(account, trade, pendingId) {
      const k = `${account}|${trade.contractId}`;
      const first = !trades.has(k);
      if (first) trades.set(k, structuredClone({ account, trade }));
      if (pendingId) pending.delete(pendingId);
      return first;
    },
    async list(account) { return [...trades.values()].filter(r => r.account === account).map(r => structuredClone(r.trade)); },
    async putPending(p) { pending.set(p.id, structuredClone(p)); },
    async setContract(id, contractId) { const p = pending.get(id); if (p) p.contractId = contractId; },
    async removePending(id, contractId) { const same = pending.get(id)?.contractId === contractId; if (same) pending.delete(id); return same; },
    async listPending(account) { return [...pending.values()].filter(p => p.account === account).map(p => structuredClone(p)); },
    close() { /* nada a liberar */ },
  };
}

const TRADES = 'trades';
const PENDING = 'pending';

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });

function idbStore(db: IDBDatabase): RealTradeStore {
  return {
    fallback: false,
    async settle(account, trade, pendingId) {
      const tx = db.transaction([TRADES, PENDING], 'readwrite');
      let first = true;
      const r = tx.objectStore(TRADES).add({ account, contractId: trade.contractId, trade });
      // chave repetida: o contrato já foi contado; o resto da transação segue
      r.onerror = (e) => { if (r.error?.name === 'ConstraintError') { first = false; e.preventDefault(); e.stopPropagation(); } };
      if (pendingId) tx.objectStore(PENDING).delete(pendingId);
      await done(tx);
      return first;
    },
    // shortcut: lê todas as linhas da conta a cada carga; criar resumo mensal se passar de ~50 mil contratos
    async list(account) {
      const rows = await req(db.transaction(TRADES).objectStore(TRADES).getAll(IDBKeyRange.bound([account, -Infinity], [account, Infinity]))) as { trade: RealTrade }[];
      return rows.map(r => r.trade);
    },
    async putPending(p) { const tx = db.transaction(PENDING, 'readwrite'); tx.objectStore(PENDING).put(p); await done(tx); },
    async setContract(id, contractId) {
      const tx = db.transaction(PENDING, 'readwrite'), s = tx.objectStore(PENDING), r = s.get(id);
      r.onsuccess = () => { if (r.result) s.put({ ...r.result, contractId }); };
      await done(tx);
    },
    async removePending(id, contractId) {
      const tx = db.transaction(PENDING, 'readwrite'), s = tx.objectStore(PENDING), r = s.get(id);
      let same = false;
      r.onsuccess = () => { same = r.result?.contractId === contractId; if (same) s.delete(id); };
      await done(tx);
      return same;
    },
    async listPending(account) {
      const all = await req(db.transaction(PENDING).objectStore(PENDING).getAll()) as PendingReal[];
      return all.filter(p => p.account === account);
    },
    close() { db.close(); },
  };
}

export async function openRealTradeStore(dbName = 'bb2_lab_real'): Promise<RealTradeStore> {
  try {
    const idb: IDBFactory | undefined = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!idb) return memoryRealTradeStore(true);
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = idb.open(dbName, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore(TRADES, { keyPath: ['account', 'contractId'] });
        r.result.createObjectStore(PENDING, { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('IndexedDB bloqueado'));
    });
    db.onversionchange = () => db.close();
    return idbStore(db);
  } catch {
    return memoryRealTradeStore(true);
  }
}

import type { LabTick } from './types';

/**
 * Armazenamento de ticks crus (com epoch) e do estado do laboratório.
 * IndexedDB quando disponível; senão memória (com `fallback = true`) para nunca quebrar o bot.
 */
export interface TickStore {
  /** true quando caiu para memória (IndexedDB indisponível). */
  fallback: boolean;
  /** Idempotente por [sym, epoch]: epoch repetido mantém o primeiro registro. */
  append(ticks: LabTick[]): Promise<void>;
  /** Últimos `n` ticks do sym, em ordem crescente de epoch. */
  last(sym: string, n: number): Promise<LabTick[]>;
  lastEpoch(sym: string): Promise<number | null>;
  /** Mantém só os `keep` mais novos do sym. */
  trim(sym: string, keep: number): Promise<void>;
  /** Apaga os ticks do sym (ou de todos). O estado gravado (papel, livro) não é tocado. */
  clear(sym?: string): Promise<void>;
  /** Troca os ticks do sym por estes, tudo ou nada: se a gravação falhar, os antigos ficam. */
  replace(sym: string, ticks: LabTick[]): Promise<void>;
  getState<T = unknown>(key: string): Promise<T | undefined>;
  setState(key: string, value: unknown): Promise<void>;
  /** Fecha a conexão (IndexedDB). Sem efeito na memória. Chamar ao desligar o laboratório. */
  close(): void;
}

// ── Memória ──

export function memoryTickStore(fallback = false): TickStore {
  const bySym = new Map<string, Map<number, LabTick>>();
  const state = new Map<string, unknown>();
  const sorted = (sym: string) =>
    [...(bySym.get(sym)?.values() ?? [])].sort((a, b) => a.epoch - b.epoch);
  return {
    fallback,
    async append(ticks) {
      for (const t of ticks) {
        let m = bySym.get(t.sym);
        if (!m) { m = new Map(); bySym.set(t.sym, m); }
        if (!m.has(t.epoch)) m.set(t.epoch, { ...t });
      }
    },
    async last(sym, n) { return n <= 0 ? [] : sorted(sym).slice(-n); },
    async lastEpoch(sym) {
      const a = sorted(sym);
      return a.length ? a[a.length - 1].epoch : null;
    },
    async trim(sym, keep) {
      const a = sorted(sym);
      const m = bySym.get(sym);
      if (!m) return;
      for (const t of a.slice(0, Math.max(0, a.length - keep))) m.delete(t.epoch);
    },
    async clear(sym) {
      if (sym === undefined) bySym.clear(); else bySym.delete(sym);
    },
    async replace(sym, ticks) { bySym.delete(sym); await this.append(ticks); },
    async getState<T>(key: string) { return state.get(key) as T | undefined; },
    async setState(key, value) { state.set(key, structuredClone(value)); },
    close() { /* nada a liberar */ },
  };
}

// ── IndexedDB ──

const TICKS = 'ticks';
const STATE = 'state';

const req = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });

const symRange = (sym: string) => IDBKeyRange.bound([sym, -Infinity], [sym, Infinity]);

function idbTickStore(db: IDBDatabase): TickStore {
  return {
    fallback: false,
    async append(ticks) {
      if (!ticks.length) return;
      const tx = db.transaction(TICKS, 'readwrite');
      const os = tx.objectStore(TICKS);
      // add + erro ignorado: mantém o primeiro registro de cada [sym, epoch]
      for (const t of ticks) {
        const r = os.add({ sym: t.sym, epoch: t.epoch, digit: t.digit });
        r.onerror = (e) => { e.preventDefault(); e.stopPropagation(); };
      }
      await done(tx);
    },
    async last(sym, n) {
      if (n <= 0) return [];
      const out: LabTick[] = [];
      await new Promise<void>((res, rej) => {
        const c = db.transaction(TICKS).objectStore(TICKS).openCursor(symRange(sym), 'prev');
        c.onerror = () => rej(c.error);
        c.onsuccess = () => {
          const cur = c.result;
          if (!cur || out.length >= n) { res(); return; }
          out.push(cur.value as LabTick);
          cur.continue();
        };
      });
      return out.reverse();
    },
    async lastEpoch(sym) {
      const a = await this.last(sym, 1);
      return a.length ? a[0].epoch : null;
    },
    async trim(sym, keep) {
      const tx = db.transaction(TICKS, 'readwrite');
      let seen = 0;
      const c = tx.objectStore(TICKS).openCursor(symRange(sym), 'prev');
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur) return;
        if (seen++ >= keep) cur.delete();
        cur.continue();
      };
      await done(tx);
    },
    async clear(sym) {
      const tx = db.transaction(TICKS, 'readwrite');
      if (sym === undefined) tx.objectStore(TICKS).clear();
      else tx.objectStore(TICKS).delete(symRange(sym));
      await done(tx);
    },
    async replace(sym, ticks) {
      const tx = db.transaction(TICKS, 'readwrite');
      const finished = done(tx);
      try {
        const os = tx.objectStore(TICKS);
        os.delete(symRange(sym));
        for (const t of ticks) os.put({ sym: t.sym, epoch: t.epoch, digit: t.digit });
      } catch (e) {
        tx.abort(); // tick inválido lança na hora: sem isto a exclusão seria gravada sozinha
        await finished.catch(() => {});
        throw e;
      }
      await finished;
    },
    async getState<T>(key: string) {
      return (await req(db.transaction(STATE).objectStore(STATE).get(key))) as T | undefined;
    },
    async setState(key, value) {
      const tx = db.transaction(STATE, 'readwrite');
      tx.objectStore(STATE).put(value, key);
      await done(tx);
    },
    close() { db.close(); },
  };
}

export async function openTickStore(dbName = 'bb2_lab'): Promise<TickStore> {
  try {
    const idb: IDBFactory | undefined = (globalThis as any).indexedDB;
    if (!idb) return memoryTickStore(true);
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = idb.open(dbName, 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(TICKS)) d.createObjectStore(TICKS, { keyPath: ['sym', 'epoch'] });
        if (!d.objectStoreNames.contains(STATE)) d.createObjectStore(STATE);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new Error('IndexedDB bloqueado'));
    });
    // Outra aba subindo a versão do schema: libera a conexão em vez de bloquear o upgrade.
    db.onversionchange = () => db.close();
    return idbTickStore(db);
  } catch {
    return memoryTickStore(true);
  }
}

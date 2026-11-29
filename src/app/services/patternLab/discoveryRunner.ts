import { discover, type DiscoveryInput, type DiscoveryResult } from './discovery';

/**
 * Executa a descoberta no Web Worker (D20) com fallback síncrono quando `Worker` não existe
 * (testes, SSR) ou quando o worker falha. Uma rodada por vez: se a anterior ainda estiver
 * ocupada, a nova é descartada (devolve `null`).
 */

let busy = false;
let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;

function getWorker(): Worker | null {
  if (workerBroken || typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./discovery.worker.ts', import.meta.url));
    return worker;
  } catch {
    workerBroken = true;
    return null;
  }
}

function viaWorker(w: Worker, input: DiscoveryInput): Promise<DiscoveryResult> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const cleanup = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); };
    const onMsg = (e: MessageEvent) => {
      if (e.data?.id !== id) return;
      cleanup();
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.result as DiscoveryResult);
    };
    const onErr = (e: ErrorEvent) => { cleanup(); reject(new Error(e.message || 'worker error')); };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    w.postMessage({ id, input });
  });
}

export async function runDiscovery(input: DiscoveryInput): Promise<DiscoveryResult | null> {
  if (busy) return null;
  busy = true;
  try {
    const w = getWorker();
    if (w) {
      try { return await viaWorker(w, input); } catch {
        workerBroken = true;
        worker?.terminate();
        worker = null;
      }
    }
    await Promise.resolve();
    return discover(input);
  } finally {
    busy = false;
  }
}

/** Libera o worker (ao desligar o laboratório). */
export function disposeDiscoveryWorker(): void {
  worker?.terminate();
  worker = null;
}

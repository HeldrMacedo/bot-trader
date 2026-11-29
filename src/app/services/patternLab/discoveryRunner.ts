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
/** Cancela a rodada que espera o worker (dispose, timeout). */
let cancelPending: (() => void) | null = null;

const DEFAULT_TIMEOUT_MS = 60_000;

export interface RunOptions {
  /**
   * Rodada automática: com o worker quebrado ela é PULADA em vez de rodar na thread principal
   * (58–117 ms medidos, acima do gate de 50 ms). GERAR AGORA (manual) segue no síncrono.
   */
  auto?: boolean;
  timeoutMs?: number;
}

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

function breakWorker(): void {
  workerBroken = true;
  worker?.terminate();
  worker = null;
}

function viaWorker(w: Worker, input: DiscoveryInput, timeoutMs: number): Promise<DiscoveryResult> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      w.removeEventListener('message', onMsg);
      w.removeEventListener('error', onErr);
      if (timer) clearTimeout(timer);
      if (cancelPending === cancel) cancelPending = null;
    };
    const cancel = () => { cleanup(); reject(new Error('cancelled')); };
    const onMsg = (e: MessageEvent) => {
      if (e.data?.id !== id) return;
      cleanup();
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.result as DiscoveryResult);
    };
    const onErr = (e: ErrorEvent) => { cleanup(); reject(new Error(e.message || 'worker error')); };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    timer = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, timeoutMs);
    cancelPending = cancel;
    w.postMessage({ id, input });
  });
}

let disposed = 0;

export async function runDiscovery(input: DiscoveryInput, opts: RunOptions = {}): Promise<DiscoveryResult | null> {
  if (busy) return null;
  // Worker existe no ambiente mas quebrou: automático pula; manual cai no síncrono
  if (opts.auto && workerBroken && typeof Worker !== 'undefined') return null;
  busy = true;
  const gen = disposed;
  try {
    const w = getWorker();
    if (w) {
      try { return await viaWorker(w, input, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS); } catch {
        if (gen !== disposed) return null; // dispose: rodada descartada
        breakWorker();
        if (opts.auto) return null;
      }
    }
    await Promise.resolve();
    return discover(input);
  } finally {
    if (gen === disposed) busy = false; // depois do dispose o `busy` já foi liberado (e pode ser de outra rodada)
  }
}

/** Worker existe no ambiente mas falhou: as rodadas automáticas estão sendo puladas. */
export function isDiscoveryWorkerBroken(): boolean {
  return workerBroken && typeof Worker !== 'undefined';
}

/**
 * Libera o worker (ao desligar o laboratório): rejeita a rodada pendente e libera o `busy`.
 * Zera a marca de quebrado: desligar e ligar o laboratório tenta um worker novo.
 */
export function disposeDiscoveryWorker(): void {
  disposed++;
  workerBroken = false;
  cancelPending?.();
  worker?.terminate();
  worker = null;
  busy = false;
}

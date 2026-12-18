import { computeDigitView, type DigitComputeInput, type DigitLabView } from './DigitLabAnalyzer';

/**
 * Recálculo de dígitos no Web Worker (dívida 46). Um worker para todas as volatilidades; os jobs
 * são respondidos pelo `id`. Worker que falha (erro ou timeout) é desligado e o job é calculado na
 * thread principal; daí em diante `digitWorkerAvailable()` é false e o engine calcula síncrono.
 */

let worker: Worker | null = null;
let broken = false;
let nextId = 1;
const cancels = new Set<() => void>();

const TIMEOUT_MS = 60_000;

/** Há worker para usar: sem ele (testes, SSR, worker quebrado) o engine calcula no próprio tick. */
export function digitWorkerAvailable(): boolean {
  return !broken && typeof Worker !== 'undefined';
}

function getWorker(): Worker | null {
  if (!digitWorkerAvailable()) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./digit.worker.ts', import.meta.url));
    return worker;
  } catch {
    broken = true;
    return null;
  }
}

function viaWorker(w: Worker, input: DigitComputeInput): Promise<DigitLabView> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const cleanup = () => {
      w.removeEventListener('message', onMsg);
      w.removeEventListener('error', onErr);
      clearTimeout(timer);
      cancels.delete(cancel);
    };
    const cancel = () => { cleanup(); reject(new Error('cancelled')); };
    const fail = (why: string) => { cleanup(); reject(new Error(why)); };
    const onMsg = (e: MessageEvent) => {
      if (e.data?.id !== id) return;
      cleanup();
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.result as DigitLabView);
    };
    const onErr = (e: ErrorEvent) => fail(e.message || 'worker error');
    const timer = setTimeout(() => fail('timeout'), TIMEOUT_MS);
    w.addEventListener('message', onMsg);
    w.addEventListener('error', onErr);
    cancels.add(cancel);
    w.postMessage({ id, input });
  });
}

let disposed = 0;
let turn: Promise<unknown> = Promise.resolve();

/** Sem worker: um cálculo por vez, cada um na própria tarefa, para a tela respirar entre as 7 volatilidades. */
function onMainThread(input: DigitComputeInput): Promise<DigitLabView> {
  const mine = turn.then(() => new Promise(r => setTimeout(r, 0))).then(() => computeDigitView(input));
  turn = mine.catch(() => {});
  return mine;
}

export async function runDigitCompute(input: DigitComputeInput): Promise<DigitLabView> {
  const w = getWorker();
  if (!w) return onMainThread(input);
  const gen = disposed;
  try {
    return await viaWorker(w, input);
  } catch (err) {
    if (gen !== disposed) throw err; // dispose: job descartado
    broken = true;
    worker?.terminate();
    worker = null;
    return onMainThread(input);
  }
}

/** Libera o worker (ao desligar o laboratório): cancela os jobs pendentes; o próximo uso cria outro. */
export function disposeDigitWorker(): void {
  disposed++;
  broken = false;
  for (const c of [...cancels]) c();
  worker?.terminate();
  worker = null;
}

import type { TickStore } from './tickStore';
import { WINDOW_BUFFER, type LabTick } from './types';

/** Máximo de ticks por requisição `ticks_history` da Deriv. */
export const HISTORY_PAGE = 5000;

export interface HistoryRequest {
  /** 'latest' = agora; 'before-oldest' = 1 epoch antes do tick mais antigo já carregado nesta sessão. */
  end: 'latest' | 'before-oldest';
  count: number;
}

export interface HistoryPlan {
  requests: HistoryRequest[];
  /** true: o que há no store não é contíguo com o novo trecho, então o sym é recarregado do zero. */
  replace: boolean;
}

function fullPlan(historyMax: number): HistoryPlan {
  const requests: HistoryRequest[] = [];
  let left = historyMax;
  while (left > 0) {
    requests.push({ end: requests.length === 0 ? 'latest' : 'before-oldest', count: Math.min(HISTORY_PAGE, left) });
    left -= HISTORY_PAGE;
  }
  return { requests, replace: true };
}

/**
 * Sem histórico (ou com lacuna maior que uma página): carga completa paginada para trás.
 * Com histórico: uma única requisição para a lacuna desde o último epoch salvo.
 */
export function planHistoryRequests(lastEpoch: number | null, nowEpoch: number, historyMax: number): HistoryPlan {
  if (lastEpoch === null) return fullPlan(historyMax);
  const gap = nowEpoch - lastEpoch + 5; // folga de 5 ticks sobre a estimativa
  if (gap > HISTORY_PAGE) return fullPlan(historyMax);
  return { replace: false, requests: [{ end: 'latest', count: Math.max(1, gap) }] };
}

/** Une dois trechos: dedupe por epoch (o existente vence), ordem crescente, mantém os `keep` mais novos. */
export function mergeHistory(existing: LabTick[], incoming: LabTick[], keep: number): LabTick[] {
  const byEpoch = new Map<number, LabTick>();
  for (const t of existing) byEpoch.set(t.epoch, t);
  for (const t of incoming) if (!byEpoch.has(t.epoch)) byEpoch.set(t.epoch, t);
  const all = [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch);
  return keep >= all.length ? all : all.slice(all.length - keep);
}

export interface HistoryDeps {
  fetch(req: { sym: string; end: number | 'latest'; count: number }): Promise<{ prices: number[]; times: number[] }>;
  store: TickStore;
  /** Preço → último dígito (a mesma regra do engine); null descarta o tick. */
  toDigit(price: number, sym: string): number | null;
  nowEpoch(): number;
}

/**
 * Carrega o histórico de um sym para o store e devolve os últimos `historyMax` ticks.
 * Nunca lança: erro de rede devolve o que já estava salvo.
 */
export async function loadHistory(sym: string, deps: HistoryDeps, cfg: { historyMax: number }): Promise<LabTick[]> {
  const { store } = deps;
  // Nunca abaixo do buffer da janela: com historyMax 500 a janela de 500 precisa de 501+ dígitos.
  const keep = Math.max(cfg.historyMax, WINDOW_BUFFER);
  try {
    const lastEpoch = await store.lastEpoch(sym);
    const plan = planHistoryRequests(lastEpoch, deps.nowEpoch(), keep);
    const pages: LabTick[][] = [];
    let oldest: number | null = null;
    for (const req of plan.requests) {
      const end = req.end === 'latest' ? 'latest' : (oldest === null ? 'latest' : oldest - 1);
      const res = await deps.fetch({ sym, end, count: req.count });
      const ticks: LabTick[] = [];
      for (let i = 0; i < res.times.length; i++) {
        const digit = deps.toDigit(res.prices[i], sym);
        if (digit !== null) ticks.push({ sym, epoch: res.times[i], digit });
      }
      if (res.times.length) oldest = Math.min(...res.times);
      pages.push(ticks);
      if (res.times.length < req.count) break; // acabou o que a Deriv tem
    }
    const fetched = pages.flat();
    if (fetched.length) {
      if (plan.replace) await store.clear(sym);
      await store.append(fetched);
    }
    await store.trim(sym, keep);
  } catch {
    // mantém o que já estava salvo
  }
  return store.last(sym, keep);
}

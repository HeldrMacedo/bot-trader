import type { TickStore } from './tickStore';
import { WINDOW_BUFFER, type LabTick } from './types';

/** Máximo de ticks que a Deriv devolve por `ticks_history` no canal público (medido em 2026-12-16: pedir 5.000 devolve 2.000). */
export const HISTORY_PAGE = 2000;

/** Folga da lacuna: o pedido pode esperar até 20 s na fila e 20 s pela resposta, e os ticks desse tempo também faltam. */
const GAP_SLACK = 45;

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
  const gap = nowEpoch - lastEpoch + GAP_SLACK;
  if (gap > HISTORY_PAGE) return fullPlan(historyMax);
  return { replace: false, requests: [{ end: 'latest', count: Math.max(1, gap) }] };
}

/** Tick mais antigo que a Deriv tinha do sym: sem isto, cada carga pediria de novo o que não existe. */
const endKey = (sym: string) => `lab_hist_end_${sym}`;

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
  /** Só guarda ticks depois deste epoch (os de antes foram apagados por LIMPAR; o pedido leva folga e os traria de volta). */
  after?: number;
  /** Lacuna com o laboratório ligado: os ticks ao vivo esperam na fila, então não pede também as páginas antigas. Ausência maior que uma página ainda recarrega tudo: senão ficaria buraco. */
  gapOnly?: boolean;
  /** A carga não vale mais (LIMPAR, laboratório desligado): para de pedir e de gravar. */
  cancelled?(): boolean;
}

/** Histórico salvo menor que `keep` (config aumentada, carga interrompida): pede as páginas antigas que faltam, emendadas no que há. */
async function loadOlder(sym: string, deps: HistoryDeps, keep: number): Promise<void> {
  const { store } = deps;
  const saved = await store.last(sym, keep);
  if (!saved.length || saved.length >= keep || await store.getState(endKey(sym)) === saved[0].epoch) return;
  let oldest = saved[0].epoch;
  for (let have = saved.length; have < keep;) {
    if (deps.cancelled?.()) return;
    const count = Math.min(HISTORY_PAGE, keep - have);
    const res = await deps.fetch({ sym, end: oldest - 1, count }).catch(() => null);
    if (!res || deps.cancelled?.()) return; // a próxima carga tenta de novo
    if (!res.times.length) { await store.setState(endKey(sym), oldest); return; } // só a resposta vazia diz que acabou
    const page: LabTick[] = [];
    res.times.forEach((epoch, i) => {
      const digit = deps.toDigit(res.prices[i], sym);
      if (digit !== null && epoch < oldest) page.push({ sym, epoch, digit });
    });
    if (!page.length) return; // nada aproveitável: não é prova de que acabou
    await store.append(page);
    const first = page.reduce((m, t) => Math.min(m, t.epoch), oldest);
    oldest = first;
    have += page.length;
  }
}

/**
 * Carrega o histórico de um sym para o store e devolve os últimos `historyMax` ticks.
 * Nunca lança: página que falha é pedida de novo uma vez; se falhar outra vez ficam as que já vieram ou, sem nenhuma, o que estava salvo.
 */
export async function loadHistory(sym: string, deps: HistoryDeps, cfg: { historyMax: number }): Promise<LabTick[]> {
  const { store } = deps;
  const cancelled = () => deps.cancelled?.() ?? false;
  // Nunca abaixo do buffer da janela: com historyMax 500 a janela de 500 precisa de 501+ dígitos.
  const keep = Math.max(cfg.historyMax, WINDOW_BUFFER);
  try {
    const lastEpoch = await store.lastEpoch(sym);
    let plan = planHistoryRequests(lastEpoch, deps.nowEpoch(), keep);
    const pages: LabTick[][] = [];
    let oldest: number | null = null;
    let retried = -1;
    for (let i = 0; i < plan.requests.length; i++) {
      const req = plan.requests[i];
      if (cancelled()) return [];
      const end: number | 'latest' = req.end === 'latest' ? 'latest' : (oldest === null ? 'latest' : oldest - 1);
      const res = await deps.fetch({ sym, end, count: req.count }).catch(() => null);
      if (cancelled()) return [];
      if (!res) {
        if (retried === i) break; // as páginas que já vieram são as mais novas e emendam entre si
        retried = i;
        // a lacuna cresceu enquanto o pedido esperava: pode até ter passado de uma página
        if (!plan.replace) plan = planHistoryRequests(lastEpoch, deps.nowEpoch(), keep);
        i--;
        continue;
      }
      const ticks: LabTick[] = [];
      for (let i = 0; i < res.times.length; i++) {
        const digit = deps.toDigit(res.prices[i], sym);
        if (digit !== null && res.times[i] > (deps.after ?? -Infinity)) ticks.push({ sym, epoch: res.times[i], digit });
      }
      if (res.times.length) oldest = Math.min(...res.times);
      pages.push(ticks);
      if (res.times.length < req.count) break; // acabou o que a Deriv tem
    }
    if (pages.some(p => p.length)) {
      // uma página por vez (gravar tudo junto trava a tela); da mais nova para a mais antiga, para nunca ficar buraco
      for (const [i, page] of pages.entries()) {
        if (cancelled()) return [];
        await (i === 0 && plan.replace ? store.replace(sym, page) : store.append(page));
      }
    }
    if (cancelled()) return [];
    if (pages.length && !plan.replace && !deps.gapOnly) await loadOlder(sym, deps, keep);
    if (cancelled()) return [];
    await store.trim(sym, keep);
  } catch {
    // mantém o que já estava salvo
  }
  return store.last(sym, keep);
}

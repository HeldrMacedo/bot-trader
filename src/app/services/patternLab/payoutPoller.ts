import { toDerivContract } from './contracts';

export interface PayoutPollerOptions {
  /** Envia uma requisição pelo canal de trading e devolve a resposta. */
  send(req: Record<string, unknown>): Promise<any>;
  /** ratio = lucro por $1 (payout/stake − 1); null = indisponível. */
  onPayout(sym: string, key: string, ratio: number | null): void;
  intervalMs?: number;
  refreshMs?: number;
  timeoutMs?: number;
  currency?: string;
}

export interface PayoutPoller {
  setTargets(syms: string[], keys: string[]): void;
  start(): void;
  stop(): void;
}

/**
 * Coleta o payout real de todos os sym × contrato com proposals SEM subscribe,
 * uma a cada `intervalMs` (round-robin), renovando cada par a cada `refreshMs`.
 * Exige conta conectada (canal de trading). Nunca lança.
 */
export function createPayoutPoller(opts: PayoutPollerOptions): PayoutPoller {
  const intervalMs = opts.intervalMs ?? 300;
  const refreshMs = opts.refreshMs ?? 120_000;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const currency = opts.currency ?? 'USD';

  let pairs: Array<{ sym: string; key: string }> = [];
  /** Pedido vigente de cada par: a resposta de um pedido anterior (contrato desativado e reativado) é descartada. */
  const lastAsked = new Map<string, { at: number }>();
  let cursor = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let generation = 0;

  const pairId = (p: { sym: string; key: string }) => `${p.sym}|${p.key}`;

  const withTimeout = <T,>(p: Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      p.then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
    });

  async function ask(pair: { sym: string; key: string }, gen: number) {
    const mine = lastAsked.get(pairId(pair));
    const { ct, barrier } = toDerivContract(pair.key);
    let ratio: number | null = null;
    try {
      const res = await withTimeout(Promise.resolve(opts.send({
        proposal: 1, amount: 1, basis: 'stake', contract_type: ct, barrier: String(barrier),
        currency, duration: 1, duration_unit: 't', underlying_symbol: pair.sym,
      })));
      const ask = Number(res?.proposal?.ask_price);
      const payout = Number(res?.proposal?.payout);
      if (!res?.error && ask > 0 && payout > ask) ratio = (payout - ask) / ask;
    } catch {
      ratio = null;
    }
    if (gen === generation && lastAsked.get(pairId(pair)) === mine) opts.onPayout(pair.sym, pair.key, ratio);
  }

  function tick() {
    if (!pairs.length) return;
    const now = Date.now();
    for (let i = 0; i < pairs.length; i++) {
      const idx = (cursor + i) % pairs.length;
      const pair = pairs[idx];
      const last = lastAsked.get(pairId(pair));
      if (last === undefined || now - last.at >= refreshMs) {
        lastAsked.set(pairId(pair), { at: now });
        cursor = (idx + 1) % pairs.length;
        void ask(pair, generation);
        return;
      }
    }
  }

  return {
    setTargets(syms, keys) {
      pairs = syms.flatMap(sym => keys.map(key => ({ sym, key })));
      const valid = new Set(pairs.map(pairId));
      for (const id of [...lastAsked.keys()]) if (!valid.has(id)) lastAsked.delete(id);
      cursor = 0;
    },
    start() {
      if (timer) return;
      generation++;
      timer = setInterval(tick, intervalMs);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      generation++;
      lastAsked.clear(); // quem para apaga os payouts: ao voltar, todos são pedidos já
    },
  };
}

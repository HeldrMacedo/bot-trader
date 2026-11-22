import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEngine } from '../app/services/BearBot2Engine';
import type { BotConfig, TradeLog } from '../app/services/bearbot2.types';
import { MARKETS } from '../app/services/bearbot2.types';

/**
 * Task 1.12 — Invariante 2 (ARQUITETURA_IA.md seção 1): ler o snapshot da IA em
 * todo onAutoTrade não muda nenhum trade. Paridade no nível do motor; a versão com
 * o hook montado em mode = 'normal' fica para a Task 1.13.
 */

const T0 = new Date('2026-11-22T12:00:00.000Z').getTime();

/** Sequência determinística (LCG) de ticks intercalando mercados. */
function tickSequence(n: number, seed: number, syms: string[]): Array<{ sym: string; digit: number }> {
  let x = seed >>> 0;
  const out: Array<{ sym: string; digit: number }> = [];
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out.push({ sym: syms[i % syms.length], digit: (x >>> 16) % 10 });
  }
  return out;
}

function run(config: Partial<BotConfig>, ticks: Array<{ sym: string; digit: number }>, withSnapshot: boolean) {
  vi.setSystemTime(T0);
  const engine = createEngine({ exec: 'auto', autoOn: true, paperMode: true, tradeCooldownMs: 0, stopLoss: 1000, stopWin: 1000, ...config });
  const queue: string[] = [];
  let snapshots = 0;
  engine.onAutoTrade((kind) => {
    if (withSnapshot) { engine.getAiSnapshot(kind); snapshots++; }
    // Como o hook: a execução sai do callback (setTimeout 0) e roda depois do tick.
    queue.push(kind);
  });
  ticks.forEach(({ sym, digit }, i) => {
    vi.setSystemTime(T0 + (i + 1) * 1000);
    engine.processTick(sym, 100 + digit / 100, digit);
    while (queue.length) {
      const kind = queue.shift()!;
      const prep = engine.prepareTrade(kind);
      if (!prep) continue;
      const res = engine.simulateTrade(kind);
      if (!res) { engine.abortPendingTrade('sem ticks'); continue; }
      engine.settleContract(res.profit, res.isLoss, kind, res.exitDig, res.audit);
    }
  });
  const st = engine.getState();
  return { trades: st.trades as TradeLog[], pnl: st.pnl, config: engine.getConfig(), snapshots };
}

const SCENARIOS: Array<{ name: string; config: Partial<BotConfig>; syms: string[] }> = [
  { name: 'over + VL consecutivo', config: { mode: 'over', digit: 2, vlOn: true, vlQty: 2 }, syms: ['R_100'] },
  { name: 'under + VL acumulado + recuperação', config: { mode: 'under', digit: 7, vlOn: true, vlMode: 'accum', vlQty: 3, vlWindow: 10, postLossOn: true, recoverDelay: 500 }, syms: ['R_100'] },
  { name: 'differ dígito dinâmico', config: { mode: 'differ', differDynamicDigit: true, vlOn: true, vlQty: 1 }, syms: ['R_100'] },
  { name: 'combo multi-mercado', config: { mode: 'combo', multiOn: true, vlOn: true, vlQty: 2 }, syms: MARKETS.map(m => m.sym) },
  { name: 'differ auto-dígito sob foco', config: { mode: 'differ', differAutoDigit: true, multiOn: true, vlOn: true, vlFocusOnly: true, vlQty: 2 }, syms: ['R_100', 'R_50', 'R_25'] },
];

describe('BearBot2Engine — paridade do modo normal com getAiSnapshot', () => {
  let fetchStub: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    fetchStub = vi.fn();
    vi.stubGlobal('fetch', fetchStub);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  for (const sc of SCENARIOS) {
    it(`mesma lista de trades com e sem snapshot · ${sc.name}`, () => {
      const ticks = tickSequence(600, 42, sc.syms);
      const plain = run(sc.config, ticks, false);
      const withAi = run(sc.config, ticks, true);

      expect(plain.trades.length).toBeGreaterThan(0);
      expect(withAi.snapshots).toBeGreaterThan(0);
      expect(withAi.trades).toEqual(plain.trades);
      expect(withAi.pnl).toBe(plain.pnl);
      expect(withAi.config).toEqual(plain.config);
      expect(fetchStub).not.toHaveBeenCalled();
    });
  }
});

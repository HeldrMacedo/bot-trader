import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createEngine } from '../app/services/BearBot2Engine';
import { buildJevState, type AiSnapshot } from '../app/services/ai/shared/jevState';

/**
 * Task 1.12 — getAiSnapshot(kind): snapshot numérico só leitura para a IA (Shadow).
 * Ver ARQUITETURA_IA.md seções 5.1 e 6.
 */

type Engine = ReturnType<typeof createEngine>;

const LISTENER_KEYS = new Set(['listeners', 'logListeners', 'autoTradeListeners']);

/** Clona todo o estado interno do motor (exceto os Sets de callbacks, que não são clonáveis). */
function internals(engine: Engine): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(engine as unknown as Record<string, unknown>)) {
    if (LISTENER_KEYS.has(k)) {
      out[k] = (v as Set<unknown>).size;
      continue;
    }
    out[k] = structuredClone(v);
  }
  return out;
}

function feed(engine: Engine, sym: string, digits: number[]) {
  digits.forEach((d, i) => {
    vi.setSystemTime(new Date('2026-11-22T12:00:00.000Z').getTime() + (i + 1) * 1000);
    engine.processTick(sym, 100 + d / 100, d);
  });
}

function loseOnce(engine: Engine) {
  expect(engine.prepareTrade('over')).not.toBeNull();
  engine.settleContract(-1, true, 'over', 0, null);
}

function winOnce(engine: Engine) {
  expect(engine.prepareTrade('over')).not.toBeNull();
  engine.settleContract(0.94, false, 'over', 7, null);
}

describe('BearBot2Engine.getAiSnapshot', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-22T12:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('retorna ativo, contrato, score, VL, sincronia, acurácia, drawdown, perdas e candidato', () => {
    const engine = createEngine({ mode: 'over', digit: 2, vlOn: true, vlQty: 3, paperMode: true, tradeCooldownMs: 0, stopLoss: 20 });
    // 20 últimos ticks: dígito 2 aparece 4 vezes (0.20); 0,1,2 perdem no OVER 2.
    const digits = [5, 6, 7, 8, 9, 3, 4, 5, 6, 7, 2, 2, 2, 2, 5, 6, 7, 1, 0, 1];
    feed(engine, 'R_100', digits);

    const snap: AiSnapshot = engine.getAiSnapshot('over');
    expect(snap.symbol).toBe('R_100');
    expect(snap.displayName).toBe('Volatilidade 100');
    expect(snap.kind).toBe('over');
    expect(snap.barrier).toBe(2);
    expect(snap.opportunityScore).toBe(engine.getState().marketIntel['R_100'].opportunityScore);
    // VL consecutivo: ...1,0,1 são três perdas seguidas.
    expect(snap.virtualLossCount).toBe(3);
    expect(snap.virtualLossTrigger).toBe(3);
    expect(snap.digitFreqDeviation).toBeCloseTo(0.1, 9);
    expect(snap.crossMarketSync).toBe(engine.getState().marketIntel['R_100'].syncScore);
    // Acerto virtual: fração de dígitos que venceriam OVER 2. Recente = últimos 20, sessão = buffer.
    const wins = digits.filter(d => d > 2).length;
    expect(snap.recentVirtualAccuracy).toBeCloseTo(wins / 20, 9);
    expect(snap.sessionVirtualAccuracy).toBeCloseTo(wins / 20, 9);
    expect(snap.sessionDrawdown).toBe(0);
    expect(snap.consecutiveLosses).toBe(0);
    expect(snap.candidate).toBe('single');
    expect(snap.isPaper).toBe(true);
  });

  it('recente e sessão divergem quando o buffer é maior que 20 ticks', () => {
    const engine = createEngine({ mode: 'over', digit: 2, vlOn: false, tradeCooldownMs: 0 });
    const old = new Array(20).fill(9); // 20 vitórias antigas
    const recent = new Array(20).fill(0); // 20 perdas recentes
    feed(engine, 'R_100', [...old, ...recent]);
    const snap = engine.getAiSnapshot('over');
    expect(snap.recentVirtualAccuracy).toBe(0);
    expect(snap.sessionVirtualAccuracy).toBeCloseTo(0.5, 9);
  });

  it('conta perdas consecutivas a partir do trade mais recente', () => {
    const engine = createEngine({ mode: 'over', digit: 2, paperMode: true, tradeCooldownMs: 0 });
    loseOnce(engine);
    winOnce(engine);
    loseOnce(engine);
    loseOnce(engine);
    expect(engine.getAiSnapshot('over').consecutiveLosses).toBe(2);
  });

  it('drawdown é a queda desde o pico do PnL, como fração da base informada', () => {
    const engine = createEngine({ mode: 'over', digit: 2, paperMode: true, tradeCooldownMs: 0, stake: 1, gale: 1, stopLoss: 20 });
    // +0.94 (pico) → -1 → -1: PnL -1.06, queda de 2.00 desde o pico.
    winOnce(engine);
    loseOnce(engine);
    loseOnce(engine);
    expect(engine.getAiSnapshot('over', 100).sessionDrawdown).toBeCloseTo(0.02, 9);
    // Sem base informada: fração do Stop Loss configurado.
    expect(engine.getAiSnapshot('over').sessionDrawdown).toBeCloseTo(0.1, 9);
  });

  it('combo: candidato combo e barreira OVER do combo', () => {
    const engine = createEngine({ mode: 'combo', comboUnder: 4, comboOver: 5, tradeCooldownMs: 0 });
    feed(engine, 'R_100', [1, 2, 3, 5, 5, 6]);
    const snap = engine.getAiSnapshot('combo');
    expect(snap.kind).toBe('combo');
    expect(snap.candidate).toBe('combo');
    expect(snap.barrier).toBe(5);
  });

  it('no onAutoTrade mantém a contagem de VL do gatilho (o motor zera o VL antes de avisar)', () => {
    const engine = createEngine({ mode: 'over', digit: 2, vlOn: true, vlQty: 3, exec: 'auto', autoOn: true, paperMode: true, tradeCooldownMs: 0 });
    const seen: AiSnapshot[] = [];
    engine.onAutoTrade(kind => { seen.push(engine.getAiSnapshot(kind)); });
    feed(engine, 'R_100', [5, 6, 0, 1, 0]);
    expect(seen).toHaveLength(1);
    expect(seen[0].virtualLossCount).toBe(3);
    expect(seen[0].virtualLossTrigger).toBe(3);
    expect(engine.getState().vlCount).toBe(0);
    const st = buildJevState(seen[0]);
    expect(st.virtual_loss).toBe('gatilho atingido agora, 3 de 3 perdas virtuais');
  });

  it('não altera nenhum estado interno e não chama notify', () => {
    const engine = createEngine({
      mode: 'differ', differDynamicDigit: true, vlOn: true, vlQty: 2, multiOn: true,
      paperMode: true, tradeCooldownMs: 0,
    });
    const digits = Array.from({ length: 70 }, (_, i) => (i * 7 + 3) % 10);
    feed(engine, 'R_100', digits);
    feed(engine, 'R_50', digits.slice().reverse());
    loseOnce(engine);

    const subscriber = vi.fn();
    engine.subscribe(subscriber);
    subscriber.mockClear();
    const notifySpy = vi.spyOn(engine as unknown as { notify: () => void }, 'notify');
    const fetchStub = vi.fn();
    vi.stubGlobal('fetch', fetchStub);
    const timeoutSpy = vi.spyOn(globalThis, 'setTimeout');

    try {
      const before = internals(engine);
      const stateBefore = structuredClone(engine.getState());
      const configBefore = structuredClone(engine.getConfig());
      vi.setSystemTime(new Date('2026-11-22T13:00:00.000Z'));
      for (const kind of ['differ', 'over', 'under', 'combo']) engine.getAiSnapshot(kind);
      engine.getAiSnapshot('differ', 250);

      expect(internals(engine)).toEqual(before);
      expect(engine.getState()).toEqual(stateBefore);
      expect(engine.getConfig()).toEqual(configBefore);
      expect(notifySpy).not.toHaveBeenCalled();
      expect(subscriber).not.toHaveBeenCalled();
      expect(fetchStub).not.toHaveBeenCalled();
      expect(timeoutSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      timeoutSpy.mockRestore();
    }
  });

  it('o snapshot alimenta buildJevState e gera um state válido', () => {
    const engine = createEngine({ mode: 'differ', digit: 7, vlOn: true, vlQty: 3, paperMode: true, tradeCooldownMs: 0 });
    feed(engine, 'R_75', Array.from({ length: 30 }, (_, i) => (i * 3) % 10));
    engine.updateConfig({ activeSym: 'R_75' });
    const snap = engine.getAiSnapshot('differ');
    const st = buildJevState(snap);
    expect(Object.keys(st).sort()).toEqual([
      'candidate_entry', 'consecutive_losses', 'contract', 'cross_market_sync', 'market',
      'opportunity', 'recent_digits_pattern', 'recent_virtual_accuracy', 'session_drawdown', 'virtual_loss',
    ]);
    for (const v of Object.values(st)) {
      expect(typeof v).toBe('string');
      expect(v.length).toBeGreaterThan(0);
    }
    expect(st.market).toBe('Volatilidade 75');
    expect(st.contract).toBe('DIFFER contra o dígito 7');
    expect(st.candidate_entry).toBe('simples');
    for (const n of [snap.opportunityScore, snap.digitFreqDeviation, snap.crossMarketSync,
      snap.recentVirtualAccuracy, snap.sessionVirtualAccuracy, snap.sessionDrawdown]) {
      expect(Number.isFinite(n)).toBe(true);
    }
  });
});

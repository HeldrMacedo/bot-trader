// Dívidas 41, 49, 50, 51, 52 e 54 do laboratório (2026-12-18).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { PatternBook, patternId, type BookCfg, type EntryInput } from '../app/services/patternLab/lifecycle';
import { LabRealExecutor } from '../app/services/patternLab/realExecutor';
import type { RealEntryRequest } from '../app/services/patternLab/decision';
import { VirtualLossTracker } from '../app/services/patternLab/virtualLoss';
import { PaperLedger } from '../app/services/patternLab/ledger';
import { matchProfitRow } from '../app/services/patternLab/realJournal';
import { loadHistory } from '../app/services/patternLab/historyLoader';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { PatternLabEngine, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import type { DigitComputeInput } from '../app/services/digitLab/DigitLabAnalyzer';
import { computeDigitView } from '../app/services/digitLab/DigitLabAnalyzer';
import { DEFAULT_LAB_CONFIG, type LabConfig, type LabTradeMeta } from '../app/services/patternLab/types';
import type { RealTrade } from '../app/services/patternLab/realTradeStore';

const SYM = 'R_100', KEY = 'over:1';
const NOW = new Date(2026, 11, 18, 12).getTime();
const META = { kind: 'padrao', origins: ['manual'] } as unknown as LabTradeMeta;
const REQ: RealEntryRequest = { sym: SYM, key: KEY, pattern: 'WWWL', galeLevel: 1, kind: 'over', barrier: 1, payout: 0.2, stake: 4.41, baseStake: 1, meta: META };
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

describe('dívida 41: estouros por taxa', () => {
  const cfg: BookCfg = { ...DEFAULT_LAB_CONFIG, sprtMinEntries: 50, sprtMaxEntries: 5000, sprtDelta: 0.05, approveMaxBusts: 2, maxGales: 2 };
  const ENT = { seq: 1, now: NOW, epoch: 10 };
  const p0 = 0.5;
  const win: EntryInput = { win: true, p0, profit: 1, bust: false }, loss: EntryInput = { win: false, p0, profit: -1, bust: false };
  function run(c: BookCfg, cyclesPerBust: number, bustsWanted: number) {
    const b = new PatternBook();
    b.addManual(SYM, KEY, 'LLLL', { epochOf: () => 1, seqOf: () => 0, now: NOW }, c);
    const id = patternId(SYM, KEY, 'LLLL');
    for (let n = 0; n < bustsWanted; n++) {
      for (let i = 0; i < cyclesPerBust; i++) b.recordEntry(id, win, ENT, c);
      b.recordEntry(id, loss, ENT, c); b.recordEntry(id, loss, ENT, c);
      b.recordEntry(id, { ...loss, bust: true }, ENT, c);
    }
    return b.get(id)!;
  }
  it('3 estouros em 63 ciclos, com empate de 50%, ficam abaixo da taxa esperada (12,5%): a prova segue', () => {
    const p = run({ ...cfg, sprtMinEntries: 500 }, 20, 3);
    expect([p.status, p.validation.busts]).toEqual(['em_prova', 3]);
  });
  it('3 estouros em poucos ciclos continuam reprovando', () => {
    const p = run(cfg, 2, 3);
    expect(p.status).toBe('reprovado');
    expect(p.log.at(-1)!.text).toMatch(/estouros acima do limite/);
  });
  it('mudar o gale no meio da prova não muda a conta dos ciclos já feitos', () => {
    const b = new PatternBook();
    b.addManual(SYM, KEY, 'LLLL', { epochOf: () => 1, seqOf: () => 0, now: NOW }, cfg);
    const id = patternId(SYM, KEY, 'LLLL');
    const c = { ...cfg, sprtMinEntries: 4000, sprtDelta: 0.001 };
    for (let i = 0; i < 24; i++) b.recordEntry(id, { ...win, maxGales: 2 }, ENT, c); // 24 × 12,5% = 3 esperados
    const now = { ...c, maxGales: 0 };                                              // recalculando tudo daria 12
    for (let i = 0; i < 3; i++) b.recordEntry(id, { ...loss, bust: true, maxGales: 2 }, ENT, now);
    expect(b.get(id)!.status).toBe('em_prova');
    b.recordEntry(id, { ...loss, bust: true, maxGales: 2 }, ENT, now);
    expect(b.get(id)!.status).toBe('reprovado');
  });
  it('limite 0 continua sendo nenhum estouro', () => {
    expect(run({ ...cfg, approveMaxBusts: 0, sprtMinEntries: 500 }, 40, 1).status).toBe('reprovado');
  });
});

describe('dívida 49: stop loss olha o stake da entrada', () => {
  function executor(limits: { stopWin: number; stopLoss: number; pnlToday: number }) {
    const buy = vi.fn(async () => ({ contractId: 1 }));
    const aborted = vi.fn();
    const ex = new LabRealExecutor({
      port: { buy, watch: () => () => {} },
      sink: { recordRealResult: vi.fn(), realAborted: aborted, recordLateRealResult: vi.fn() },
      journal: { open: async () => 'p', bought: async () => {}, failed: async () => {}, settle: async () => true, block: () => null },
      recheck: vi.fn(), accountId: () => 'CR1', lockedBy: () => null, leaseHeld: () => true, limits: () => limits, entryBlock: () => null,
    });
    return { ex, buy, aborted };
  }
  it('recusa na porta e no envio a entrada que passaria do stop', async () => {
    const t = executor({ stopWin: 20, stopLoss: 20, pnlToday: -16 });
    expect(t.ex.gate(4)).toBeNull();           // perder 4 chega exatamente ao stop
    expect(t.ex.gate(4.41)).toMatch(/passaria do Stop Loss/);
    expect(t.ex.fire(REQ)).toBe(true);
    await flush();
    expect(t.buy).not.toHaveBeenCalled();
    expect(t.aborted).toHaveBeenCalledWith({ late: false, reason: expect.stringMatching(/passaria do Stop Loss/) });
    t.ex.dispose();
  });

  it('gale que não cabe no stop: o ciclo acaba em vez de ficar preso', () => {
    const t = engine({ stopLoss: 2.5 });
    const bridge: RealBridge = { fire: () => true, gate: () => null, available: () => null, account: () => 'CR1' };
    t.e.setRealBridge(bridge);
    expect(t.e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' })).toEqual({ ok: true });
    t.e.requestMode('REAL');
    expect(t.e.requestMode('REAL', { confirmUnvalidated: true })).toEqual({ ok: true, applied: true });
    t.feed([5, 5, 5, 0]);
    expect(t.e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: 0, exitDigit: 0, account: 'CR1', contractId: 9 })).not.toBeNull();
    expect(t.e.getView().exec.galeLevel).toBe(1); // próximo stake 2,10: perder iria a −3,10
    t.feed([5]);
    expect(t.e.getView().exec).toMatchObject({ galeLevel: 0, gateReason: expect.stringMatching(/passaria do Stop Loss/) });
  });
});

describe('dívida 49: contadores e workers', () => {
  it('loss virtual esquece padrão que saiu do livro', () => {
    const vl = new VirtualLossTracker({ vlOn: true, vlMode: 'consec', vlQty: 3, vlWindow: 10, vlAfter: 'analyze' });
    vl.recordVirtual('a', false); vl.recordVirtual('b', false);
    vl.forget('a');
    expect(vl.list().map(x => x.id)).toEqual(['b']);

    const t = engine({ vlOn: true });
    const internals = t.e as unknown as { vl: VirtualLossTracker };
    t.e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: 'WWWL' }] }));
    const book = (t.e as unknown as { book: PatternBook }).book;
    book.addManual(SYM, KEY, 'LLLL', { epochOf: () => 1, seqOf: () => 0, now: NOW }, t.e.getConfig());
    t.feed([5]);
    const id = patternId(SYM, KEY, 'LLLL');
    internals.vl.recordVirtual(id, false);
    expect(t.e.removePattern(id)).toBe(true);
    t.feed([5]);
    expect(internals.vl.list().map(x => x.id)).not.toContain(id);

    // formação barrada ainda esperando o tick seguinte quando o padrão sai do livro
    book.addManual(SYM, KEY, 'LLLL', { epochOf: () => 1, seqOf: () => 0, now: NOW }, t.e.getConfig());
    t.feed([5]);
    (t.e as unknown as { vlPending: Record<string, string[]> }).vlPending[SYM] = [id];
    t.e.removePattern(id);
    t.feed([0]);
    expect(internals.vl.list().map(x => x.id)).not.toContain(id);
  });

  it('padrão selecionado que saiu do livro: a contagem acaba quando a seleção muda, mesmo se ele voltar antes do próximo tick', () => {
    const t = engine({ vlOn: true });
    const { vl, book } = t.e as unknown as { vl: VirtualLossTracker; book: PatternBook };
    const add = () => book.addManual(SYM, KEY, 'LLLL', { epochOf: () => 1, seqOf: () => 0, now: NOW }, t.e.getConfig());
    const id = patternId(SYM, KEY, 'LLLL');
    add();
    t.e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' });
    t.feed([5]);
    vl.recordVirtual(id, false);
    t.e.removePattern(id);
    t.feed([5]);
    expect(vl.progress(id).count).toBe(1); // ainda é o alvo
    t.e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    add();
    t.feed([5]);
    expect(vl.progress(id).count).toBe(0);
  });

  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('worker de dígitos quebrado: um cálculo por vez, com a tela livre entre eles', async () => {
    class Broken { constructor() { throw new Error('bloqueado'); } }
    vi.stubGlobal('Worker', Broken);
    vi.resetModules();
    const r = await import('../app/services/digitLab/digitRunner');
    const order: string[] = [];
    const input = (sym: string): DigitComputeInput => ({ sym, digits: [5, 8, 7, 9, 5, 8, 7], keys: [KEY], payouts: { [KEY]: 0.2 }, fixed: false, galeMult: 2, maxGales: 1, z: 1.96, minCycles: 1 });
    const jobs = ['A', 'B', 'C'].map(s => r.runDigitCompute(input(s)).then(v => { order.push(v.sym); setTimeout(() => order.push(`livre ${s}`), 0); }));
    await Promise.all(jobs);
    expect(order.filter(x => x.length === 1)).toEqual(['A', 'B', 'C']);
    expect(order).toContain('livre A');
    expect(order.indexOf('livre A')).toBeLessThan(order.indexOf('C'));
  });
});

describe('dívida 50: registro REAL e papel', () => {
  const trade = (contractId: number, profit: number): RealTrade => ({
    contractId, t: new Date(NOW).toISOString(), mode: 'REAL', sym: SYM, key: KEY, pattern: 'WWWL', galeLevel: 0, baseStake: 1, stake: 1,
    payout: 0.2, entryDigit: 1, exitDigit: 2, result: profit > 0 ? 'WIN' : 'LOSS', profit, meta: META,
  });
  it('lucro antigo sem conta não compensa a perda da conta no stop; prejuízo antigo conta', () => {
    const t = engine();
    t.e.loadRealTrades('CR1', [trade(-1, 15), trade(7, -18)]);
    expect(t.e.realLimits().pnlToday).toBe(-18);
    t.e.loadRealTrades('CR3', [trade(-1, 15), trade(-2, -10), trade(7, -16)]);
    expect(t.e.realLimits()).toMatchObject({ pnlToday: -26, pnlForWin: -11 });
    t.e.loadRealTrades('CR2', [trade(-1, -5), trade(8, -3)]);
    expect(t.e.realLimits().pnlToday).toBe(-8);
  });

  it('resumo por dia que não bate com os registros é refeito', () => {
    const a = new PaperLedger(100);
    a.add({ ...trade(1, -1), mode: 'PAPEL' });
    a.add({ ...trade(2, 0.2), mode: 'PAPEL' });
    const snap = a.snapshot();
    snap.days![0][1][0][1] = { entries: 9, wins: 9, losses: 0, pnl: 50 };
    const b = new PaperLedger(100);
    b.restore(snap);
    expect(b.summaryToday(NOW)).toEqual({ entries: 2, wins: 1, losses: 1, pnl: -0.8 });
  });

  it('resumo por dia: exatamente 2.000 registros completos também são refeitos', () => {
    const a = new PaperLedger(5000);
    for (let i = 0; i < 2000; i++) a.add({ ...trade(i + 1, -1), mode: 'PAPEL' });
    const snap = a.snapshot();
    snap.days![0][1][0][1] = { entries: 9, wins: 9, losses: 0, pnl: 50 };
    const b = new PaperLedger(5000);
    b.restore(snap);
    expect(b.summaryToday(NOW).entries).toBe(2000);
  });

  const pend = { id: 'a', account: 'CR1', contractId: null, openedAt: NOW, req: { ...REQ, stake: 1 } };
  const row = (id: number, digit: number) => ({
    contract_id: id, contract_type: 'DIGITOVER', underlying_symbol: SYM, buy_price: 1, sell_price: 1.2,
    purchase_time: NOW / 1000, sell_time: NOW / 1000 + 2, shortcode: `DIGITOVER_R_100_1.20_${NOW / 1000}_1T_${digit}_0`,
  });
  it('extrato: a barreira desempata; contrato único de outra barreira não é aceito nem descartado', () => {
    expect(matchProfitRow(pend, [row(1, 3), row(2, 1)], new Set())).toMatchObject({ kind: 'settled', contractId: 2 });
    expect(matchProfitRow(pend, [row(1, 3)], new Set())).toEqual({ kind: 'ambiguous' });
    expect(matchProfitRow(pend, [{ ...row(3, 1), shortcode: 'formato novo' }], new Set())).toMatchObject({ kind: 'settled', contractId: 3 });
  });
});

describe('dívidas 51 e 52: análise de dígitos', () => {
  it('a primeira coleta de payouts refaz a análise uma vez por volatilidade, não uma por contrato', async () => {
    const compute = vi.fn(async (i: DigitComputeInput) => computeDigitView(i));
    const contracts = [1, 2, 3, 4].map(d => ({ id: `c${d}`, kind: 'over' as const, digit: d, enabled: true }));
    const t = engine({ contracts }, compute);
    await flush();
    const before = compute.mock.calls.length;
    for (const d of [1, 2, 3]) { t.e.setPayout(SYM, `over:${d}`, 0.2); await flush(); t.feed([5]); await flush(); }
    expect(compute.mock.calls.length).toBe(before);
    t.e.setPayout(SYM, 'over:4', null);  // o último não tem cotação: a espera acaba do mesmo jeito
    await flush();
    expect(compute.mock.calls.length).toBe(before + 1);
    expect(compute.mock.calls.at(-1)![0].payouts).toEqual({ 'over:1': 0.2, 'over:2': 0.2, 'over:3': 0.2, 'over:4': null });
  });

  it('o aviso de histórico curto usa o tamanho de agora, também com a análise em andamento', () => {
    const t = engine({}, () => new Promise(() => {}));
    expect(t.e.getView().digits[SYM]).toMatchObject({ ticks: 0, historySize: 400, neededTicks: 13000 });
    t.feed([1, 2, 3]);
    expect(t.e.getView().digits[SYM].historySize).toBe(403);
  });
});

describe('dívida 54: páginas antigas que faltam', () => {
  const source = (first: number, last: number) => vi.fn(async (r: { sym: string; end: number | 'latest'; count: number }) => {
    const end = r.end === 'latest' ? last : Math.min(r.end, last);
    const from = Math.max(first, end - Math.min(r.count, 2000) + 1);
    const times = Array.from({ length: Math.max(0, end - from + 1) }, (_, i) => from + i);
    return { times, prices: times };
  });
  const toDigit = (p: number) => p % 10;

  it('histórico aumentado na config: completa para trás, sem buraco', async () => {
    const store = memoryTickStore();
    await loadHistory(SYM, { fetch: source(1, 9000), store, toDigit, nowEpoch: () => 9000 }, { historyMax: 2000 });
    const r = await loadHistory(SYM, { fetch: source(1, 9010), store, toDigit, nowEpoch: () => 9010 }, { historyMax: 6000 });
    expect([r.length, r[0].epoch, r.at(-1)!.epoch]).toEqual([6000, 3011, 9010]);
    for (let i = 1; i < r.length; i++) expect(r[i].epoch).toBe(r[i - 1].epoch + 1);
  });

  it('sem mais ticks na Deriv: não repete o pedido nas próximas cargas', async () => {
    const store = memoryTickStore();
    const load = (f: ReturnType<typeof source>) => loadHistory(SYM, { fetch: f, store, toDigit, nowEpoch: () => 9000 }, { historyMax: 6000 });
    await store.append([{ sym: SYM, epoch: 9000, digit: 0 }]);
    const a = source(8000, 9000), b = source(8000, 9000);
    expect(await load(a)).toHaveLength(1001);
    expect(a).toHaveBeenCalledTimes(3); // lacuna, página antiga e a resposta vazia que confirma o fim
    await load(b);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('página curta ou sem dígito não é o fim: a próxima carga segue pedindo', async () => {
    const store = memoryTickStore();
    await store.append([{ sym: SYM, epoch: 9000, digit: 0 }]);
    const full = source(1, 9000);
    const short = vi.fn((r: Parameters<typeof full>[0]) => full({ ...r, count: Math.min(r.count, 700) }));
    expect(await loadHistory(SYM, { fetch: short, store, toDigit, nowEpoch: () => 9000 }, { historyMax: 6000 })).toHaveLength(6000);

    const other = memoryTickStore();
    await other.append([{ sym: SYM, epoch: 9000, digit: 0 }]);
    await loadHistory(SYM, { fetch: full, store: other, toDigit: (p) => (p < 8956 ? null : p % 10), nowEpoch: () => 9000 }, { historyMax: 6000 });
    expect(await loadHistory(SYM, { fetch: full, store: other, toDigit, nowEpoch: () => 9000 }, { historyMax: 6000 })).toHaveLength(6000);
  });

  it('lacuna com o laboratório ligado: só a lacuna, sem páginas antigas nem o que o LIMPAR apagou', async () => {
    const store = memoryTickStore();
    await store.append([{ sym: SYM, epoch: 8999, digit: 9 }]);
    const f = source(1, 9000);
    const r = await loadHistory(SYM, { fetch: f, store, toDigit, nowEpoch: () => 9000, after: 8998, gapOnly: true }, { historyMax: 6000 });
    expect(f).toHaveBeenCalledTimes(1);
    expect(r.map(t => t.epoch)).toEqual([8999, 9000]);
  });
});

function engine(over: Partial<LabConfig> = {}, digitCompute?: (i: DigitComputeInput) => Promise<ReturnType<typeof computeDigitView>>) {
  let epoch = 1000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, exec: 'manual', contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], ...over },
    { store: memoryTickStore(), now: () => NOW, seed: 7, digitCompute },
  );
  e.seed(SYM, Array.from({ length: 400 }, (_, i) => ({ sym: SYM, epoch: epoch++, digit: [5, 6, 7, 8][i % 4] })));
  if (!digitCompute) e.setPayout(SYM, KEY, 0.2);
  return { e, feed: (ds: number[]) => ds.forEach(d => e.onTick({ sym: SYM, epoch: epoch++, digit: d })) };
}

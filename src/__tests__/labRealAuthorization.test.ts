// Autorização de cada ordem REAL do laboratório (exec-plan 2026-12-15, execução REAL): R01, R02, R04, R11.
import { describe, it, expect } from 'vitest';
import { PatternLabEngine, DIGIT_REAL_NEEDS_APPROVED, AUTO_REAL_NEEDS_APPROVED, REAL_ACCOUNT_CHANGED, REAL_ACCOUNT_OFFLINE, REAL_NO_PAYOUT, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import { LabRealExecutor, type SettledContract } from '../app/services/patternLab/realExecutor';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import { patternId } from '../app/services/patternLab/lifecycle';
import type { RealEntryRequest } from '../app/services/patternLab/decision';

const SYM = 'R_100', OTHER = 'R_75', KEY = 'over:1', SEQ = '587';
const BLOCK = [5, 8, 7, 9];            // 587 em Over 1 é consistente nos três períodos
const FORM = [1, 5, 8, 7];             // dígito neutro + formação
const NOW = Date.UTC(2026, 11, 15, 12);
const LOSS = { win: false, profit: -1, stake: 1, payout: null, entryDigit: 7, exitDigit: 0 };

function make(over: Partial<LabConfig> = {}) {
  let epoch = 1000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, analysisMode: 'digits', digitMinCycles: 1, autoMaxBusts: 99, autoMaxLossStreak: 99,
      contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], ...over },
    { store: memoryTickStore(), now: () => NOW, seed: 7 },
  );
  const book = (e as unknown as { book: { get(id: string): any } }).book;
  for (const sym of [SYM, OTHER]) {
    e.seed(sym, Array.from({ length: 300 }, () => BLOCK).flat().map(d => ({ sym, epoch: epoch++, digit: d })));
    // como a coleta: todo contrato tem resposta, com ou sem cotação
    for (const c of over.contracts ?? []) if (`${c.kind}:${c.digit}` !== KEY) e.setPayout(sym, `${c.kind}:${c.digit}`, null);
    e.setPayout(sym, KEY, 0.2);
    e.onTick({ sym, epoch: epoch++, digit: 5 }); // primeira análise: indica 587
    const p = book.get(patternId(sym, KEY, SEQ));
    Object.assign(p, { status: 'aprovado', approval: { at: 0, entries: 150, accuracy: 148 / 150 } });
    Object.assign(p.validation, { entries: 150, wins: 148, losses: 2 });
  }
  const feed = (sym: string, ds: number[]) => ds.forEach(d => e.onTick({ sym, epoch: epoch++, digit: d }));
  return { e, feed };
}

function withBridge(over: Partial<LabConfig> = {}) {
  const lab = make(over);
  const fired: RealEntryRequest[] = [];
  let account: string | null = 'CR1';
  const bridge: RealBridge = {
    fire: (r) => { fired.push(r); return true; }, gate: () => null, available: () => (account ? null : 'Conecte uma conta para operar no real.'),
    account: () => account,
  };
  lab.e.setRealBridge(bridge);
  return { ...lab, fired, setAccount: (a: string | null) => { account = a; }, stakes: () => fired.map(f => f.stake) };
}
const armManual = (t: ReturnType<typeof withBridge>) => {
  expect(t.e.requestMode('REAL')).toEqual({ ok: true, applied: true });
  expect(t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ })).toEqual({ ok: true });
};
const exec = (e: PatternLabEngine) => e.getView().exec;

describe('R01 — o REAL vale só para a conta confirmada', () => {
  it('troca com entrada aberta: a ordem anterior liquida, o ciclo acaba e nada mais sai', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(exec(t.e).mode).toBe('REAL');           // a entrada aberta ainda é da conta anterior
    expect(t.e.recordRealResult(LOSS)).toMatchObject({ mode: 'REAL', result: 'LOSS' });
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', galeLevel: 0, revoked: REAL_ACCOUNT_CHANGED });
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('a ordem é recusada já no tick, antes de alguém avisar o engine da troca', () => {
    const t = withBridge();
    armManual(t);
    t.setAccount('CR2');
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([]);
    expect(exec(t.e).gateReason).toBe(REAL_ACCOUNT_CHANGED);
  });

  it('canal de trading fora do ar só segura a ordem: de volta, o REAL segue confirmado', () => {
    const t = withBridge();
    armManual(t);
    t.setAccount(null);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([]);
    expect(exec(t.e)).toMatchObject({ mode: 'REAL', gateReason: REAL_ACCOUNT_OFFLINE });
    t.setAccount('CR1');
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('troca entre níveis do gale: volta ao papel na hora', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    expect(exec(t.e).galeLevel).toBe(1);
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', galeLevel: 0 });
  });

  it('troca com REAL pendente: o pedido é descartado e não vale no fim do ciclo', () => {
    const t = withBridge();
    t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ });
    t.feed(SYM, FORM);                              // papel com entrada aberta
    expect(t.e.requestMode('REAL')).toEqual({ ok: true, applied: false });
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    t.feed(SYM, [9]);                               // papel ganha: ciclo termina
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', pendingMode: null });
  });

  it('troca com REAL pendente sem aviso: a conta é conferida quando o pedido vai valer', () => {
    const t = withBridge();
    t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ });
    t.feed(SYM, FORM);
    t.e.requestMode('REAL');
    t.setAccount('CR2');
    t.feed(SYM, [9]);
    expect(exec(t.e).mode).toBe('PAPEL');
  });

  it('canal cai com o REAL pendente: o pedido vale no fim do ciclo e só a ordem espera o canal', () => {
    const t = withBridge();
    t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ });
    t.feed(SYM, FORM);
    t.e.requestMode('REAL');
    t.setAccount(null);
    t.feed(SYM, [9]);                               // papel termina com o canal fora do ar
    expect(exec(t.e).mode).toBe('REAL');
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([]);
    t.setAccount('CR1');
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('não dá para reconfirmar enquanto a ordem da conta anterior está aberta; depois dá', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(t.e.requestMode('REAL')).toEqual({ ok: false, reason: 'Espere a ordem da conta anterior liquidar.' });
    t.e.recordRealResult(LOSS);
    expect(t.e.requestMode('REAL')).toEqual({ ok: true, applied: true });
    expect(exec(t.e).revoked).toBeNull();
  });

  it('sem REAL ligado nem pedido, revogar não muda nada', () => {
    const t = withBridge();
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(exec(t.e)).toMatchObject({ mode: 'PAPEL', revoked: null });
  });
});

describe('R02 — cada ordem REAL exige aprovação e margem positiva', () => {
  const book = (e: PatternLabEngine) => (e as unknown as { book: { get(id: string): any } }).book.get(patternId(SYM, KEY, SEQ));
  const breaks: [string, (e: PatternLabEngine) => void][] = [
    ['removido do livro', (e) => { e.removePattern(patternId(SYM, KEY, SEQ)); }],
    ['SUSPENSO', (e) => { book(e).status = 'suspenso'; }],
    ['EM QUEDA', (e) => { book(e).status = 'em_queda'; }],
    ['margem negativa (payout 0,01)', (e) => { e.setPayout(SYM, KEY, 0.01); }],
  ];

  it.each(breaks)('manual de dígitos no gale 1, %s: não reentra e o ciclo termina com motivo', (_n, breakIt) => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    breakIt(t.e);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
    expect(exec(t.e)).toMatchObject({ mode: 'REAL', galeLevel: 0, gateReason: DIGIT_REAL_NEEDS_APPROVED });
    expect(t.e.getView().paper.selection).toMatchObject({ pattern: SEQ }); // o alvo não é trocado
  });

  it.each(breaks)('automático no gale 1, %s: não reentra', (_n, breakIt) => {
    const t = withBridge({ exec: 'auto' });
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    breakIt(t.e);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
    expect(exec(t.e).galeLevel).toBe(0);
  });

  it('margem exatamente zero também barra', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    (t.e as unknown as { validatedMetrics(): unknown }).validatedMetrics = () => ({ accuracy: 0.9, wilson: 0.8, margin: 0, expectation: 0 });
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('padrão que continua aprovado reentra no gale', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1, 2.1]);
  });

  it('o texto do automático é o dele', () => { expect(AUTO_REAL_NEEDS_APPROVED).toMatch(/APROVADO/); });
});

describe('R04 — o stop lê o resultado na hora', () => {
  async function withExecutor(cfg: Partial<LabConfig>) {
    const t = make({ exec: 'auto', maxGales: 0, ...cfg });
    const bought: string[] = [];
    let settle: (c: SettledContract) => void = () => {};
    const ex = new LabRealExecutor({
      port: {
        buy: async (p) => { bought.push(p.sym); return { contractId: bought.length }; },
        watch: (_id, cb) => { settle = cb; return () => {}; },
      },
      sink: {
        recordRealResult: (r) => { t.e.recordRealResult(r); }, realAborted: (o) => t.e.realAborted(o),
        recordLateRealResult: (r) => { t.e.recordLateRealResult(r); },
      },
      journal: { open: async () => 'p', bought: async () => {}, failed: async () => {}, settle: async () => true, block: () => null }, recheck: () => {},
      leaseHeld: () => true, accountId: () => 'CR1', lockedBy: () => null, limits: () => t.e.realLimits(), entryBlock: () => t.e.realEntryBlock(),
    });
    t.e.setRealBridge(ex);
    t.e.requestMode('REAL');
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    return { ...t, bought, flush, settle: (profit: number) => settle({ profit, buyPrice: 1, entryDigit: 7, exitDigit: profit > 0 ? 9 : 0, raw: {} }) };
  }

  it.each([['loss', { stopLoss: 1 }, -1], ['win', { stopWin: 0.2 }, 0.2]] as const)('stop %s exato: outro mercado que dispara em seguida não compra', async (_n, cfg, profit) => {
    const t = await withExecutor(cfg);
    t.feed(SYM, FORM);
    await t.flush();
    expect(t.bought).toEqual([SYM]);
    t.settle(profit);
    t.feed(OTHER, FORM);                            // mesmo instante: nenhuma tela foi redesenhada
    await t.flush();
    expect(t.bought).toEqual([SYM]);
    expect(exec(t.e).gateReason).toMatch(/Stop (Loss|Win) do REAL do laboratório atingido/);
  });
});

describe('R11 — manual × automático não troca no meio do ciclo', () => {
  const pausing = { exec: 'auto' as const, pauseOn: true, pauseTrigger: 'losses' as const, pauseLosses: 1, pauseMinutes: 5 };

  it('gale automático em pausa: pedir manual é recusado e nenhuma ordem sai', () => {
    const t = withBridge(pausing);
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    expect(t.e.execBlock('manual')).toMatch(/Ciclo em andamento/);
    t.e.updateConfig({ exec: 'manual', stake: 3 });
    expect(t.e.getConfig()).toMatchObject({ exec: 'auto', stake: 3 }); // só a troca de execução é barrada
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
  });

  it('ordem automática em timeout: trocar para manual não deixa o resultado tardio retomar o gale', () => {
    const t = withBridge(pausing);
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.realAborted({ late: true });
    t.e.updateConfig({ exec: 'manual' });
    expect(t.e.recordLateRealResult(LOSS)).toMatchObject({ mode: 'REAL', result: 'LOSS' }); // entra no log e no stop
    expect(exec(t.e).galeLevel).toBe(0);
    t.feed(SYM, FORM);
    expect(t.stakes()).not.toContain(2.1);
    expect(t.e.realLimits().pnlToday).toBe(-1);
  });

  it('sem troca de execução, o resultado tardio segue o ciclo', () => {
    const t = withBridge({ exec: 'auto' });
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.realAborted({ late: true });
    t.e.updateConfig({ exec: 'auto', stake: 1 });
    t.e.recordLateRealResult(LOSS);
    expect(exec(t.e).galeLevel).toBe(1);
  });

  // ordem em timeout: o executor recusa outra compra até o contrato liquidar
  const lateOrder = () => {
    const t = withBridge({ exec: 'auto' });
    let busy = false;
    const fired: RealEntryRequest[] = [];
    t.e.setRealBridge({ fire: (r) => { fired.push(r); return true; }, gate: () => (busy ? 'Aguardando o contrato anterior liquidar na Deriv.' : null), available: () => null, account: () => 'CR1' });
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.realAborted({ late: true });
    busy = true;
    return { ...t, orders: () => fired.map(f => [f.sym, f.galeLevel, f.stake]), free: () => { busy = false; } };
  };

  it('config mudada com a ordem em timeout: o gale usa o stake com que o ciclo começou', () => {
    const t = lateOrder();
    t.e.updateConfig({ stake: 10 });
    t.feed(SYM, FORM);                              // recusada: o contrato anterior segue aberto
    t.free();
    t.e.recordLateRealResult(LOSS);
    t.feed(SYM, FORM);
    expect(t.orders()).toEqual([[SYM, 0, 1], [SYM, 1, 2.1]]);
  });

  it('outro padrão recusado durante o timeout não tira o ciclo da ordem tardia', () => {
    const t = lateOrder();
    t.feed(OTHER, FORM);                            // recusada
    t.free();
    t.e.recordLateRealResult(LOSS);
    expect(exec(t.e).galeLevel).toBe(1);
    t.feed(SYM, FORM);
    expect(t.orders()).toEqual([[SYM, 0, 1], [SYM, 1, 2.1]]);
  });

  it('fora de ciclo a troca vale', () => {
    const t = withBridge(pausing);
    expect(t.e.execBlock('manual')).toBeNull();
    t.e.updateConfig({ exec: 'manual' });
    expect(t.e.getConfig().exec).toBe('manual');
  });
});

describe('R05 — botão com modo velho não arma ordem no outro modo', () => {
  it('ZERAR PAPEL com REAL pendente resolve o pedido já: o botão "papel" não arma ordem real depois', () => {
    const t = withBridge();
    t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ });
    t.feed(SYM, FORM);
    expect(t.e.requestMode('REAL')).toEqual({ ok: true, applied: false });
    t.e.resetPaper();
    expect(exec(t.e)).toMatchObject({ mode: 'REAL', pendingMode: null });
    expect(t.e.selectManual({ sym: OTHER, key: KEY, pattern: SEQ }, { mode: 'PAPEL' })).toMatchObject({ ok: false });
  });

  it('clique rotulado PAPEL depois que o REAL ligou é recusado', () => {
    const t = withBridge();
    t.e.requestMode('REAL');
    expect(t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ }, { mode: 'PAPEL' }))
      .toEqual({ ok: false, reason: 'O modo mudou para REAL: confira o botão e clique de novo.' });
    expect(t.e.getView().paper.selection).toBeNull();
    expect(t.e.selectManual({ sym: SYM, key: KEY, pattern: SEQ }, { mode: 'REAL' })).toEqual({ ok: true });
  });
});

describe('R14 — disputa entre volatilidades é por mensagem de tick', () => {
  it('dois mercados que formam no mesmo epoch: entra o da primeira mensagem, mesmo com margem menor', () => {
    const t = withBridge({ exec: 'auto' });
    const p = (t.e as unknown as { book: { get(id: string): any } }).book.get(patternId(OTHER, KEY, SEQ));
    Object.assign(p.validation, { wins: 140, losses: 10 }); // margem positiva, menor que a do R_100
    t.e.requestMode('REAL');
    t.feed(SYM, FORM.slice(0, -1));
    t.feed(OTHER, FORM.slice(0, -1));
    const epoch = 1_000_000;
    t.e.onTick({ sym: OTHER, epoch, digit: 7 });
    t.e.onTick({ sym: SYM, epoch, digit: 7 });
    expect(t.fired.map(f => f.sym)).toEqual([OTHER]);
  });

  it('na mesma mensagem, vários contratos do mercado: entra a maior margem', () => {
    const t = withBridge({ exec: 'auto', autoTop: 3, contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }, { id: 'c2', kind: 'over', digit: 2, enabled: true }] });
    t.e.setPayout(SYM, 'over:2', 0.4);
    t.e.analyzeDigitsNow();
    const p = (t.e as unknown as { book: { get(id: string): any } }).book.get(patternId(SYM, 'over:2', SEQ));
    Object.assign(p, { status: 'aprovado', approval: { at: 0, entries: 150, accuracy: 148 / 150 } });
    Object.assign(p.validation, { entries: 150, wins: 148, losses: 2 });
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    expect(t.fired.map(f => f.key)).toEqual(['over:2']);
  });
});

describe('revisão 2026-12-16 — autorização que não pode sobreviver', () => {
  const WL = { sym: SYM, key: KEY, pattern: 'LLLL' };

  it('ordem de dígitos em timeout e troca para W/L: o resultado tardio só entra no log, sem gale', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.realAborted({ late: true });
    t.e.updateConfig({ analysisMode: 'wl' });
    expect(t.e.recordLateRealResult(LOSS)).toMatchObject({ mode: 'REAL', result: 'LOSS' });
    expect(exec(t.e).galeLevel).toBe(0);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1]);
    expect(t.e.realLimits().pnlToday).toBe(-1);
  });

  it.each([
    ['contrato desativado', (e: PatternLabEngine) => { e.updateConfig({ contracts: [{ id: 'c2', kind: 'under', digit: 7, enabled: true }] }); }],
    ['padrão solto pelo usuário', (e: PatternLabEngine) => { e.clearManual(); }],
  ] as const)('%s na espera do resultado tardio: o ciclo não volta', (_n, drop) => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    t.e.realAborted({ late: true });
    drop(t.e);
    expect(t.e.recordLateRealResult(LOSS)).toMatchObject({ result: 'LOSS' });
    expect(exec(t.e).galeLevel).toBe(0);
    expect(t.e.getView().paper.selection).toBeNull();
  });

  it('a confirmação do item 12 vale só para a conta em que foi dada, mesmo passando pelo PAPEL', () => {
    const t = withBridge({ analysisMode: 'wl' });
    expect(t.e.selectManual(WL)).toEqual({ ok: true });
    expect(t.e.requestMode('REAL')).toMatchObject({ ok: false, needsConfirm: true });
    expect(t.e.requestMode('REAL', { confirmUnvalidated: true })).toEqual({ ok: true, applied: true });
    t.e.requestMode('PAPEL');
    t.setAccount('CR2');
    expect(t.e.requestMode('REAL')).toMatchObject({ ok: false, needsConfirm: true });
    expect(t.e.requestMode('REAL', { confirmUnvalidated: true })).toEqual({ ok: true, applied: true });
  });

  it.each([['sem aviso ao engine', false], ['com o aviso da página', true]])('conta que muda com a confirmação aberta (%s): o "confirmar" não vale para a conta nova', (_n, told) => {
    const t = withBridge({ analysisMode: 'wl' });
    t.e.selectManual(WL);
    expect(t.e.requestMode('REAL')).toMatchObject({ needsConfirm: true });
    t.setAccount('CR2');
    if (told) t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(t.e.requestMode('REAL', { confirmUnvalidated: true })).toMatchObject({ ok: false, needsConfirm: true });
  });

  it.each([['WIN', { ...LOSS, win: true, profit: 0.42 }, 0], ['LOSS', LOSS, 2]] as const)('gale 1 em timeout e contrato desativado: o %s tardio segue o ciclo, sem repetir o nível', (_n, res, level) => {
    const t = withBridge({ exec: 'auto', contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    t.e.requestMode('REAL');
    t.feed(SYM, FORM);
    t.e.recordRealResult(LOSS);
    t.feed(SYM, FORM);
    expect(t.stakes()).toEqual([1, 2.1]);
    t.e.realAborted({ late: true });
    t.e.updateConfig({ contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: false }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    t.e.recordLateRealResult(res);
    expect(exec(t.e).galeLevel).toBe(level);
  });

  it('aviso do card aberto na conta A: confirmar depois de ligar o REAL na conta B pede de novo', () => {
    const t = withBridge({ analysisMode: 'wl' });
    t.e.requestMode('REAL');
    expect(t.e.selectManual(WL, { mode: 'REAL' })).toMatchObject({ needsConfirm: true });
    t.setAccount('CR2');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    t.e.requestMode('REAL');
    expect(t.e.selectManual(WL, { mode: 'REAL', confirmUnvalidated: true })).toMatchObject({ ok: false, needsConfirm: true });
    expect(t.e.selectManual(WL, { mode: 'REAL', confirmUnvalidated: true })).toEqual({ ok: true });
  });

  it('conta que muda com a tela em PAPEL apaga a confirmação: voltar à primeira conta pede de novo', () => {
    const t = withBridge({ analysisMode: 'wl' });
    t.e.selectManual(WL);
    t.e.requestMode('REAL');
    t.e.requestMode('REAL', { confirmUnvalidated: true });
    t.e.requestMode('PAPEL');
    t.e.revokeReal(REAL_ACCOUNT_CHANGED);
    expect(t.e.requestMode('REAL')).toMatchObject({ ok: false, needsConfirm: true });
  });

  it('payout que some com a ordem já pedida: a ordem perde a autorização no envio', () => {
    const t = withBridge();
    armManual(t);
    t.feed(SYM, FORM);
    expect(t.e.realEntryBlock()).toBeNull();
    const p = (t.e as unknown as { book: { get(id: string): any } }).book.get(patternId(SYM, KEY, SEQ));
    p.lastP0 = 1 / 1.2; // último empate conhecido: sozinho, deixaria a margem positiva
    t.e.setPayout(SYM, KEY, null);
    expect(t.e.realEntryBlock()).toBe(REAL_NO_PAYOUT);
    t.e.setPayout(SYM, KEY, 0.2);
    expect(t.e.realEntryBlock()).toBeNull();
  });
});

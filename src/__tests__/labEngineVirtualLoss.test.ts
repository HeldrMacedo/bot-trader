import { describe, it, expect } from 'vitest';
import { PatternLabEngine, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import type { RealEntryRequest } from '../app/services/patternLab/decision';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import { mulberry32 } from '../app/services/patternLab/stats';
import { patternId } from '../app/services/patternLab/lifecycle';

// over:1 → W = dígito > 1
const SYM = 'R_100', KEY = 'over:1';
const W = 5, L = 0;
const toDigits = (s: string) => s.split('').map(c => (c === 'W' ? W : L));
const random = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

let epoch = 100000;
let clock = Date.UTC(2026, 11, 10, 15, 0, 0);

function make(over: Partial<LabConfig> = {}) {
  epoch = 100000;
  clock = Date.UTC(2026, 11, 10, 15, 0, 0);
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], vlOn: true, vlQty: 2, ...over },
    { store: memoryTickStore(), now: () => clock, seed: 7 },
  );
  for (const s of [SYM, 'R_75']) e.seed(s, random(600, 5).map(d => ({ sym: s, epoch: epoch++, digit: d })));
  e.setPayout(SYM, KEY, 0.2);
  e.setPayout('R_75', KEY, 0.2);
  return e;
}
const feed = (e: PatternLabEngine, ds: number[], sym = SYM) => ds.forEach(d => { clock += 1000; e.onTick({ sym, epoch: epoch++, digit: d }); });
const paper = (e: PatternLabEngine) => e.getView().paper;
const vlOf = (e: PatternLabEngine, sym = SYM) => e.getView().exec.virtualLoss.find(v => v.sym === sym) ?? null;

describe('loss virtual — manual', () => {
  it('só entra depois de N losses virtuais do padrão travado', () => {
    const e = make();
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' }).ok).toBe(true);
    feed(e, [...toDigits('WWWL'), L]); // 1º loss virtual
    expect(paper(e).phase).toBe('waiting');
    expect(vlOf(e)).toMatchObject({ count: 1, need: 2, open: false });
    expect(e.getView().exec.status).toBe('Aguardando loss virtual: 1 de 2 (R_100)');
    feed(e, [...toDigits('WWWL'), L]); // 2º
    expect(vlOf(e)).toMatchObject({ count: 2, open: true });
    expect(paper(e).records).toHaveLength(0);
    feed(e, toDigits('WWWL')); // porta aberta: entra
    expect(paper(e).phase).toBe('pending');
    feed(e, [7]);
    expect(paper(e).records).toHaveLength(1);
    expect(paper(e).records[0].meta.vlCount).toBe(2);
  });

  it('win virtual zera o consecutivo', () => {
    const e = make();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L, ...toDigits('WWWL'), 7]);
    expect(vlOf(e)).toMatchObject({ count: 0, open: false });
  });

  it('voltar a analisar: depois do ciclo exige N de novo', () => {
    const e = make();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L, ...toDigits('WWWL'), L]);
    feed(e, [...toDigits('WWWL'), 7]); // entra e ganha
    expect(paper(e).records).toHaveLength(1);
    feed(e, toDigits('WWWL')); // porta fechou: formação virtual
    expect(paper(e).phase).toBe('waiting');
    expect(vlOf(e)).toMatchObject({ count: 0, open: false });
  });

  it('continuar operando: entra a cada formação até um estouro e depois volta a contar', () => {
    const e = make({ vlQty: 1, vlAfter: 'recover', maxGales: 0 });
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L]); // 1 loss virtual: abre
    feed(e, [...toDigits('WWWL'), 7]); // entra, ganha
    feed(e, [...toDigits('WWWL'), 7]); // segue entrando
    expect(paper(e).records).toHaveLength(2);
    feed(e, [...toDigits('WWWL'), L]); // entra e estoura (maxGales 0)
    expect(paper(e).records).toHaveLength(3);
    feed(e, toDigits('WWWL')); // porta fechada de novo
    expect(paper(e).phase).toBe('waiting');
    expect(vlOf(e)).toMatchObject({ count: 0, open: false });
  });

  it('LIMPAR de outra volatilidade não zera o contador; LIMPAR da própria zera', async () => {
    const e = make();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L]);
    await e.clearData({ sym: 'R_75' });
    expect(vlOf(e)?.count).toBe(1);
    await e.clearData({ sym: SYM });
    expect(vlOf(e)?.count ?? 0).toBe(0);
  });

  it('LIMPAR descarta a formação virtual que esperava o tick seguinte', async () => {
    const e = make();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, toDigits('WWWL')); // formação barrada, sem resultado ainda
    await e.clearData({ sym: 'R_75' });
    feed(e, [L]);
    expect(vlOf(e)?.count).toBe(1); // LIMPAR de outra volatilidade não descarta
    feed(e, toDigits('WWWL'));
    await e.clearData({ sym: SYM });
    feed(e, [L]);
    expect(vlOf(e)?.count).toBe(0);
  });

  it('LIMPAR vale na hora: tick que chega enquanto o armazenamento limpa não abre entrada', async () => {
    const e = make({ vlQty: 1 });
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), L, ...toDigits('WWW')]); // porta aberta, falta 1 tick para formar
    const cleared = e.clearData({ sym: SYM });
    feed(e, [L]);
    await cleared;
    expect(paper(e).phase).toBe('waiting');
    expect(vlOf(e)?.open).toBe(false);
  });

  it('formação descartada não se forma de novo com os mesmos ticks (padrão repetitivo)', async () => {
    const e = make({ vlQty: 1 });
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' });
    feed(e, [W, L, L, L, L]); // formação barrada pendente
    await e.clearData({ sym: SYM });
    feed(e, [L, L, L, L]); // formação inteira nova: só agora fica pendente
    expect(vlOf(e)?.count).toBe(0);
    feed(e, [L]);
    expect(vlOf(e)?.count).toBe(1);
  });

  it('LV7: trocar a regra descarta a formação virtual pendente; trocar outra config não', () => {
    const e = make();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, toDigits('WWWL'));
    e.updateConfig({ vlQty: 3 });
    feed(e, [L]);
    expect(vlOf(e)).toMatchObject({ count: 0, need: 3 });
    feed(e, toDigits('WWWL'));
    e.updateConfig({ vlAfter: 'recover', stake: 2 });
    feed(e, [L]);
    expect(vlOf(e)?.count).toBe(1);
  });

  it('desligado: entra como hoje e o log não leva contador', () => {
    const e = make({ vlOn: false });
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    feed(e, [...toDigits('WWWL'), 7]);
    expect(paper(e).records).toHaveLength(1);
    expect(paper(e).records[0].meta.vlCount ?? null).toBeNull();
    expect(e.getView().exec.virtualLoss).toEqual([]);
  });
});

describe('loss virtual — automático', () => {
  const PAT = 'LLLL';
  function makeAuto(over: Partial<LabConfig> = {}) {
    const e = make({ exec: 'auto', ...over });
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: PAT }, { sym: 'R_75', key: KEY, pattern: PAT }] }));
    const book = (e as unknown as { book: { get(id: string): any } }).book;
    for (const s of [SYM, 'R_75']) {
      const p = book.get(patternId(s, KEY, PAT));
      p.status = 'aprovado';
      p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
      p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
    }
    return e;
  }
  const lossVirtual = [L, L, L, L, L, W]; // forma LLLL, o tick seguinte (0) perde, W separa
  const ID = patternId(SYM, KEY, PAT);

  it('padrão disparado com a porta fechada não é escolhido e conta loss virtual', () => {
    const e = makeAuto();
    feed(e, lossVirtual);
    expect(paper(e).phase).not.toBe('pending');
    expect(paper(e).records).toHaveLength(0);
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ count: 1, open: false });
    feed(e, lossVirtual);
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ count: 2, open: true });
    feed(e, [L, L, L, L]);
    expect(paper(e).phase).toBe('pending');
  });

  it('LV7: trocar a regra descarta as formações pendentes do automático', () => {
    const e = makeAuto();
    feed(e, [L, L, L, L]); // LLLL barrado, sem resultado ainda
    e.updateConfig({ vlQty: 3 });
    feed(e, [L]);
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)?.count ?? 0).toBe(0);
  });

  it('formação pendente do manual não vira evento de outra volatilidade no automático', () => {
    const e = makeAuto({ vlQty: 1 });
    feed(e, lossVirtual, 'R_75'); // porta de R_75 aberta
    e.updateConfig({ exec: 'manual' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' }).ok).toBe(true);
    feed(e, toDigits('WWWL')); // formação barrada em R_100
    e.updateConfig({ exec: 'auto' });
    feed(e, [L, L, L, L, L], 'R_75'); // entra e perde: gale 1
    expect(e.getView().exec.galeLevel).toBe(1);
    feed(e, [L], 'R_75');
    expect(e.getView().exec.virtualLoss.find(v => v.id === patternId('R_75', KEY, PAT))).toMatchObject({ count: 0, open: false });
  });

  it('a lista do automático só traz padrões do livro e da família que opera', () => {
    const e = makeAuto();
    feed(e, lossVirtual);
    expect(e.getView().exec.virtualLoss).toHaveLength(1);
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.getView().exec.virtualLoss).toEqual([]);
    e.updateConfig({ analysisMode: 'wl' });
    e.removePattern(ID);
    expect(e.getView().exec.virtualLoss).toEqual([]);
  });

  it('LV5: durante o gale, a formação de outro padrão do livro conta loss virtual', () => {
    const e = makeAuto({ vlQty: 1, maxGales: 2, autoTop: 3 });
    const OTHER = 'WWWW';
    const OTHER_ID = patternId(SYM, KEY, OTHER);
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: OTHER }] }));
    const p = (e as unknown as { book: { get(id: string): any } }).book.get(OTHER_ID);
    p.status = 'aprovado';
    p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
    p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
    feed(e, lossVirtual); // LLLL abre a porta (vlQty 1)
    feed(e, [L, L, L, L, L]); // entra com LLLL e perde: gale 1
    expect(e.getView().exec.galeLevel).toBe(1);
    feed(e, [W, W, W, W, L]); // WWWW se forma no meio do gale e o tick seguinte perde
    expect(e.getView().exec.virtualLoss.find(v => v.id === OTHER_ID)).toMatchObject({ count: 1 });
    expect(e.getView().exec.galeLevel).toBe(1);
  });

  it('independente por volatilidade: losses virtuais em R_75 não abrem a porta em R_100', () => {
    const e = makeAuto();
    feed(e, lossVirtual, 'R_75');
    feed(e, lossVirtual, 'R_75');
    expect(e.getView().exec.virtualLoss.find(v => v.id === patternId('R_75', KEY, PAT))).toMatchObject({ open: true });
    feed(e, [L, L, L, L]);
    expect(paper(e).phase).not.toBe('pending');
    feed(e, [W]); // a formação barrada em R_100 vira win virtual: o contador de R_100 é só dele
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ count: 0, open: false });
  });
});

describe('loss virtual — REAL pela ponte', () => {
  const PAT = 'LLLL';
  const ID = patternId(SYM, KEY, PAT);
  function makeReal(over: Partial<LabConfig> = {}) {
    const e = make({ exec: 'auto', ...over });
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: PAT }] }));
    const p = (e as unknown as { book: { get(id: string): any } }).book.get(ID);
    p.status = 'aprovado';
    p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
    p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
    const fired: RealEntryRequest[] = [];
    const b: RealBridge = {
      fire: (r) => { fired.push(r); return true; }, gate: () => null, available: () => null, account: () => 'CR1',
    };
    e.setRealBridge(b);
    expect(e.requestMode('REAL')).toMatchObject({ ok: true });
    return { e, fired, b };
  }
  const lossVirtual = [L, L, L, L, L, W];

  // D52 (zerar o gale do clássico no nível 0) fica na ponte da página (useLabExecution), não no engine
  it('porta fechada não chama a ponte; aberta chama com gale 0', () => {
    const { e, fired } = makeReal();
    feed(e, [L, L, L, L]);
    expect(fired).toHaveLength(0);
    feed(e, [L, W, ...lossVirtual]);
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ open: true });
    feed(e, [L, L, L, L]);
    expect(fired).toHaveLength(1);
    expect(fired[0].galeLevel).toBe(0);
  });

  it('resultado real não conta como loss virtual', () => {
    const { e } = makeReal();
    feed(e, [...lossVirtual, ...lossVirtual, L, L, L, L]);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ count: 0 });
  });

  it('formação do próprio padrão com o contrato ainda aberto não conta loss virtual', () => {
    const { e, fired } = makeReal({ vlQty: 1, autoMaxBusts: 100 });
    feed(e, [...lossVirtual, L, L, L, L]);
    expect(fired).toHaveLength(1);
    feed(e, [W, L, L, L, L, L, W]); // forma de novo e "perde" antes de a Deriv liquidar
    e.recordRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 5 });
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ count: 0, open: false });
  });

  it('trocar PAPEL × REAL descarta a formação pendente do automático', () => {
    const { e } = makeReal();
    e.requestMode('PAPEL');
    feed(e, [L, L, L, L]); // formação barrada no papel
    expect(e.requestMode('REAL')).toMatchObject({ ok: true, applied: true });
    feed(e, [L]);
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)?.count ?? 0).toBe(0);
  });

  it.each(['manual', 'auto'] as const)('resultado tardio retoma o ciclo: formações do padrão nesse intervalo não contam (%s)', (exec) => {
    for (const extra of [[], [L]]) { // formação ainda pendente; e já liquidada como loss virtual
      const { e, fired } = makeReal({ vlQty: 1, exec, autoMaxBusts: 100 });
      if (exec === 'manual') expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }).ok).toBe(true);
      feed(e, [W, ...lossVirtual, L, L, L, L]);
      expect(fired).toHaveLength(1);
      e.realAborted({ late: true });
      feed(e, [W, W, L, L, L, L, ...extra]);
      e.recordLateRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
      expect(e.getView().exec.galeLevel).toBe(1);
      feed(e, [L]);
      const vl = e.getView().exec.virtualLoss.find(v => v.id === ID);
      expect(vl).toMatchObject({ count: 0, open: false });
    }
  });

  it('resultado tardio não reabre a porta do "continuar operando" zerada pela troca da regra', () => {
    const { e, fired } = makeReal({ vlQty: 1, vlAfter: 'recover' });
    feed(e, [...lossVirtual, L, L, L, L]);
    expect(fired).toHaveLength(1);
    e.realAborted({ late: true });
    e.updateConfig({ vlQty: 3 });
    feed(e, [W, W, L, L, L, L, W]); // win virtual
    e.recordLateRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 5 });
    feed(e, [L, L, L, L]);
    expect(fired).toHaveLength(1);
  });

  it('"continuar operando": o resultado tardio com win mantém a porta liberada', () => {
    const { e, fired } = makeReal({ vlQty: 1, vlAfter: 'recover' });
    feed(e, [...lossVirtual, L, L, L, L]);
    e.realAborted({ late: true });
    e.recordLateRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 5 });
    feed(e, [W, L, L, L, L]);
    expect(fired).toHaveLength(2);
  });

  it('revogar o REAL descarta a formação pendente e os ticks dela', () => {
    const { e } = makeReal({ vlQty: 1, exec: 'manual' });
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    feed(e, [W, L, L, L, L]); // formação barrada pendente
    e.revokeReal('Conta trocada.');
    feed(e, [L, L]);
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ count: 0, open: false });
  });

  it('continuar operando: estouro liquidado pela ponte fecha a porta', () => {
    const { e, fired } = makeReal({ vlQty: 1, vlAfter: 'recover', maxGales: 0, autoMaxBusts: 100 });
    feed(e, [...lossVirtual, L, L, L, L]);
    expect(fired).toHaveLength(1);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ open: false });
    feed(e, [W, L, L, L, L]);
    expect(fired).toHaveLength(1);
  });
});

describe('loss virtual — ticks de uma formação não contam duas vezes (D2)', () => {
  const PAT = 'LLLL';
  const ID = patternId(SYM, KEY, PAT);
  const sel = { sym: SYM, key: KEY, pattern: PAT };
  const gate = (e: PatternLabEngine) => (e as unknown as { vl: { progress(id: string): { count: number; open: boolean } } }).vl.progress(ID);
  /** Padrão no livro com status que opera em papel. */
  function withBook(over: Partial<LabConfig> = {}) {
    const e = make({ exec: 'auto', ...over });
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: PAT }] }));
    const p = (e as unknown as { book: { get(id: string): any } }).book.get(ID);
    p.status = 'aprovado';
    p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
    p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
    return e;
  }

  it.each(['trocar de padrão', 'soltar o padrão', 'ZERAR'])('%s com a formação pendente e voltar exige uma formação inteira nova', (how) => {
    const e = make({ vlQty: 1 });
    e.selectManual(sel);
    feed(e, [W, L, L, L, L]); // formação barrada pendente
    if (how === 'trocar de padrão') e.selectManual({ ...sel, pattern: 'WWWL' });
    else if (how === 'soltar o padrão') e.clearManual();
    else e.resetPaper();
    e.selectManual(sel);
    feed(e, [L, L, L, L]);
    expect(gate(e)).toMatchObject({ count: 0, open: false });
    feed(e, [L]);
    expect(gate(e)).toMatchObject({ count: 1, open: true });
  });

  it.each([['já contada', [L]], ['ainda pendente', []]] as const)('automático para manual com a formação %s: os ticks dela não formam de novo', (_n, extra) => {
    const e = withBook({ vlQty: 3 });
    feed(e, [W, L, L, L, L, ...extra]);
    e.updateConfig({ exec: 'manual' });
    e.selectManual(sel);
    const before = gate(e).count;
    expect(before).toBe(extra.length);
    feed(e, [L, L, L, L]);
    expect(gate(e).count).toBe(before);
    feed(e, [L]);
    expect(gate(e).count).toBe(before + 1);
  });

  it('manual para automático: formação da validação que pega ticks já contados no manual não conta', () => {
    const e = withBook({ vlQty: 5, exec: 'manual' });
    feed(e, [W, L, L, L, L, L]); // a validação formou e liquidou aqui
    e.selectManual(sel);
    feed(e, [L, L]); // o manual, sem contagem anterior, forma com o histórico e liquida
    expect(gate(e).count).toBe(1);
    e.updateConfig({ exec: 'auto' });
    feed(e, [L, L, L]); // a validação forma aqui com dois ticks já usados
    expect(gate(e).count).toBe(1);
  });

  it('manual para automático com a porta aberta: não entra com ticks da formação que a liberou', () => {
    const e = withBook({ vlQty: 1, exec: 'manual' });
    feed(e, [W, L, L, L, L, L]);
    e.selectManual(sel);
    feed(e, [L, L]);
    expect(gate(e)).toMatchObject({ count: 1, open: true });
    e.updateConfig({ exec: 'auto' });
    feed(e, [L, L, L]);
    expect(paper(e).phase).not.toBe('pending');
    expect(paper(e).records).toHaveLength(0);
    feed(e, [W, L, L, L, L]); // formação inteira nova
    expect(paper(e).phase).toBe('pending');
  });

  it('manual para automático depois de uma entrada de papel: os ticks dela também não contam', () => {
    const e = withBook({ vlQty: 1, maxGales: 0, exec: 'manual' });
    feed(e, [W, L, L, L, L, L]);
    e.selectManual(sel);
    feed(e, [L, L]); // conta e abre a porta
    feed(e, [L, L, L, L, L]); // entra e perde (estouro)
    expect(paper(e).records).toHaveLength(1);
    e.updateConfig({ exec: 'auto' });
    feed(e, [L, L, L]); // a validação forma com dois ticks da entrada, e este é o seguinte
    expect(gate(e)).toMatchObject({ count: 0, open: false });
  });

  it('REAL: resultado tardio não devolve ticks contados enquanto o contrato estava em timeout', () => {
    const e = withBook({ vlQty: 1, autoMaxBusts: 100 });
    e.setRealBridge({ fire: () => true, gate: () => null, available: () => null, account: () => 'CR1' });
    e.requestMode('REAL');
    feed(e, [L, L, L, L, L, W, L, L, L, L]);
    e.realAborted({ late: true });
    feed(e, [W, L, L, L, L, L]);
    const spent = epoch - 1;
    e.recordLateRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 5 });
    expect((e as unknown as { operator: { lastEntry: Map<string, number> } }).operator.lastEntry.get(ID)).toBe(spent);
  });

  it('LIMPAR com formação do automático pendente não grava epoch inválido', async () => {
    const e = withBook({ exec: 'manual' });
    e.selectManual(sel);
    e.updateConfig({ exec: 'auto' });
    feed(e, [W, L, L, L, L]);
    await e.clearData({ sym: SYM });
    const op = e.snapshotPaper().operator;
    for (const v of [op.entryEpoch, op.spentEpoch]) expect(v === null || Number.isFinite(v)).toBe(true);
  });

  it('automático para manual sem escolher o padrão de novo: os ticks contados não formam de novo', () => {
    const e = withBook({ vlQty: 3, exec: 'manual' });
    e.selectManual(sel);
    e.updateConfig({ exec: 'auto' });
    feed(e, [W, L, L, L, L, L]);
    expect(gate(e).count).toBe(1);
    e.updateConfig({ exec: 'manual' });
    expect(paper(e).selection).toEqual(sel);
    feed(e, [L, L, L, L]);
    expect(gate(e).count).toBe(1);
    feed(e, [L]);
    expect(gate(e).count).toBe(2);
  });

  it('ZERAR depois de a formação ser contada não devolve os ticks dela', () => {
    const e = make({ vlQty: 3 });
    e.selectManual(sel);
    feed(e, [W, L, L, L, L, L]);
    e.resetPaper();
    feed(e, [L, L, L, L]);
    expect(gate(e).count).toBe(1);
    feed(e, [L]);
    expect(gate(e).count).toBe(2);
  });

  it('REAL no automático: formação que começa no tick da liquidação segue contando', () => {
    const e = withBook({ vlQty: 1, autoMaxBusts: 100 });
    const fired: RealEntryRequest[] = [];
    e.setRealBridge({ fire: (r) => { fired.push(r); return true; }, gate: () => null, available: () => null, account: () => 'CR1' });
    e.requestMode('REAL');
    feed(e, [L, L, L, L, L, W, L, L, L, L]);
    expect(fired).toHaveLength(1);
    feed(e, [W, L]); // a Deriv liquida um tick depois da validação
    e.recordRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 5 });
    feed(e, [L, L, L, L]);
    expect(gate(e).count).toBe(1);
  });

  it.each([false, true])('religar o laboratório (ZERAR depois: %s): a seleção restaurada não reusa ticks contados na sessão anterior', async (zerar) => {
    const store = memoryTickStore();
    const start = () => new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true, contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], vlOn: true, vlQty: 3 }, { store, now: () => clock, seed: 7 });
    const a = start();
    a.seed(SYM, random(600, 5).map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
    a.setPayout(SYM, KEY, 0.2);
    a.selectManual(sel);
    await a.flush();
    feed(a, [W, L, L, L, L, L]);
    expect(gate(a).count).toBe(1);
    await a.flush();
    const b = start();
    await b.loadPaper();
    b.seed(SYM, a.getTicks(SYM));
    b.setPayout(SYM, KEY, 0.2);
    if (zerar) b.resetPaper();
    feed(b, [L, L, L, L]);
    expect(gate(b).count).toBe(0);
    feed(b, [L]);
    expect(gate(b).count).toBe(1);
  });

  it('automático que adota outro padrão não grava nele o limite da seleção anterior', () => {
    const e = withBook({ vlQty: 1, exec: 'manual' });
    const B = patternId('R_75', KEY, PAT);
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: 'R_75', key: KEY, pattern: PAT }] }));
    const p = (e as unknown as { book: { get(id: string): any } }).book.get(B);
    p.status = 'aprovado';
    p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
    p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
    e.selectManual(sel);
    e.updateConfig({ exec: 'auto' });
    feed(e, [L, L, L, L, L], 'R_75');
    const spentB = epoch - 1;
    feed(e, [W, L, L, L, L, L]); // conta em R_100, a seleção que ficou do manual
    feed(e, [W, L, L, L, L], 'R_75');
    expect(paper(e).selection).toEqual({ ...sel, sym: 'R_75' });
    expect(e.snapshotPaper().operator.entryEpoch).toBe(spentB);
  });

  it('compra REAL do automático recusada antes do tick seguinte: o limite é o tick do disparo, não o da seleção anterior', () => {
    const e = withBook({ vlOn: false, exec: 'manual' });
    const B = patternId('R_75', KEY, PAT);
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: 'R_75', key: KEY, pattern: PAT }] }));
    const p = (e as unknown as { book: { get(id: string): any } }).book.get(B);
    p.status = 'aprovado';
    p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
    p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
    const fired: RealEntryRequest[] = [];
    e.setRealBridge({ fire: (r) => { fired.push(r); return true; }, gate: () => null, available: () => null, account: () => 'CR1' });
    e.selectManual(sel);
    e.updateConfig({ exec: 'auto' });
    e.requestMode('REAL');
    feed(e, [W]); // último tick de R_100, a seleção que ficou do manual
    feed(e, [W, L, L, L, L], 'R_75');
    expect(fired.map(f => f.sym)).toEqual(['R_75']);
    const shot = epoch - 1;
    e.realAborted();
    expect((e as unknown as { operator: { lastEntry: Map<string, number> } }).operator.lastEntry.get(B)).toBe(shot);
  });
});

describe('loss virtual — lacuna de ticks', () => {
  const PAT = 'WWWL';
  const ID = patternId(SYM, KEY, PAT);
  const count = (e: PatternLabEngine) => (e as unknown as { vl: { progress(id: string): { count: number } } }).vl.progress(ID).count;
  function pendingFormation(exec: 'manual' | 'auto') {
    const e = make({ exec, vlQty: 3 });
    if (exec === 'manual') e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    else {
      e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: PAT }] }));
      (e as unknown as { book: { get(id: string): any } }).book.get(ID).status = 'em_prova';
    }
    feed(e, [...toDigits(PAT), L, ...toDigits(PAT)]); // 1 loss virtual e outra formação pendente
    expect(count(e)).toBe(1);
    return e;
  }
  const refill = (e: PatternLabEngine, ds: number[], skip = 0) => {
    epoch += skip;
    e.refill(SYM, [...e.getTicks(SYM), ...ds.map(digit => ({ sym: SYM, epoch: epoch++, digit }))]);
  };

  it.each(['manual', 'auto'] as const)('%s: a formação pendente é contada com o tick seguinte recuperado', (exec) => {
    const loss = pendingFormation(exec);
    refill(loss, [L, W, W, W, L, L]); // só o 1º liquida; o resto é recuperado e não forma nada
    expect(count(loss)).toBe(2);
    const win = pendingFormation(exec);
    refill(win, [W, L, L]);
    expect(count(win)).toBe(0);
    expect(paper(win).records).toHaveLength(0);
    feed(win, [L, ...toDigits(PAT), L]);
    expect(count(win)).toBe(1);
  });

  it.each(['manual', 'auto'] as const)('%s: sem o tick seguinte a formação é descartada', (exec) => {
    const e = pendingFormation(exec);
    refill(e, [L, L], 900);
    expect(count(e)).toBe(1);
  });
});

it('automático: o padrão travado no gale continua na lista depois de trocar a regra', () => {
  const e = make({ exec: 'auto', vlQty: 1, autoMaxBusts: 100 });
  const ID = patternId(SYM, KEY, 'LLLL');
  e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: 'LLLL' }] }));
  const p = (e as unknown as { book: { get(id: string): any } }).book.get(ID);
  p.status = 'aprovado';
  p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
  p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
  feed(e, [L, L, L, L, L, W, L, L, L, L, L]); // abre a porta, entra e perde
  expect(e.getView().exec.galeLevel).toBe(1);
  e.updateConfig({ vlQty: 2 });
  expect(e.getView().exec.virtualLoss).toEqual([expect.objectContaining({ id: ID, count: 0, need: 2 })]);
});

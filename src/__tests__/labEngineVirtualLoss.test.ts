import { describe, it, expect, vi } from 'vitest';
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
      resetGale: vi.fn(), holdClassic: vi.fn(),
    } as never;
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
    e.recordRealResult({ win: false, profit: -1, stake: 1, payout: 0.2, entryDigit: L, exitDigit: 0 });
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ count: 0 });
  });

  it('continuar operando: estouro liquidado pela ponte fecha a porta', () => {
    const { e, fired } = makeReal({ vlQty: 1, vlAfter: 'recover', maxGales: 0, autoMaxBusts: 100 });
    feed(e, [...lossVirtual, L, L, L, L]);
    expect(fired).toHaveLength(1);
    e.recordRealResult({ win: false, profit: -1, stake: 1, payout: 0.2, entryDigit: L, exitDigit: 0 });
    expect(e.getView().exec.virtualLoss.find(v => v.id === ID)).toMatchObject({ open: false });
    feed(e, [W, L, L, L, L]);
    expect(fired).toHaveLength(1);
  });
});

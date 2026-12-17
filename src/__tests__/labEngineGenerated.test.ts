import { describe, it, expect } from 'vitest';
import { perfMs } from './perfBudget';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore, type TickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import { mulberry32 } from '../app/services/patternLab/stats';
import { patternId } from '../app/services/patternLab/lifecycle';

const SYM = 'R_100', KEY = 'over:1';
const ID = patternId(SYM, KEY, 'WWWW');

const random = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };
/** Depois de WWWW (dígitos > 1 em Over 1), o próximo é W com 99%. */
function planted(n: number, seed: number): number[] {
  const r = mulberry32(seed);
  const out: number[] = [];
  let run = 0;
  while (out.length < n) {
    let d = Math.floor(r() * 10);
    if (run >= 4 && r() < 0.99) d = 2 + Math.floor(r() * 8);
    out.push(d);
    run = d >= 2 ? run + 1 : 0;
  }
  return out;
}

let epoch = 100000;
function make(digits: number[], over: Partial<LabConfig> = {}, store: TickStore = memoryTickStore()) {
  epoch = 100000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, ...over },
    { store, now: () => Date.UTC(2026, 10, 28, 15, 0, 0), seed: 7 },
  );
  e.seed(SYM, digits.map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
  e.setPayout(SYM, KEY, 0.2);
  return { e, store, lastSeeded: epoch - 1 };
}
const feed = (e: PatternLabEngine, ds: number[]) => ds.forEach(d => e.onTick({ sym: SYM, epoch: epoch++, digit: d }));
const pat = (e: PatternLabEngine, id = ID) => e.getView().generated.patterns.find(p => p.id === id);

/** Padrões W/L do livro: a carga do histórico também indica sequências de dígito. */
const wl = (e: PatternLabEngine) => e.getView().generated.patterns.filter(p => p.origin !== 'digitos');

describe('engine — descoberta e candidatos', () => {
  it('GERAR AGORA encontra o viés plantado e grava o corte no último tick usado', async () => {
    const { e, lastSeeded } = make(planted(5000, 3), { contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }] });
    await e.generateNow();
    const p = pat(e)!;
    expect(p.status).toBe('candidato');
    expect(p.cutEpoch).toBe(lastSeeded);
    expect(p.pValue).toBeLessThan(0.001);
    const g = e.getView().generated;
    expect(g.round!.N).toBeGreaterThan(0);
    expect(g.round!.approved).toBeGreaterThanOrEqual(1);
    expect(g.round!.q).toBe(0.05);
  });

  it('RNG justo: nenhum candidato', async () => {
    const { e } = make(random(5000, 11));
    await e.generateNow();
    expect(wl(e)).toHaveLength(0);
    expect(e.getView().generated.round).not.toBeNull();
  });

  it('descoberta automática só roda com discoveryOn e a cada discoverEvery ticks', async () => {
    const off = make(planted(5000, 3), { discoveryOn: false, discoverEvery: 10 });
    feed(off.e, random(30, 1));
    await off.e.whenIdle();
    expect(off.e.getView().generated.round).toBeNull();

    const on = make(planted(5000, 3), { discoveryOn: true, discoverEvery: 10 });
    feed(on.e, random(9, 1));
    await on.e.whenIdle();
    expect(on.e.getView().generated.round).toBeNull();
    feed(on.e, random(1, 2));
    await on.e.whenIdle();
    expect(on.e.getView().generated.round).not.toBeNull();
  });

  it('sem histórico mínimo a descoberta é pulada', async () => {
    const { e } = make(random(300, 1));
    await e.generateNow();
    expect(e.getView().generated.round).toBeNull();
  });
});

describe('engine — validação sombra', () => {
  async function withCandidate() {
    const m = make(planted(5000, 3), { contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }] });
    await m.e.generateNow();
    return m;
  }

  it('ticks depois do corte viram entradas de validação; as estatísticas de descoberta não mudam', async () => {
    const { e } = await withCandidate();
    const before = JSON.stringify(pat(e)!.discovery);
    feed(e, [5, 5, 5, 5, 5]);
    const p = pat(e)!;
    expect(p.validation.entries).toBeGreaterThanOrEqual(1);
    expect(p.status).toBe('em_prova');
    expect(JSON.stringify(p.discovery)).toBe(before);
    expect(p.sprt.A).toBeCloseTo(2.7726, 3);
    expect(p.sprt.B).toBeCloseTo(-1.5581, 3);
  });

  it('sem payout o disparo é descartado e aparece no contador', async () => {
    const { e } = await withCandidate();
    e.clearPayouts();
    feed(e, [5, 5, 5, 5, 5]);
    expect(pat(e)!.validation.entries).toBe(0);
    expect(e.getView().generated.discardedNoPayout).toBeGreaterThanOrEqual(1);
  });

  it('margem validada sai do Wilson da validação menos o empate; sem entradas é null', async () => {
    const { e } = await withCandidate();
    expect(pat(e)!.validatedMargin).toBeNull();
    feed(e, [5, 5, 5, 5, 5]);
    const p = pat(e)!;
    expect(p.validatedMargin).not.toBeNull();
    expect(p.validatedMargin!).toBeLessThan(0); // 1 entrada: Wilson baixo demais para provar
  });
});

describe('engine — ações e persistência', () => {
  async function withCandidate(store?: TickStore) {
    const m = make(planted(5000, 3), { contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }] }, store);
    await m.e.generateNow();
    return m;
  }

  it('fixar impede remover; desafixar permite', async () => {
    const { e } = await withCandidate();
    e.pinPattern(ID, true);
    expect(e.removePattern(ID)).toBe(false);
    expect(pat(e)!.pinned).toBe(true);
    e.pinPattern(ID, false);
    expect(e.removePattern(ID)).toBe(true);
    expect(pat(e)).toBeUndefined();
  });

  it('estado do laboratório sobrevive a reabrir (lab_state_v1)', async () => {
    const store = memoryTickStore();
    const a = await withCandidate(store);
    feed(a.e, [5, 5, 5, 5, 5]);
    a.e.pinPattern(ID, true);
    await a.e.flush();
    const b = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store, now: () => 0, seed: 1 });
    await b.loadLab();
    const p = pat(b)!;
    expect(p.pinned).toBe(true);
    expect(p.validation.entries).toBeGreaterThanOrEqual(1);
  });

  it('exportar → importar: tudo entra como CANDIDATO com corte novo e validação zerada', async () => {
    const { e } = await withCandidate();
    feed(e, [5, 5, 5, 5, 5]);
    const json = e.exportPatterns();
    expect(JSON.parse(json).version).toBe(1);
    const other = make(random(600, 5));
    const r = other.e.importPatterns(json);
    expect(r.imported).toBeGreaterThanOrEqual(1);
    const p = other.e.getView().generated.patterns.find(x => x.id === ID)!;
    expect(p.status).toBe('candidato');
    expect(p.validation.entries).toBe(0);
    expect(p.cutEpoch).toBe(other.lastSeeded);
  });

  it('importar aprovado gera candidato', () => {
    const { e, lastSeeded } = make(random(600, 5));
    const json = JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: 'WWWW', status: 'aprovado', pinned: false }] });
    expect(e.importPatterns(json)).toEqual({ imported: 1, skipped: 0 });
    const p = pat(e)!;
    expect(p.status).toBe('candidato');
    expect(p.cutEpoch).toBe(lastSeeded);
  });

  it('#29: importado antes da carga do histórico ganha o corte quando o histórico chega', () => {
    const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store: memoryTickStore(), now: () => Date.UTC(2026, 10, 28, 15), seed: 7 });
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: 'WWWW' }] }));
    expect(pat(e)!.cutEpoch).toBe(0);
    e.seed(SYM, random(600, 5).map((d, i) => ({ sym: SYM, epoch: 5000 + i, digit: d })));
    expect(pat(e)!.cutEpoch).toBe(5599);
    // com corte real, um seed seguinte (outra carga) não mexe
    e.seed(SYM, random(700, 5).map((d, i) => ({ sym: SYM, epoch: 5000 + i, digit: d })));
    expect(pat(e)!.cutEpoch).toBe(5599);
  });

  it('JSON malformado nunca lança; linhas ruins são puladas e contadas', () => {
    const { e } = make(random(600, 5));
    for (const bad of ['', 'x', '{', 'null', '[]', '{"version":2}', '{"version":1,"patterns":3}']) {
      expect(() => e.importPatterns(bad)).not.toThrow();
      expect(e.importPatterns(bad).imported).toBe(0);
    }
    const json = JSON.stringify({ version: 1, patterns: [
      { sym: SYM, key: KEY, pattern: 'WWWW' },
      { sym: 'XXX', key: KEY, pattern: 'WWWW' },
      { sym: SYM, key: 'over:9', pattern: 'WWWW' },
      { sym: SYM, key: KEY, pattern: 'WW' },
      { sym: SYM, key: KEY, pattern: 'WXWW' },
      null, 5,
    ] });
    expect(e.importPatterns(json)).toEqual({ imported: 1, skipped: 6 });
  });

  it('limpar por contrato mantém os outros contratos; por volatilidade apaga ticks e padrões; tudo zera', async () => {
    const m = make(planted(5000, 3));
    m.e.importPatterns(JSON.stringify({ version: 1, patterns: [
      { sym: SYM, key: 'over:1', pattern: 'WWWW' }, { sym: SYM, key: 'under:7', pattern: 'LLLL' }, { sym: 'R_50', key: 'over:1', pattern: 'WWWW' },
    ] }));
    expect(wl(m.e)).toHaveLength(3);
    await m.e.clearData({ key: 'over:1' });
    expect(wl(m.e).map(p => p.id)).toEqual([patternId(SYM, 'under:7', 'LLLL')]);
    expect(m.e.getDigits(SYM).length).toBe(5000);
    await m.e.clearData({ sym: SYM });
    expect(m.e.getDigits(SYM)).toEqual([]);
    expect(m.e.getView().generated.patterns).toHaveLength(0);
    m.e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: 'R_50', key: 'over:1', pattern: 'WWWW' }] }));
    await m.e.clearData({});
    expect(m.e.getView().generated.patterns).toHaveLength(0);
  });
});

describe('engine — padrões manuais com "validar"', () => {
  it('validar marcado cria candidatos manuais por volatilidade × contrato; desmarcar remove os sem prova', () => {
    const { e } = make(random(600, 5), { contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    e.updateConfig({ manualPatterns: [{ id: 'm1', pattern: 'wwwl', contractKey: 'over:1', validate: true }] });
    const list = e.getView().generated.patterns.filter(p => p.origin === 'manual');
    expect(list.length).toBe(7); // 7 volatilidades × 1 contrato
    expect(list.every(p => p.pattern === 'WWWL' && p.key === 'over:1' && p.status === 'candidato')).toBe(true);
    e.updateConfig({ manualPatterns: [{ id: 'm1', pattern: 'wwwl', contractKey: 'over:1', validate: false }] });
    expect(e.getView().generated.patterns.filter(p => p.origin === 'manual')).toHaveLength(0);
  });

  it('contrato "all" vale para todos os contratos ativos', () => {
    const { e } = make(random(600, 5), { contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    e.updateConfig({ manualPatterns: [{ id: 'm1', pattern: 'WWWL', contractKey: 'all', validate: true }] });
    expect(e.getView().generated.patterns.filter(p => p.origin === 'manual')).toHaveLength(14);
  });
});

describe('engine — desempenho com validação ativa', () => {
  it('onTick com 200 padrões em validação no mesmo sym fica abaixo de 2 ms em média', () => {
    // padrões de contrato inativo ficam pausados: os 6 contratos (máximo) ativos, Over 1–6
    const { e } = make(random(5000, 21), { contracts: [1, 2, 3, 4, 5, 6].map(d => ({ id: `c${d}`, kind: 'over' as const, digit: d, enabled: true })) });
    const patterns: { sym: string; key: string; pattern: string }[] = [];
    const all4 = Array.from({ length: 16 }, (_, c) => c.toString(2).padStart(4, '0').replace(/0/g, 'L').replace(/1/g, 'W'));
    const all5 = Array.from({ length: 32 }, (_, c) => c.toString(2).padStart(5, '0').replace(/0/g, 'L').replace(/1/g, 'W'));
    for (let d = 1; d <= 6 && patterns.length < 200; d++) {
      for (const pt of [...all4, ...all5]) { if (patterns.length < 200) patterns.push({ sym: SYM, key: `over:${d}`, pattern: pt }); }
    }
    expect(e.importPatterns(JSON.stringify({ version: 1, patterns })).imported).toBe(200);
    for (let d = 1; d <= 6; d++) e.setPayout(SYM, `over:${d}`, 0.3);
    const ds = random(3000, 22);
    const t0 = performance.now();
    feed(e, ds);
    const per = (performance.now() - t0) / ds.length;
    expect(per).toBeLessThan(perfMs(2));
  });
});

describe('engine — revisão da Fase 3', () => {
  const ONLY_OVER1 = { contracts: [{ id: 'c1', kind: 'over' as const, digit: 1, enabled: true }] };

  it('lab_state_v1 corrompido não derruba o onTick e os ticks continuam sendo gravados', async () => {
    const store = memoryTickStore();
    await store.setState('lab_state_v1', { book: { patterns: [
      { id: ID, sym: SYM, key: KEY, pattern: 'WWWW', status: 'aprovado', cutEpoch: 0, validation: {}, rolling: '', log: [] },
    ] } });
    const { e } = make(random(400, 1), {}, store);
    await e.loadLab();
    expect(() => feed(e, [5, 5, 5, 5, 5, 5, 5, 5, 5, 5])).not.toThrow();
    await e.flush();
    expect((await store.last(SYM, 100)).length).toBeGreaterThanOrEqual(10);
  });

  it('LIMPAR durante uma rodada de descoberta descarta o resultado da rodada', async () => {
    const { e } = make(planted(5000, 3), ONLY_OVER1);
    const round = e.generateNow();
    await e.clearData({});
    await round;
    await e.whenIdle();
    expect(e.getView().generated.patterns).toHaveLength(0);
    expect(e.getView().generated.round).toBeNull();
  });

  it('importar padrão de contrato inativo é pulado', () => {
    const { e } = make(random(400, 1));
    const r = e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: 'differ:5', pattern: 'WWWW' }] }));
    expect(r).toEqual({ imported: 0, skipped: 1 });
  });

  it('padrão de contrato desativado fica pausado: não valida nem conta descarte', () => {
    const { e } = make(random(400, 1));
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: 'under:7', pattern: 'WWWW' }] }));
    const id = patternId(SYM, 'under:7', 'WWWW');
    e.updateConfig({ contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }] });
    feed(e, random(800, 4));
    const p = pat(e, id)!;
    expect(p.validation.entries).toBe(0);
    expect(p.validation.discarded).toBe(0);
  });

  it('desativar contrato apaga o payout guardado dele', () => {
    const { e } = make(random(400, 1));
    e.setPayout(SYM, 'under:7', 0.4);
    e.updateConfig({ contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }] });
    e.updateConfig({ contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    const c = e.getView().syms[SYM].contracts.find(x => x.key === 'under:7')!;
    expect(c.payout).toBeNull();
  });

  it('a taxa do controle segue o papel operado (lado esquerdo do comparativo), não as entradas de validação', async () => {
    const { e } = make(planted(5000, 3), ONLY_OVER1);
    await e.generateNow();
    expect(pat(e)).toBeTruthy();
    feed(e, planted(3000, 8));
    expect(pat(e)!.validation.entries).toBeGreaterThan(200);
    const rows = e.exportTradesCSV().split('\n').slice(1).map(l => l.split(',')).filter(c => c[3] === 'controle');
    // sem papel operado: 1/16 por tick (com gale, um pouco menos)
    expect(rows.length / 3000).toBeLessThan(1 / 16 + 0.015);
  });
});

describe('LIMPAR só afeta a sombra dos padrões apagados (#24)', () => {
  it('limpar R_100 não zera o estado de validação de R_50', async () => {
    const { e } = make(random(600, 5));
    e.seed('R_50', random(600, 6).map((d, i) => ({ sym: 'R_50', epoch: 1 + i, digit: d })));
    e.setPayout('R_50', 'over:1', 0.2);
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: 'R_50', key: 'over:1', pattern: 'LLLL' }] }));
    let ep = 500_000;
    const f50 = (ds: number[]) => ds.forEach(d => e.onTick({ sym: 'R_50', epoch: ep++, digit: d }));
    f50([0, 0, 0]);                                  // 3 L acumulados na sombra de R_50
    await e.clearData({ sym: 'R_100' });
    f50([0, 5]);                                     // 4º L completa o padrão; o 5 é a entrada
    const p = e.getView().generated.patterns.find(x => x.sym === 'R_50')!;
    expect(p.validation.entries).toBe(1);
  });
});

describe('LIMPAR e o armazenamento (revisão 2026-12-16)', () => {
  const cfg = { ...DEFAULT_LAB_CONFIG, labOn: true };

  it('gravação começada antes do LIMPAR não devolve os ticks apagados', async () => {
    const store = memoryTickStore();
    let release!: () => void;
    const setState = store.setState.bind(store);
    const slow = { ...store, setState: async (k: string, v: unknown) => { await new Promise<void>(r => { release = r; }); await setState(k, v); } };
    const e = new PatternLabEngine(cfg, { store: slow, now: () => 0, seed: 1 });
    e.onTick({ sym: SYM, epoch: 1, digit: 5 });
    e.resetPaper(); // papel a gravar: a gravação do estado fica esperando
    const flushing = e.flush();
    const clearing = e.clearData({ sym: SYM });
    slow.setState = setState;
    release();
    await flushing; await clearing;
    expect(await store.last(SYM, 10)).toEqual([]);
  });

  it('LIMPAR grava já o livro limpo: recarregar não traz os padrões de volta', async () => {
    const store = memoryTickStore();
    const e = new PatternLabEngine(cfg, { store, now: () => 0, seed: 1 });
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: 'over:1', pattern: 'LLLL' }] }));
    await e.flush();
    await e.clearData();
    const again = new PatternLabEngine(cfg, { store, now: () => 0, seed: 1 });
    await again.loadLab();
    expect(again.getView().generated.patterns).toEqual([]);
  });

  it('LIMPAR tudo preserva o papel gravado', async () => {
    const store = memoryTickStore();
    const e = new PatternLabEngine({ ...cfg, paperBalanceStart: 250 }, { store, now: () => 0, seed: 1 });
    e.resetPaper();
    await e.flush();
    const before = await store.getState('bb2_lab_paper');
    expect(before).toBeTruthy();
    await e.clearData();
    expect(await store.getState('bb2_lab_paper')).toEqual(before);
  });
});

describe('engine — prova manual de contrato desativado fica pausada (D44)', () => {
  const contracts = (on: boolean) => [{ id: 'c1', kind: 'over' as const, digit: 1, enabled: on }, { id: 'c2', kind: 'under' as const, digit: 7, enabled: true }];
  const manual = (validate: boolean) => [{ id: 'm1', pattern: 'WWWL', contractKey: 'over:1', validate }];
  const id = patternId(SYM, KEY, 'WWWL');

  it.each([['over:1'], ['all']])('a prova em andamento sobrevive (contrato do padrão: %s); desmarcar ainda remove', (contractKey) => {
    const { e } = make(random(400, 1), { contracts: contracts(true) });
    e.updateConfig({ manualPatterns: [{ ...manual(true)[0], contractKey }] });
    feed(e, random(400, 4));
    const before = pat(e, id)!.validation.entries;
    expect(before).toBeGreaterThan(0);
    e.updateConfig({ contracts: contracts(false) });
    expect(pat(e, id)!.validation.entries).toBe(before);
    e.updateConfig({ contracts: contracts(true) });
    expect(pat(e, id)!.validation.entries).toBe(before);
    e.updateConfig({ contracts: contracts(false) });
    e.updateConfig({ manualPatterns: [{ ...manual(false)[0], contractKey }] });
    expect(pat(e, id)).toBeUndefined();
  });
});

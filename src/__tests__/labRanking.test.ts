import { describe, it, expect } from 'vitest';
import { compareRanked, buildSymRanking, mergeOrigins, type RankedRow } from '../app/services/patternLab/ranking';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type ScoredStats } from '../app/services/patternLab/types';
import { mulberry32 } from '../app/services/patternLab/stats';

function stats(over: Partial<ScoredStats> = {}): ScoredStats {
  return {
    occurrences: 50, wins: 40, losses: 10, rawAccuracy: 0.8,
    maxLossStreak: 2, minLossStreak: 1, avgLossStreak: 1.5, galeBusts: 0,
    wilson: 0.7, naturalRate: 0.8, advantagePts: 0, breakEven: 0.83, margin: 0.01,
    expectationPer1: 0.01, requiredEntries: 100, ...over,
  };
}
function row(over: Partial<RankedRow> & { s?: Partial<ScoredStats> } = {}): RankedRow {
  const { s, ...rest } = over;
  return {
    sym: 'R_100', key: 'over:1', pattern: 'WWWL', origins: ['janela'], status: null,
    stats: stats(s), forming: false, validationEntries: 0, costPer1: -0.04, ...rest,
  };
}
const order = (a: RankedRow, b: RankedRow) => compareRanked(a, b) < 0; // a vem antes de b

describe('compareRanked — um critério por vez, na ordem da spec', () => {
  it('1. margem maior primeiro; null por último', () => {
    expect(order(row({ s: { margin: 0.05 } }), row({ s: { margin: 0.01 } }))).toBe(true);
    expect(order(row({ s: { margin: 0.01 } }), row({ s: { margin: null } }))).toBe(true);
    expect(order(row({ s: { margin: null } }), row({ s: { margin: -0.2 } }))).toBe(false);
  });
  it('2. vantagem maior primeiro (margem igual)', () => {
    expect(order(row({ s: { advantagePts: 5 } }), row({ s: { advantagePts: 2 } }))).toBe(true);
  });
  it('3. menos estouros de gale primeiro', () => {
    expect(order(row({ s: { galeBusts: 0 } }), row({ s: { galeBusts: 2 } }))).toBe(true);
  });
  it('4. menor loss máximo primeiro', () => {
    expect(order(row({ s: { maxLossStreak: 2 } }), row({ s: { maxLossStreak: 5 } }))).toBe(true);
  });
  it('5. padrão mais longo primeiro', () => {
    expect(order(row({ pattern: 'WWWWL' }), row({ pattern: 'WWWL' }))).toBe(true);
  });
  it('6. menor |custo| do contrato primeiro; custo null por último', () => {
    expect(order(row({ costPer1: -0.02 }), row({ costPer1: -0.09 }))).toBe(true);
    expect(order(row({ costPer1: 0.01 }), row({ costPer1: -0.09 }))).toBe(true);
    expect(order(row({ costPer1: -0.09 }), row({ costPer1: null }))).toBe(true);
  });
  it('7. mais entradas de validação primeiro', () => {
    expect(order(row({ validationEntries: 80 }), row({ validationEntries: 10 }))).toBe(true);
  });
  it('um critério anterior vence os seguintes', () => {
    const a = row({ s: { margin: 0.05, galeBusts: 9, maxLossStreak: 9 }, pattern: 'WWWL' });
    const b = row({ s: { margin: 0.04, galeBusts: 0, maxLossStreak: 1 }, pattern: 'WWWWWL' });
    expect(order(a, b)).toBe(true);
  });
  it('totalmente igual: ordem estável por sym, contrato e padrão', () => {
    const a = row({ pattern: 'LLLW' }), b = row({ pattern: 'WWWL' });
    expect(compareRanked(a, b)).toBeLessThan(0);
    expect(compareRanked(a, a)).toBe(0);
  });
});

describe('mergeOrigins', () => {
  it('une origens sem duplicar e em ordem fixa janela, gerado, manual', () => {
    expect(mergeOrigins(['manual'], ['janela'])).toEqual(['janela', 'manual']);
    expect(mergeOrigins(['gerado', 'janela'], ['janela', 'manual'])).toEqual(['janela', 'gerado', 'manual']);
  });
});

// ── Integração com o engine: padrões manuais ──

const DIGITS = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

function engineWith(manual: { id: string; pattern: string; contractKey: string; validate: boolean }[], seedN = 800) {
  const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true, manualPatterns: manual }, { store: memoryTickStore(), now: () => 0 });
  e.seed('R_100', DIGITS(seedN, 5).map((d, i) => ({ sym: 'R_100', epoch: 1000 + i, digit: d })));
  e.setPayout('R_100', 'over:1', 0.2);
  e.setPayout('R_100', 'under:7', 0.4);
  return e;
}

describe('padrões manuais no ranking', () => {
  it('aparece com a etiqueta manual mesmo abaixo de rankMinOcc', () => {
    const e = engineWith([{ id: 'm1', pattern: 'LLLLLLLL', contractKey: 'over:1', validate: false }]);
    const rows = e.getView().syms.R_100.windowPatterns.filter(r => r.pattern === 'LLLLLLLL' && r.key === 'over:1');
    expect(rows).toHaveLength(1);
    expect(rows[0].origins).toContain('manual');
  });

  it('padrão que já está na janela funde as etiquetas janela + manual', () => {
    // pega o 1º padrão do ranking da janela e o repete como manual
    const base = engineWith([]);
    const top = base.getView().syms.R_100.windowPatterns.find(r => r.key === 'over:1')!;
    const e = engineWith([{ id: 'm1', pattern: top.pattern, contractKey: 'over:1', validate: false }]);
    const rows = e.getView().syms.R_100.windowPatterns.filter(r => r.pattern === top.pattern && r.key === 'over:1');
    expect(rows).toHaveLength(1);
    expect(rows[0].origins).toEqual(['janela', 'manual']);
  });

  it('contrato "all" vale para todos os contratos ativos', () => {
    const e = engineWith([{ id: 'm1', pattern: 'WLWLWL', contractKey: 'all', validate: false }]);
    const keys = e.getView().syms.R_100.windowPatterns.filter(r => r.pattern === 'WLWLWL' && r.origins.includes('manual')).map(r => r.key).sort();
    expect(keys).toEqual(['over:1', 'under:7']);
  });

  it('contrato inativo e padrão inválido são ignorados', () => {
    const e = engineWith([
      { id: 'm1', pattern: 'WWWL', contractKey: 'differ:3', validate: false },
      { id: 'm2', pattern: 'WWX', contractKey: 'over:1', validate: false },
      { id: 'm3', pattern: 'WL', contractKey: 'over:1', validate: false },
    ]);
    const manual = e.getView().syms.R_100.windowPatterns.filter(r => r.origins.includes('manual'));
    expect(manual).toHaveLength(0);
  });

  it('zero ocorrências na janela: linha com estatística zerada e sem margem', () => {
    const e = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true, manualPatterns: [{ id: 'm', pattern: 'LLLLLLLL', contractKey: 'over:1', validate: false }] }, { store: memoryTickStore(), now: () => 0 });
    e.seed('R_100', Array.from({ length: 400 }, (_, i) => ({ sym: 'R_100', epoch: 1000 + i, digit: 5 }))); // só W no over:1
    e.setPayout('R_100', 'over:1', 0.2);
    const r = e.getView().syms.R_100.windowPatterns.find(x => x.pattern === 'LLLLLLLL')!;
    expect(r.stats.occurrences).toBe(0);
    expect(r.stats.wilson).toBe(0);
  });
});

describe('buildSymRanking', () => {
  it('sem livro, validados fica vazio; exploratório vem ordenado e limitado pelo TOP N', () => {
    const e = engineWith([]);
    const v = e.getView().syms.R_100;
    const r = buildSymRanking(v, { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2 });
    expect(r.validated).toEqual([]);
    expect(r.exploratory.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < r.exploratory.length; i++) {
      expect(compareRanked(r.exploratory[i - 1], r.exploratory[i])).toBeLessThanOrEqual(0);
    }
  });

  it('filtro por contrato mostra só aquele contrato', () => {
    const e = engineWith([]);
    const v = e.getView().syms.R_100;
    const r = buildSymRanking(v, { topN: 10, contractFilter: 'under:7', maxGales: 2, galeMult: 2 });
    expect(r.exploratory.length).toBeGreaterThan(0);
    expect(r.exploratory.every(x => x.key === 'under:7')).toBe(true);
  });

  it('o custo do contrato entra na linha', () => {
    const e = engineWith([]);
    const r = buildSymRanking(e.getView().syms.R_100, { topN: 5, contractFilter: 'over:1', maxGales: 2, galeMult: 2 });
    expect(r.exploratory[0].costPer1).toBeCloseTo(-0.04, 10); // 0,8·0,2 − 0,2
  });
});

// Dívida 42: a linha validada usa só métricas fora da amostra, inclusive a sequência de losses.
describe('linha validada: sequência de losses da validação sombra', () => {
  it('não usa a sequência da descoberta; padrão sem descoberta não fica com zero', () => {
    const e = engineWith([]);
    const v = e.getView().syms.R_100;
    const validation = { entries: 6, wins: 3, losses: 3, llr: 3, busts: 0, unitPnl: 0.1, discarded: 0,
      lossRun: 0, lossRuns: 2, lossRunTotal: 3, maxLossRun: 2, minLossRun: 1 };
    const g = {
      id: 'R_100|over:1|WWWL', sym: 'R_100', key: 'over:1', pattern: 'WWWL', origin: 'manual' as const, status: 'aprovado' as const,
      pinned: false, cutEpoch: 0, createdAt: 0, pValue: null,
      discovery: { pValue: 0.01, N: 100, stats: { occurrences: 9, wins: 0, losses: 9, rawAccuracy: 0, maxLossStreak: 9, minLossStreak: 9, avgLossStreak: 9, galeBusts: 3 } },
      validation, sprt: { llr: 3, A: 2.77, B: -1.56, entries: 6 },
      validatedAccuracy: 0.5, validatedWilson: 0.2, validatedMargin: 0.01, validatedExpectation: 0.01, rejections: 0,
    };
    const r = buildSymRanking(v, { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2 }, [g as never]);
    expect(r.validated[0].stats).toMatchObject({ maxLossStreak: 2, minLossStreak: 1, avgLossStreak: 1.5 });
  });

  it('dívida 43: taxa natural da linha validada é a teórica, a mesma base da vantagem', () => {
    const e = engineWith([]);
    const v = e.getView().syms.R_100;
    const validation = { entries: 6, wins: 3, losses: 3, llr: 3, busts: 0, unitPnl: 0.1, discarded: 0, lossRun: 0, lossRuns: 0, lossRunTotal: 0, maxLossRun: 0, minLossRun: 0 };
    const g = {
      id: 'R_100|over:1|WWWL', sym: 'R_100', key: 'over:1', pattern: 'WWWL', origin: 'gerado' as const, status: 'aprovado' as const,
      pinned: false, cutEpoch: 0, createdAt: 0, pValue: null, discovery: null,
      validation, sprt: { llr: 3, A: 2.77, B: -1.56, entries: 6 },
      validatedAccuracy: 0.9, validatedWilson: 0.5, validatedMargin: 0.01, validatedExpectation: 0.01, rejections: 0,
    };
    const st = buildSymRanking(v, { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2 }, [g as never]).validated[0].stats;
    expect(st.naturalRate).toBeCloseTo(0.8, 10); // over 1: 8 de 10 dígitos ganham
    expect(st.advantagePts).toBeCloseTo((0.9 - st.naturalRate) * 100, 10);
  });
});

describe('automático: filtro "Máx. loss seguido" com a sequência da validação', () => {
  it('padrão manual (sem descoberta) leva a sequência de losses validada, e não zero', () => {
    const manual = [{ id: 'm1', pattern: 'WWWL', contractKey: 'over:1', validate: true }];
    const e = engineWith([]);
    e.updateConfig({ manualPatterns: manual }); // a caixa "validar" põe o padrão manual no livro
    const internals = e as unknown as { book: { list(): { id: string; validation: { lossRun: number } }[] }; autoCandidates(): { id: string; maxLossStreak: number }[] };
    const p = internals.book.list().find(x => x.id === 'R_100|over:1|WWWL')!;
    expect(p).toBeDefined();
    p.validation.lossRun = 5;
    expect(internals.autoCandidates().find(c => c.id === p.id)!.maxLossStreak).toBe(5);
  });
});

describe('buildSymRanking — padrões de dígito ficam fora do card W/L', () => {
  it('APROVADO de dígito não entra nos Validados', () => {
    const e = engineWith([]);
    const v = e.getView().syms.R_100;
    const validation = { entries: 6, wins: 3, losses: 3, llr: 3, busts: 0, unitPnl: 0.1, discarded: 0, lossRun: 0, lossRuns: 0, lossRunTotal: 0, maxLossRun: 0, minLossRun: 0 };
    const g = {
      id: 'R_100|over:1|587', sym: 'R_100', key: 'over:1', pattern: '587', origin: 'digitos' as const, status: 'aprovado' as const,
      pinned: false, cutEpoch: 0, createdAt: 0, pValue: null, discovery: null,
      validation, sprt: { llr: 3, A: 2.77, B: -1.56, entries: 6 },
      validatedAccuracy: 0.9, validatedWilson: 0.5, validatedMargin: 0.01, validatedExpectation: 0.01, rejections: 0,
    };
    expect(buildSymRanking(v, { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2 }, [g as never]).validated).toEqual([]);
  });
});

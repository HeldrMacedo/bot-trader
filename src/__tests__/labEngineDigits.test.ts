import { describe, it, expect } from 'vitest';
import { PatternLabEngine, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';

const SYM = 'R_100', KEY = 'over:1';
// Over 1 ganha com 5, 8, 7 e 9: 587, 879, 795 e 958 são lucrativos nos três períodos
const BLOCK = [5, 8, 7, 9];
const ONLY_OVER1: LabConfig['contracts'] = [{ id: 'c1', kind: 'over', digit: 1, enabled: true }];
let epoch = 1000;

function make(over: Partial<LabConfig> = {}, blocks = 300) {
  epoch = 1000;
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, contracts: ONLY_OVER1, digitMinCycles: 1, ...over },
    { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 11, 12), seed: 7 },
  );
  const seed = Array.from({ length: blocks }, () => BLOCK).flat();
  e.seed(SYM, seed.map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
  e.setPayout(SYM, KEY, 0.2);
  return e;
}
const feed = (e: PatternLabEngine, ds: number[]) => ds.forEach(d => e.onTick({ sym: SYM, epoch: epoch++, digit: d }));
const digitPatterns = (e: PatternLabEngine) => e.getView().generated.patterns.filter(p => p.origin === 'digitos').map(p => p.pattern).sort();
const BRIDGE = { fire: () => true, gate: () => null, available: () => null, account: () => 'CR1' } as RealBridge;

describe('engine — indicação de dígitos', () => {
  it('o primeiro tick analisa a volatilidade e indica as consistentes como CANDIDATO', () => {
    const e = make();
    feed(e, [5]);
    expect(digitPatterns(e)).toEqual(['587', '795', '879', '958']);
    const d = e.getView().digits[SYM];
    expect(d.patterns).toHaveLength(4);
    expect(d.patterns.every(p => p.status === 'candidato' && (p.profit[2] ?? 0) > 0)).toBe(true);
    expect(d.reason).toBeNull();
    expect(e.getView().digits.R_75.reason).toBe('Aguardando a primeira análise.');
  });

  it('cota cheia limita as indicações', () => {
    const e = make({ digitMaxActive: 2 });
    feed(e, [5]);
    expect(digitPatterns(e)).toHaveLength(2);
    e.analyzeDigitsNow();
    expect(digitPatterns(e)).toHaveLength(2);
  });

  it('cota cheia é o motivo do card mesmo com histórico curto', () => {
    const e = make({ digitMaxActive: 1 });
    e.setPayout('R_75', KEY, 0.2);
    e.seed('R_75', Array.from({ length: 300 }, () => BLOCK).flat().map((digit, i) => ({ sym: 'R_75', epoch: i + 1, digit })));
    const d = e.getView().digits.R_75;
    expect(d.ticks).toBeLessThan(d.neededTicks);
    expect(d.reason).toBe('Cota de padrões de dígito cheia.');
  });

  it('payout fixo não indica e o card diz por quê', () => {
    const e = make({ digitPayout: 0.2 });
    feed(e, [5]);
    expect(digitPatterns(e)).toEqual([]);
    expect(e.getView().digits[SYM].reason).toBe('Payout fixo: indicação desligada.');
  });

  it('a validação sombra conta as entradas depois do corte', () => {
    const e = make();
    feed(e, [5]);
    feed(e, Array.from({ length: 20 }, () => BLOCK).flat().slice(1).concat([5]));
    const p = e.getView().generated.patterns.find(x => x.pattern === '587')!;
    expect(p.validation.entries).toBeGreaterThan(0);
  });
});

describe('engine — modo que opera (spec dígitos D5)', () => {
  it('manual: no W/L recusa sequência; no Dígitos opera 587 em papel', () => {
    const e = make();
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: '587' })).toEqual({ ok: false, reason: 'Padrão de dígito: troque para o modo Dígitos.' });
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' })).toEqual({ ok: false, reason: 'Padrão W/L: troque para o modo W/L.' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: '587' })).toEqual({ ok: true });
    feed(e, [5, 8, 7]);
    expect(e.getView().paper.phase).toBe('pending');
    feed(e, [9]);
    expect(e.getView().paper.records[0]).toMatchObject({ pattern: '587', result: 'WIN' });
  });

  it('o registro da entrada de dígito leva as métricas da análise de dígitos (Wilson, margem estimada, posição)', () => {
    const e = make();
    feed(e, [5]);
    e.updateConfig({ analysisMode: 'digits' });
    e.selectManual({ sym: SYM, key: KEY, pattern: '587' });
    feed(e, [8, 7, 9]);
    const m = e.getView().paper.records[0].meta;
    expect(m.origins).toEqual(['digitos']);
    expect(m.patternLen).toBe(3);
    expect(m.rank).toBeGreaterThanOrEqual(1);
    expect(m.rank).toBeLessThanOrEqual(4);
    expect(m.wilson).toBeGreaterThan(0.9);
    // payout 0.2: break-even 1/1.2; Wilson alto, margem e expectativa positivas
    expect(m.margin).toBeCloseTo(m.wilson! - 1 / 1.2, 6);
    expect(m.expectationPer1).toBeCloseTo(m.wilson! * 0.2 - (1 - m.wilson!), 6);
    expect(m.marginKind).toBe('estimada');
    expect(m.windowSize).toBe(e.getView().digits[SYM].ticks);
  });

  it('troca de modo recusada com ciclo aberto', () => {
    const e = make();
    e.updateConfig({ analysisMode: 'digits' });
    e.selectManual({ sym: SYM, key: KEY, pattern: '587' });
    feed(e, [5, 8, 7]);
    expect(e.analysisModeBlock('wl')).toBe('Ciclo em andamento: termine o gale antes de trocar de modo.');
    expect(e.analysisModeBlock('digits')).toBeNull(); // o mesmo modo nunca é recusado
  });

  it('trocar de modo solta a seleção manual da outra família', () => {
    const e = make();
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' }).ok).toBe(true);
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.getView().paper.selection).toBeNull();
  });

  it('modo trocado no meio do gale: o ciclo termina e a sequência é solta', () => {
    const e = make({ analysisMode: 'digits' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: '587' }).ok).toBe(true);
    feed(e, [5, 8, 7, 0]);
    expect(e.getView().exec.galeLevel).toBe(1);
    e.updateConfig({ analysisMode: 'wl' }); // o tick da perda chegou entre a checagem da tela e a config
    expect(e.getView().paper.selection).toMatchObject({ pattern: '587' });
    feed(e, [5, 8, 7, 9]);
    expect(e.getView().paper.records).toHaveLength(2);
    expect(e.getView().paper.selection).toBeNull();
  });

  it('automático: candidatos só da família do modo ativo', () => {
    const e = make();
    feed(e, [5]);
    const fams = () => (e as unknown as { autoCandidates(): { pattern: string }[] }).autoCandidates().map(c => c.pattern);
    expect(fams().some(p => /^\d{3}$/.test(p))).toBe(false);
    e.updateConfig({ analysisMode: 'digits' });
    expect(fams().length).toBe(4);
    expect(fams().every(p => /^\d{3}$/.test(p))).toBe(true);
  });
});

const DIGIT_REAL = 'Sequência de dígito no REAL só quando APROVADA com margem validada positiva.';

describe('engine — REAL de dígitos (fase 2, spec dígitos D8)', () => {
  it('modo Dígitos pode ligar o REAL; a troca de modo com REAL ligado é aceita', () => {
    const e = make();
    e.setRealBridge(BRIDGE);
    expect(e.requestMode('REAL').ok).toBe(true);
    expect(e.analysisModeBlock('digits')).toBeNull();
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.requestMode('REAL').ok).toBe(true);
  });

  it('manual REAL: sequência sem APROVADO com margem > 0 é recusada, sem confirmação', () => {
    const e = make();
    feed(e, [5]);
    e.setRealBridge(BRIDGE);
    e.updateConfig({ analysisMode: 'digits' });
    e.requestMode('REAL');
    const r = e.selectManual({ sym: SYM, key: KEY, pattern: '587' }, { confirmUnvalidated: true });
    expect(r).toEqual({ ok: false, reason: DIGIT_REAL });
  });

  it('ligar o REAL com sequência de dígito travada sem aprovação é recusado, mesmo confirmando', () => {
    const e = make();
    feed(e, [5]);
    e.setRealBridge(BRIDGE);
    e.updateConfig({ analysisMode: 'digits' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: '587' }).ok).toBe(true);
    expect(e.requestMode('REAL', { confirmUnvalidated: true })).toEqual({ ok: false, reason: DIGIT_REAL });
    expect(e.getView().exec.mode).toBe('PAPEL');
  });
});

describe('engine — recarga da página com sequência de dígito travada (Foco da revisão 2)', () => {
  it('a seleção de dígito volta no modo Dígitos; no modo W/L é solta', () => {
    const e = make({ analysisMode: 'digits' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: '587' })).toEqual({ ok: true });
    const snap = JSON.parse(JSON.stringify(e.snapshotPaper()));
    const back = make({ analysisMode: 'digits' });
    back.restorePaper(snap);
    expect(back.getView().paper.selection).toMatchObject({ pattern: '587' });
    const wl = make();
    wl.restorePaper(snap);
    expect(wl.getView().paper.selection).toBeNull();
  });

  it('segunda carga do histórico: a formação usa os últimos dígitos dela, não os da primeira', () => {
    const e = make({ analysisMode: 'digits' });
    e.selectManual({ sym: SYM, key: KEY, pattern: '587' });
    const back = make({ analysisMode: 'digits' });
    back.restorePaper(JSON.parse(JSON.stringify(e.snapshotPaper())));
    const load = (ds: number[]) => back.seed(SYM, ds.map((digit, i) => ({ sym: SYM, epoch: i + 1, digit })));
    load([9, 9, 5, 8]);             // ticks salvos no navegador
    load([9, 9, 5, 8, 4, 2, 2]);    // histórico completo da Deriv
    feed(back, [7]);                // 2 2 7
    expect(back.getView().paper.phase).toBe('waiting');
  });
});

import { describe, it, expect } from 'vitest';
import { ShadowValidator, type ValidatorCtx } from '../app/services/patternLab/validation';
import { PatternBook, patternId, type BookCfg } from '../app/services/patternLab/lifecycle';
import type { DiscoveryResult } from '../app/services/patternLab/discovery';
import { DEFAULT_LAB_CONFIG, type PatternStats } from '../app/services/patternLab/types';

const cfg: BookCfg & { maxGales: number; galeMult: number } = { ...DEFAULT_LAB_CONFIG, maxGales: 2, galeMult: 2 };
const ST: PatternStats = { occurrences: 40, wins: 38, losses: 2, rawAccuracy: 0.95, maxLossStreak: 1, minLossStreak: 1, avgLossStreak: 1, galeBusts: 0 };
const NOW = 1_700_000_000_000;
const CUT = 1000;

function setup(patterns: string[] = ['LLLL'], key = 'over:1', over: Partial<typeof cfg> = {}) {
  const cfgT = { ...cfg, ...over };
  const book = new PatternBook();
  const result: DiscoveryResult = { N: 100, candidates: patterns.map(pattern => ({ sym: 'R_100', key, pattern, pValue: 0.001, stats: ST })) };
  book.ingest(result, { epochOf: () => CUT, seqOf: () => 0, now: NOW }, cfgT);
  const v = new ShadowValidator();
  let epoch = CUT;
  let seq = 0;
  let payout: number | null = 0.2;
  const feed = (digits: number[], opts: { epochs?: number[]; active?: Set<string> } = {}) => {
    digits.forEach((d, i) => {
      seq++;
      epoch = opts.epochs ? opts.epochs[i] : epoch + 1;
      const ctx: ValidatorCtx = { book, cfg: cfgT, payoutFor: () => payout, seq, now: NOW + seq, activeKeys: opts.active };
      v.onTick('R_100', epoch, d, ctx);
    });
  };
  return { book, v, feed, setPayout: (p: number | null) => { payout = p; }, id: (p: string) => patternId('R_100', key, p), seqNow: () => seq };
}

// Over 1: dígitos 0 e 1 são L; 2..9 são W.
const L = 0, W = 5;

describe('ShadowValidator', () => {
  it('ticks com epoch ≤ cutEpoch são ignorados (sem vazamento)', () => {
    const t = setup();
    t.feed([L, L, L, L, W], { epochs: [CUT - 4, CUT - 3, CUT - 2, CUT - 1, CUT] });
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(0);
    expect(t.book.get(t.id('LLLL'))!.status).toBe('candidato');
  });

  it('padrão parcialmente antes do corte não conta: precisa formar inteiro depois', () => {
    const t = setup();
    t.feed([L, L, L], { epochs: [CUT - 1, CUT, CUT + 1] }); // só 1 L pós-corte
    t.feed([L, W]);                                          // L L(depois) ... ainda incompleto
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(0);
  });

  it('forma o padrão, o tick seguinte é a entrada: vitória e derrota liquidam com o payout do disparo', () => {
    const t = setup();
    t.feed([L, L, L, L]);
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(0);
    t.setPayout(0.9); // mudou depois do disparo: não vale
    t.feed([W]);
    const p = t.book.get(t.id('LLLL'))!;
    expect(p.validation).toMatchObject({ entries: 1, wins: 1, losses: 0, busts: 0 });
    expect(p.validation.unitPnl).toBeCloseTo(0.2, 6);
    expect(p.lastP0).toBeCloseTo(1 / 1.2, 6);
    expect(p.status).toBe('em_prova');
  });

  it('D2: depois da entrada, o próximo padrão só vale se formar inteiro após o tick de entrada', () => {
    const t = setup();
    t.feed([L, L, L, L, L]);         // entrada = L (derrota), tick de entrada é o 5º
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(1);
    t.feed([L, L, L]);               // só 3 L depois da entrada
    t.feed([W]);                     // quebra
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(1);
    t.feed([L, L, L, L, W]);         // forma depois da entrada: nova entrada vitoriosa
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(2);
  });

  it('D1: o gale espera o padrão se formar de novo e conta estouro no último nível', () => {
    const t = setup(['LLLL'], 'over:1', { approveMaxBusts: 5 }); // maxGales 2, mult 2; o estouro não reprova aqui
    t.feed([L, L, L, L, L]);                  // nível 0 perde (stake 1)
    t.feed([L, L, L, L, L]);                  // reforma, nível 1 perde (stake 2)
    t.feed([L, L, L, L, L]);                  // reforma, nível 2 perde (stake 4) = estouro
    const p = t.book.get(t.id('LLLL'))!;
    expect(p.validation).toMatchObject({ entries: 3, losses: 3, busts: 1 });
    expect(p.validation.unitPnl).toBeCloseTo(-7, 6);
    t.feed([L, L, L, L, W]);                  // novo ciclo, nível 0 de novo: +0,2
    expect(t.book.get(t.id('LLLL'))!.validation.unitPnl).toBeCloseTo(-7 + 0.2, 6);
  });

  it('payout ausente no disparo descarta a entrada: não conta no LLR nem nas estatísticas (D17)', () => {
    const t = setup();
    t.setPayout(null);
    t.feed([L, L, L, L, W]);
    const p = t.book.get(t.id('LLLL'))!;
    expect(p.validation).toMatchObject({ entries: 0, llr: 0, discarded: 1 });
    expect(p.status).toBe('candidato');
  });

  it('o disparo descartado ainda consome a ocorrência (mesma regra D2 da descoberta)', () => {
    const t = setup();
    t.setPayout(null);
    t.feed([L, L, L, L, L]);       // disparo descartado; tick de entrada = 5º
    t.setPayout(0.2);
    t.feed([L, L, L, W]);          // só 3 L depois da entrada: nada
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(0);
  });

  it('vários padrões do mesmo sym disparam em paralelo (sem limite de uma operação por vez)', () => {
    const t = setup(['LLLL', 'LLLW']);
    t.feed([L, L, L, L, W]);   // LLLL dispara no 4º; LLLW só forma depois do W
    t.feed([L, L, L, W, W]);
    const a = t.book.get(t.id('LLLL'))!.validation.entries;
    const b = t.book.get(t.id('LLLW'))!.validation.entries;
    expect(a).toBeGreaterThanOrEqual(1);
    expect(b).toBeGreaterThanOrEqual(1);
  });

  it('SUSPENSO e REPROVADO não são avaliados', () => {
    const t = setup();
    const p = t.book.get(t.id('LLLL'))!;
    p.status = 'suspenso';
    t.feed([L, L, L, L, W]);
    expect(p.validation.entries).toBe(0);
  });

  it('o recorte novo do livro (reativar) reinicia o estado interno', () => {
    const t = setup();
    t.feed([L, L, L]);                       // 3 L acumulados
    const p = t.book.get(t.id('LLLL'))!;
    p.cutEpoch = CUT + 100;                  // como numa reativação
    t.feed([L], { epochs: [CUT + 101] });    // 1 L pós-corte novo: não completa
    expect(p.validation.entries).toBe(0);
    t.feed([L, L, L, W], { epochs: [CUT + 102, CUT + 103, CUT + 104, CUT + 105] });
    expect(p.validation.entries).toBe(1);
  });

  it('entriesInLast conta os disparos do par sym × contrato na janela de ticks', () => {
    const t = setup(['LLLL', 'LLLW']);
    t.feed([L, L, L, L, W, L, L, L, W, W]);
    const total = t.v.entriesInLast('R_100', 'over:1', t.seqNow(), 500);
    expect(total).toBeGreaterThanOrEqual(2);
    expect(t.v.entriesInLast('R_100', 'over:1', t.seqNow() + 1000, 500)).toBe(0);
    expect(t.v.entriesInLast('R_100', 'under:7', t.seqNow(), 500)).toBe(0);
  });

  it('fim a fim: sequência de vitórias sobe o LLR até aprovar', () => {
    const t = setup(['LLLL']);
    t.setPayout(1); // empate 50%: A é cruzado na 48ª entrada
    const cycle = [L, L, L, L, W];
    for (let i = 0; i < 130 && t.book.get(t.id('LLLL'))!.status !== 'aprovado'; i++) t.feed(cycle);
    const p = t.book.get(t.id('LLLL'))!;
    expect(p.status).toBe('aprovado');
    expect(p.validation.entries).toBeGreaterThanOrEqual(100);
  });
});

describe('ShadowValidator.prune (#29)', () => {
  it('esquece o estado de padrões que saíram do livro', () => {
    const t = setup();
    t.feed([L, L, L]);                       // 3 L acumulados no estado interno
    const id = t.id('LLLL');
    t.book.remove(id);
    t.v.prune(new Set(t.book.list().map(p => p.id)));
    t.book.addManual('R_100', 'over:1', 'LLLL', { epochOf: () => CUT, seqOf: () => 0, now: NOW }, cfg);
    t.feed([L]);                             // sem o resíduo, 1 L não completa o padrão
    expect(t.book.get(id)!.validation.entries).toBe(0);
    t.feed([L, L, L, W]);
    expect(t.book.get(id)!.validation.entries).toBe(1);
  });
});

// Dívida 44: contrato desativado não deixa entrada aberta para liquidar muito depois, com o p0 antigo.
describe('ShadowValidator: contrato desativado', () => {
  it('descarta a entrada aberta e o ciclo; na volta o padrão precisa se formar de novo', () => {
    const t = setup();
    t.feed([L, L, L, L]);                          // padrão formado: entrada aberta no próximo tick
    t.feed([W, W, W], { active: new Set() });      // contrato desativado
    t.feed([W]);                                   // volta: a entrada antiga não liquida aqui
    const v = t.book.get(t.id('LLLL'))!.validation;
    expect(v.entries).toBe(0);
    expect(v.discarded).toBe(0);
    t.feed([L, L, L, L, W]);                       // nova formação depois da volta: entrada normal
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(1);
  });
});

describe('ShadowValidator — sequência de dígitos (spec dígitos 5.3)', () => {
  function digitSetup() {
    const cfgT = { ...cfg };
    const book = new PatternBook();
    book.addDigit('R_100', 'over:1', '587', { epochOf: () => CUT, seqOf: () => 0, now: NOW });
    const v = new ShadowValidator();
    let epoch = CUT, seq = 0;
    const feed = (digits: number[]) => digits.forEach(d => {
      seq++; epoch++;
      v.onTick('R_100', epoch, d, { book, cfg: cfgT, payoutFor: () => 0.2, seq, now: NOW + seq });
    });
    return { book, feed, id: patternId('R_100', 'over:1', '587') };
  }

  it('dispara na formação depois do corte e liquida no tick seguinte', () => {
    const t = digitSetup();
    t.feed([5, 8, 7]);
    expect(t.book.get(t.id)!.validation.entries).toBe(0); // entrada aberta
    t.feed([9]);
    expect(t.book.get(t.id)!.validation).toMatchObject({ entries: 1, wins: 1 });
  });

  it('LOSS: o gale espera a próxima formação', () => {
    const t = digitSetup();
    t.feed([5, 8, 7, 0]);           // LOSS no nível 0
    t.feed([3, 3, 3]);              // sem formação: nada
    expect(t.book.get(t.id)!.validation.entries).toBe(1);
    t.feed([5, 8, 7, 9]);           // forma de novo: WIN no gale
    expect(t.book.get(t.id)!.validation).toMatchObject({ entries: 2, wins: 1, busts: 0 });
  });

  it('dígitos antes do corte não formam a sequência', () => {
    const book = new PatternBook();
    book.addDigit('R_100', 'over:1', '587', { epochOf: () => CUT, seqOf: () => 0, now: NOW });
    const v = new ShadowValidator();
    const ctx = (seq: number) => ({ book, cfg, payoutFor: () => 0.2, seq, now: NOW + seq });
    v.onTick('R_100', CUT - 1, 5, ctx(1));
    v.onTick('R_100', CUT, 8, ctx(2));
    v.onTick('R_100', CUT + 1, 7, ctx(3)); // só o 7 é pós-corte: não forma
    v.onTick('R_100', CUT + 2, 9, ctx(4));
    expect(book.get(patternId('R_100', 'over:1', '587'))!.validation.entries).toBe(0);
  });
});

describe('ShadowValidator: interrupção não apaga o gale da sombra', () => {
  it('contrato desativado entre os níveis: o terceiro loss ainda é o estouro', () => {
    const t = setup();                             // maxGales 2
    t.feed([L, L, L, L, L, L, L, L, L, L]);        // níveis 0 e 1 perdem
    expect(t.book.get(t.id('LLLL'))!.validation).toMatchObject({ entries: 2, busts: 0 });
    t.feed([W, W], { active: new Set() });
    t.feed([L, L, L, L, L]);                       // nível 2 perde
    expect(t.book.get(t.id('LLLL'))!.validation).toMatchObject({ entries: 3, busts: 1 });
  });

  it('interrupt: ticks de antes da lacuna não completam o padrão e a entrada aberta cai sem contar', () => {
    const t = setup();
    t.feed([L, L, L]);
    t.v.interrupt('R_100');
    t.feed([L, W]);
    expect(t.book.get(t.id('LLLL'))!.validation.entries).toBe(0);
    t.feed([L, L, L, L]);                          // entrada aberta
    t.v.interrupt('R_100');
    t.feed([W]);
    expect(t.book.get(t.id('LLLL'))!.validation).toMatchObject({ entries: 0, discarded: 0 });
  });
});

describe('ShadowValidator: o gale da sombra sobrevive a recarregar', () => {
  it('dois losses, reabrir e o terceiro loss: estouro contado', () => {
    const t = setup();                              // maxGales 2
    t.feed([L, L, L, L, L, L, L, L, L, L]);
    const book = new PatternBook();
    book.restore(JSON.parse(JSON.stringify(t.book.snapshot())));
    const v = new ShadowValidator();
    [L, L, L, L, L].forEach((d, i) => v.onTick('R_100', CUT + 100 + i, d, { book, cfg, payoutFor: () => 0.2, seq: 100 + i, now: NOW }));
    expect(book.get(t.id('LLLL'))!.validation).toMatchObject({ entries: 3, busts: 1 });
  });
});

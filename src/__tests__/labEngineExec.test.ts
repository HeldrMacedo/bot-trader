import { describe, it, expect } from 'vitest';
import { PatternLabEngine, APPROVED_REAL_NEEDS_MARGIN, FALLEN_REAL_BLOCKED, GENERATED_REAL_NEEDS_APPROVED, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig, type LabStatus } from '../app/services/patternLab/types';
import { mulberry32 } from '../app/services/patternLab/stats';
import { patternId } from '../app/services/patternLab/lifecycle';
import type { RealEntryRequest } from '../app/services/patternLab/decision';

const SYM = 'R_100', KEY = 'over:1', PAT = 'LLLL';
const ID = patternId(SYM, KEY, PAT);
const W = 5, L = 0;
const random = (n: number, seed: number) => { const r = mulberry32(seed); return Array.from({ length: n }, () => Math.floor(r() * 10)); };

let epoch = 100000;
let clock = Date.UTC(2026, 10, 28, 15, 0, 0);

function bridge(over: Partial<RealBridge> = {}) {
  const fired: RealEntryRequest[] = [];
  const b: RealBridge & { fired: RealEntryRequest[] } = {
    fired,
    fire: (r) => { fired.push(r); return true; },
    gate: () => null,
    available: () => null, account: () => 'CR1',
    ...over,
  };
  return b;
}

function make(over: Partial<LabConfig> = {}, status: LabStatus = 'aprovado', origin: 'gerado' | 'manual' = 'gerado') {
  epoch = 100000;
  clock = Date.UTC(2026, 10, 28, 15, 0, 0);
  const e = new PatternLabEngine(
    { ...DEFAULT_LAB_CONFIG, labOn: true, exec: 'auto', contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], ...over },
    { store: memoryTickStore(), now: () => clock, seed: 7 },
  );
  e.seed(SYM, random(600, 5).map(d => ({ sym: SYM, epoch: epoch++, digit: d })));
  e.setPayout(SYM, KEY, 0.2);
  e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: PAT, origin }] }));
  const book = (e as unknown as { book: { get(id: string): any } }).book;
  const p = book.get(ID);
  p.status = status;
  if (status === 'aprovado' || status === 'em_prova') {
    p.validation.entries = 150; p.validation.wins = 142; p.validation.losses = 8;
    p.approval = { at: 0, entries: 150, accuracy: 142 / 150 };
  }
  return e;
}
const feed = (e: PatternLabEngine, ds: number[]) => ds.forEach(d => { clock += 1000; e.onTick({ sym: SYM, epoch: epoch++, digit: d }); });
const LLLL = [L, L, L, L];
const view = (e: PatternLabEngine) => e.getView();

describe('automático em PAPEL', () => {
  it('entra no padrão aprovado quando ele dispara e liquida no tick seguinte', () => {
    const e = make();
    feed(e, LLLL);
    expect(view(e).paper.phase).toBe('pending');
    expect(view(e).paper.selection).toMatchObject({ sym: SYM, key: KEY, pattern: PAT });
    feed(e, [7]);
    const rec = view(e).paper.records[0];
    expect(rec).toMatchObject({ mode: 'PAPEL', pattern: PAT, result: 'WIN' });
    expect(rec.meta.status).toBe('aprovado');
    expect(rec.meta.marginKind).toBe('validada');
    expect(rec.meta.validationEntries).toBeGreaterThanOrEqual(150);
  });

  it('PAPEL também aceita EM PROVA', () => {
    const e = make({}, 'em_prova');
    feed(e, LLLL);
    expect(view(e).paper.phase).toBe('pending');
  });

  it('candidato nunca entra', () => {
    const e = make({}, 'candidato');
    feed(e, LLLL);
    expect(view(e).paper.phase).toBe('idle');
  });

  it('manual não escolhe sozinho', () => {
    const e = make({ exec: 'manual' });
    feed(e, LLLL);
    expect(view(e).paper.phase).toBe('idle');
  });

  it('gale: perde, espera o padrão se formar de novo e fica travado no mesmo alvo', () => {
    const e = make();
    feed(e, [...LLLL, L]);               // entrada perde
    expect(view(e).paper.galeLevel).toBe(1);
    expect(view(e).paper.locked).toBe(true);
    feed(e, [W, W]);
    expect(view(e).paper.phase).toBe('waiting');
    feed(e, [W, ...LLLL]);               // reforma
    expect(view(e).paper.phase).toBe('pending');
  });

  it('contrato desativado no meio do gale: o ciclo ainda reentra e termina (D29)', () => {
    const e = make({ contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    feed(e, [...LLLL, L]);
    expect(view(e).paper.galeLevel).toBe(1);
    e.updateConfig({ contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: false }, { id: 'c2', kind: 'under', digit: 7, enabled: true }] });
    feed(e, [W, ...LLLL]);
    expect(view(e).paper.phase).toBe('pending');
    feed(e, [7]);
    expect(view(e).paper).toMatchObject({ galeLevel: 0, selection: null });
  });

  it('status: sem aprovado mostra "Aguardando padrão validado"', () => {
    const e = make({}, 'candidato');
    expect(view(e).exec.status).toBe('Aguardando padrão validado');
    const f = make({}, 'em_prova');
    expect(view(f).exec.status).not.toBe('Aguardando padrão validado'); // PAPEL aceita EM PROVA
  });
});

describe('modo REAL', () => {
  it('nasce PAPEL e REAL exige a ponte disponível', () => {
    const e = make();
    expect(view(e).exec.mode).toBe('PAPEL');
    expect(e.requestMode('REAL')).toEqual({ ok: false, reason: expect.stringMatching(/ponte|indispon/i) });
    e.setRealBridge(bridge({ available: () => 'Conecte uma conta para operar no real.' }));
    expect(e.requestMode('REAL')).toEqual({ ok: false, reason: 'Conecte uma conta para operar no real.' });
    e.setRealBridge(bridge());
    expect(e.requestMode('REAL')).toMatchObject({ ok: true, applied: true });
    expect(view(e).exec.mode).toBe('REAL');
  });

  it('REAL escolhe só APROVADO com margem validada > 0 e pede a entrada à ponte', () => {
    const e = make();
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    expect(b.fired).toHaveLength(1);
    expect(b.fired[0]).toMatchObject({ sym: SYM, key: KEY, pattern: PAT, galeLevel: 0, kind: 'over', barrier: 1 });
    expect(view(e).paper.balance).toBe(100);
    feed(e, [7]);                        // tick seguinte NÃO liquida: quem liquida é o engine clássico
    expect(view(e).paper.realRecords).toHaveLength(0);
  });

  it('REAL ignora EM PROVA e mostra "Aguardando padrão validado"', () => {
    const e = make({}, 'em_prova');
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    expect(b.fired).toHaveLength(0);
    expect(view(e).exec.status).toBe('Aguardando padrão validado');
  });

  it('REAL não escolhe aprovado sem margem validada positiva', () => {
    const e = make();
    const p = (e as unknown as { book: { get(id: string): any } }).book.get(ID);
    p.validation.wins = 110; p.validation.losses = 40; // Wilson ~0,66 < empate 0,833
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    expect(b.fired).toHaveLength(0);
  });

  it('recordRealResult grava o registro REAL e segue o ciclo; vitória zera o gale', () => {
    const e = make();
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 7 });
    const v = view(e).paper;
    expect(v.realRecords).toHaveLength(1);
    expect(v.realRecords[0]).toMatchObject({ mode: 'REAL', result: 'WIN', stake: 1, balance: null });
    expect(v.balance).toBe(100);
    expect(v.phase).toBe('idle');
  });

  it('estouro no real zera o gale e liga a pausa da volatilidade', () => {
    const e = make({ maxGales: 1, pauseOn: true, pauseTrigger: 'bust', pauseMinutes: 10 });
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    feed(e, [W, ...LLLL]);
    e.recordRealResult({ win: false, profit: -2.1, stake: 2.1, entryDigit: L, exitDigit: 0 });
    expect(view(e).paper.galeLevel).toBe(0);
    expect(view(e).exec.pauses.map(p => p.sym)).toEqual([SYM]);
    const before = b.fired.length;
    feed(e, [W, ...LLLL, 7]);
    expect(b.fired.length).toBe(before); // pausado: o automático não entra
  });

  it('Liberar encerra a pausa', () => {
    const e = make({ maxGales: 0, pauseOn: true, pauseTrigger: 'bust', pauseMinutes: 10 });
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    expect(view(e).exec.pauses).toHaveLength(1);
    e.releasePause(SYM);
    expect(view(e).exec.pauses).toHaveLength(0);
    feed(e, [W, ...LLLL]);
    expect(b.fired.length).toBe(2);
  });

  it('a pausa expira com o relógio', () => {
    const e = make({ maxGales: 0, pauseOn: true, pauseTrigger: 'bust', pauseMinutes: 1 });
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    clock += 61_000;
    expect(view(e).exec.pauses).toHaveLength(0);
  });

  it('porta fechada (stop, robô clássico ligado) não entra e mostra o motivo', () => {
    const e = make();
    const b = bridge({ gate: () => 'Stop Loss do real atingido.' });
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    expect(b.fired).toHaveLength(0);
    expect(view(e).exec.gateReason).toBe('Stop Loss do real atingido.');
  });

  it('realAborted (erro de compra) libera sem contar gale', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.realAborted();
    expect(view(e).paper.phase).toBe('idle');
    expect(view(e).paper.galeLevel).toBe(0);
  });

  it('troca de modo pedida no meio do gale só vale no fim do ciclo', () => {
    const e = make();
    e.setRealBridge(bridge());
    feed(e, [...LLLL, L]);                       // PAPEL perde: gale em andamento
    expect(view(e).paper.locked).toBe(true);
    const r = e.requestMode('REAL');
    expect(r).toMatchObject({ ok: true, applied: false });
    expect(view(e).exec.mode).toBe('PAPEL');
    expect(view(e).exec.pendingMode).toBe('REAL');
    feed(e, [W, ...LLLL, 7]);                    // reforma e ganha: ciclo termina
    expect(view(e).exec.mode).toBe('REAL');
    expect(view(e).exec.pendingMode).toBeNull();
  });

  it('o modo nunca é gravado: nova instância volta PAPEL', async () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    await e.flush();
    const store = (e as unknown as { deps: { store: any } }).deps.store;
    const f = new PatternLabEngine({ ...DEFAULT_LAB_CONFIG, labOn: true }, { store, now: () => clock, seed: 1 });
    await f.loadPaper(); await f.loadLab();
    expect(f.getView().exec.mode).toBe('PAPEL');
  });
});

describe('manual real com padrão não validado', () => {
  it('pede confirmação com a expectativa estimada; confirmando, trava o padrão', () => {
    const e = make({ exec: 'manual' }, 'candidato');
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    const sel = { sym: SYM, key: KEY, pattern: 'WWWL' };
    const r = e.selectManual(sel);
    expect(r).toMatchObject({ ok: false, needsConfirm: true });
    expect((r as { reason: string }).reason).toMatch(/^Padrão sem validação fora da amostra\. Expectativa estimada: [−+]?\d+,\d¢ por \$1\. Confirmar\?$/);
    expect(e.selectManual(sel, { confirmUnvalidated: true })).toEqual({ ok: true });
    expect(view(e).paper.selection?.pattern).toBe('WWWL');
  });

  it('padrão APROVADO no real não pede confirmação', () => {
    const e = make({ exec: 'manual' }, 'aprovado');
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT })).toEqual({ ok: true });
  });

  it('em PAPEL nunca pede confirmação', () => {
    const e = make({ exec: 'manual' }, 'candidato');
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' })).toEqual({ ok: true });
  });

  it('manual REAL entra pelo padrão escolhido e a pausa só avisa (não bloqueia)', () => {
    const e = make({ exec: 'manual', pauseOn: true }, 'aprovado');
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    feed(e, LLLL);
    expect(b.fired).toHaveLength(1);
  });
});

describe('REAL × config e filtros', () => {
  it('filtro "só contrato X" e vantagem mínima valem no automático', () => {
    const e = make({ autoOnlyContract: 'under:7' });
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    expect(b.fired).toHaveLength(0);
  });

  it('com labOn desligado nenhuma ponte é chamada (exec contexto vazio)', () => {
    const e = make({ labOn: false });
    const b = bridge();
    e.setRealBridge(b);
    feed(e, LLLL);
    expect(b.fired).toHaveLength(0);
  });
});

describe('revisão da Fase 4 — real', () => {
  const book = (e: PatternLabEngine) => (e as unknown as { book: { get(id: string): any } }).book;

  it('I1: manual em PAPEL com padrão sem validação; trocar para REAL pede a confirmação do item 12', () => {
    const e = make({ exec: 'manual' }, 'candidato', 'manual');
    const b = bridge();
    e.setRealBridge(b);
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT })).toEqual({ ok: true });
    const r = e.requestMode('REAL');
    expect(r).toMatchObject({ ok: false, needsConfirm: true });
    expect((r as { reason: string }).reason).toMatch(/^Padrão sem validação fora da amostra/);
    expect(view(e).exec.mode).toBe('PAPEL');
    expect(e.requestMode('REAL', { confirmUnvalidated: true })).toMatchObject({ ok: true, applied: true });
    feed(e, LLLL);
    expect(b.fired).toHaveLength(1);
  });

  it.each(['manual', 'gerado'] as const)('R15: aprovado (%s) que cai para EM QUEDA para de operar no REAL, sem confirmação possível', (origin) => {
    const e = make({ exec: 'manual' }, 'aprovado', origin);
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT })).toEqual({ ok: true });
    book(e).get(ID).status = 'em_queda';
    feed(e, LLLL);
    expect(b.fired).toHaveLength(0);
    const reason = origin === 'gerado' ? GENERATED_REAL_NEEDS_APPROVED : FALLEN_REAL_BLOCKED;
    expect(view(e).exec.gateReason).toBe(reason);
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: false, reason });
    feed(e, [W, ...LLLL]);
    expect(b.fired).toHaveLength(0);
  });

  it('R15: manual confirmado que cai no meio do gale encerra o ciclo, com o motivo na tela', () => {
    const e = make({ exec: 'manual' }, 'em_prova', 'manual');
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT }); // o aviso vem antes do confirmar
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true });
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    expect(view(e).paper.galeLevel).toBe(1);
    book(e).get(ID).status = 'reprovado';
    feed(e, [W]);
    expect(view(e).paper).toMatchObject({ galeLevel: 0, locked: false });
    expect(view(e).exec.gateReason).toBe(FALLEN_REAL_BLOCKED);
    feed(e, LLLL);
    expect(b.fired).toHaveLength(1);
  });

  it.each(['na hora', 'com o resultado tardio'])('gerado aprovado removido do livro no meio do gale (%s): o ciclo REAL acaba', (when) => {
    const e = make({ exec: 'manual' });
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    feed(e, LLLL);
    const loss = { win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 };
    if (when === 'na hora') { e.recordRealResult(loss); e.removePattern(ID); }
    else { e.realAborted({ late: true }); e.removePattern(ID); e.recordLateRealResult(loss); }
    expect(view(e).paper.galeLevel).toBe(1);
    feed(e, [W, ...LLLL]);
    expect(b.fired).toHaveLength(1);
    expect(view(e).paper.galeLevel).toBe(0);
  });

  it('manual APROVADO que perdeu a margem não aceita confirmação, nem fixado', () => {
    const e = make({ exec: 'manual' }, 'aprovado', 'manual');
    e.pinPattern(ID, true);
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    e.setPayout(SYM, KEY, 0.01); // empate em 99%: a margem validada fica negativa
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: false, reason: APPROVED_REAL_NEEDS_MARGIN });
    e.setPayout(SYM, KEY, 0.2);
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT })).toEqual({ ok: true });
  });

  it('a confirmação vale só para o padrão do aviso: trocar a seleção antes de confirmar pede de novo', () => {
    const e = make({ exec: 'manual' }, 'em_prova', 'manual');
    e.setRealBridge(bridge());
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    expect(e.requestMode('REAL')).toMatchObject({ ok: false, needsConfirm: true });
    e.selectManual({ sym: SYM, key: KEY, pattern: 'WWWL' });
    expect(e.requestMode('REAL', { confirmUnvalidated: true })).toMatchObject({ ok: false, needsConfirm: true });
    expect(view(e).exec.mode).toBe('PAPEL');
    expect(e.requestMode('REAL', { confirmUnvalidated: true })).toEqual({ ok: true, applied: true });
  });

  it.each([
    ['gerado em prova', 'em_prova', 'gerado', GENERATED_REAL_NEEDS_APPROVED],
    ['gerado candidato', 'candidato', 'gerado', GENERATED_REAL_NEEDS_APPROVED],
    ['manual suspenso', 'suspenso', 'manual', FALLEN_REAL_BLOCKED],
  ] as const)('R15: %s não aceita confirmação, nem ao travar nem ao ligar o REAL', (_n, status, origin, reason) => {
    const e = make({ exec: 'manual' }, status, origin);
    e.setRealBridge(bridge());
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    expect(e.requestMode('REAL', { confirmUnvalidated: true })).toEqual({ ok: false, reason });
    e.clearManual();
    e.requestMode('REAL');
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: false, reason });
  });

  it('R15: fixado em queda continua barrado (5.4) e a confirmação do manual em prova não muda o status', () => {
    const e = make({ exec: 'manual' }, 'em_queda', 'manual');
    e.pinPattern(ID, true);
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: false, reason: FALLEN_REAL_BLOCKED });
    book(e).get(ID).status = 'em_prova';
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT }); // o aviso vem antes do confirmar
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }, { confirmUnvalidated: true })).toEqual({ ok: true });
    expect(book(e).get(ID).status).toBe('em_prova');
  });

  it('I2: Encerrar ciclo solta o gale', () => {
    const e = make();
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    expect(e.endCycle()).toMatchObject({ ok: false }); // entrada aberta: espera liquidar
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    expect(view(e).paper.galeLevel).toBe(1);
    expect(e.endCycle()).toEqual({ ok: true });
    expect(view(e).paper.galeLevel).toBe(0);
    expect(view(e).paper.locked).toBe(false);
  });

  it('I2: voltar ao papel no meio do gale real (sem entrada aberta) vale na hora e zera o gale', () => {
    const e = make();
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    expect(e.requestMode('PAPEL')).toMatchObject({ ok: true, applied: true });
    expect(view(e).exec.mode).toBe('PAPEL');
    expect(view(e).paper.galeLevel).toBe(0);
  });

  it('I2: automático REAL abandona o ciclo quando o padrão travado deixa de ser APROVADO', () => {
    const e = make();
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    book(e).get(ID).status = 'reprovado';
    feed(e, [W]);
    expect(view(e).paper.galeLevel).toBe(0);
    expect(view(e).paper.locked).toBe(false);
  });
});

describe('revisão da Fase 4 — falha da ponte', () => {
  it('ponte que lança no gate/fire não derruba o onTick nem a gravação de ticks', async () => {
    const e = make();
    e.setRealBridge(bridge({ gate: () => { throw new Error('boom'); } }));
    e.requestMode('REAL');
    expect(() => feed(e, [...LLLL, 7, 7])).not.toThrow();
    await e.flush();
    const store = (e as unknown as { deps: { store: { last(s: string, n: number): Promise<unknown[]> } } }).deps.store;
    expect((await store.last(SYM, 1000)).length).toBe(6); // seed não regrava: só os 6 ao vivo
  });
});

describe('resumos do REAL separados do papel (#36)', () => {
  it('view.paper.real traz resumo do dia e por padrão só das entradas REAL', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 7 });
    feed(e, [W, ...LLLL]);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    const p = view(e).paper;
    expect(p.real.today).toMatchObject({ entries: 2, wins: 1, losses: 1 });
    expect(p.real.today.pnl).toBeCloseTo(-0.8, 6);
    expect(p.real.pnl).toBeCloseTo(-0.8, 6);
    expect(p.real.byPattern).toHaveLength(1);
    expect(p.real.byPattern[0]).toMatchObject({ sym: SYM, key: KEY, pattern: PAT, entries: 2 });
    expect(p.byPattern).toHaveLength(0);          // papel intacto
    expect(p.today.entries).toBe(0);
    expect(p.balance).toBe(100);
  });
});

describe('pausa por N losses no meio do gale (#35)', () => {
  const cfgLoss = { pauseOn: true, pauseTrigger: 'losses' as const, pauseLosses: 1, pauseMinutes: 5, maxGales: 2 };

  it('configurado por losses: pausa no meio do gale e o gale NÃO reentra enquanto pausado', () => {
    const e = make(cfgLoss);
    feed(e, [...LLLL, L]);                           // entrada perde: gale 1 + pausa
    expect(view(e).paper.galeLevel).toBe(1);
    expect(view(e).exec.pauses.map(p => p.sym)).toEqual([SYM]);
    feed(e, [W, ...LLLL]);                           // padrão reforma, mas a volatilidade está pausada
    expect(view(e).paper.phase).toBe('waiting');
    expect(view(e).exec.status).toMatch(/pausa/i);
  });

  it('depois de Liberar o gale retoma no mesmo nível e no mesmo alvo', () => {
    const e = make(cfgLoss);
    feed(e, [...LLLL, L]);
    e.releasePause(SYM);
    feed(e, [W, ...LLLL]);
    expect(view(e).paper.phase).toBe('pending');
    feed(e, [7]);
    expect(view(e).paper.records[0]).toMatchObject({ galeLevel: 1, stake: 2.1, result: 'WIN' });
  });

  it('a pausa expira com o relógio e o gale retoma', () => {
    const e = make(cfgLoss);
    feed(e, [...LLLL, L]);
    clock += 6 * 60_000;
    feed(e, [W, ...LLLL]);
    expect(view(e).paper.phase).toBe('pending');
  });

  it('gatilho por estouro não pausa no meio do gale (comportamento anterior)', () => {
    const e = make({ ...cfgLoss, pauseTrigger: 'bust' });
    feed(e, [...LLLL, L]);
    expect(view(e).exec.pauses).toHaveLength(0);
    feed(e, [W, ...LLLL]);
    expect(view(e).paper.phase).toBe('pending');
  });

  it('REAL: o gale pausado mantém o ciclo travado e não pede ordem', () => {
    const e = make(cfgLoss);
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    const n = b.fired.length;
    feed(e, [W, ...LLLL]);
    expect(b.fired.length).toBe(n);
    expect(view(e).paper).toMatchObject({ locked: true, galeLevel: 1 });
  });

  it('manual: a pausa só avisa e o gale reentra', () => {
    const e = make({ ...cfgLoss, exec: 'manual' });
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    feed(e, [...LLLL, L]);
    expect(view(e).exec.pauses).toHaveLength(1);
    feed(e, [W, ...LLLL]);
    expect(view(e).paper.phase).toBe('pending');
  });
});

describe('totais do papel e do real além do limite de registros (#19, #37)', () => {
  it('operated e byPattern contam todas as entradas, não só as guardadas', () => {
    const e = make();
    const ledger = (e as unknown as { ledger: { add(r: unknown): unknown } }).ledger;
    const meta = { kind: 'padrao', origins: [], status: null, rank: null, patternLen: 4, wilson: null, margin: null, marginKind: 'estimada', expectationPer1: null, windowSize: 300, validationEntries: null, llr: null, costPer1: null, costRank: null };
    for (let i = 0; i < 2100; i++) ledger.add({ t: '2026-11-28T15:00:00.000Z', mode: 'PAPEL', sym: SYM, key: KEY, pattern: PAT, galeLevel: 0, baseStake: 1, stake: 1, payout: 0.2, entryDigit: 0, exitDigit: 7, result: 'WIN', profit: 0.2, meta });
    const p = view(e).paper;
    expect(p.records.length).toBeLessThanOrEqual(100);
    expect(p.operated.entries).toBe(2100);
    expect(p.operated.wins).toBe(2100);
    expect(p.byPattern[0].entries).toBe(2100);
  });

  it('real traz P&L total, totais e resumo por contrato', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 7 });
    feed(e, [W, ...LLLL]);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    const r = view(e).paper.real;
    expect(r.pnl).toBeCloseTo(-0.8, 6);
    expect(r.totals).toMatchObject({ entries: 2, wins: 1, losses: 1 });
    expect(r.byContract).toHaveLength(1);
    expect(r.byContract[0]).toMatchObject({ sym: SYM, key: KEY });
    expect(r.byContract[0].today.entries).toBe(2);
    expect(r.byContract[0].total.pnl).toBeCloseTo(-0.8, 6);
  });
});

describe('resultado real tardio no engine (#33)', () => {
  it('realAborted + recordLateRealResult: o resultado entra no ciclo, no log e na pausa', () => {
    const e = make({ maxGales: 0, pauseOn: true, pauseTrigger: 'bust', pauseMinutes: 10 });
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    feed(e, LLLL);
    e.realAborted({ late: true });
    expect(view(e).paper.phase).toBe('idle');
    e.recordLateRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    const v = view(e);
    expect(v.paper.realRecords).toHaveLength(1);
    expect(v.paper.busts).toBe(1);
    expect(v.exec.pauses.map(p => p.sym)).toEqual([SYM]);
  });

  it('sem entrada abortada o resultado tardio é ignorado', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    expect(e.recordLateRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 7 })).toBeNull();
    expect(view(e).paper.realRecords).toHaveLength(0);
  });
});

describe('registro do REAL (R03, R10)', () => {
  const trade = (contractId: number, profit: number) => ({
    contractId, t: new Date(clock).toISOString(), mode: 'REAL' as const, sym: SYM, key: KEY, pattern: PAT, galeLevel: 0, baseStake: 1, stake: 1,
    payout: 0.2, entryDigit: 0, exitDigit: 7, result: profit > 0 ? 'WIN' as const : 'LOSS' as const, profit, meta: { kind: 'padrao', origins: [] } as never,
  });

  it('LOSS de gale grava a base do ciclo e o payout cotado, no log e no CSV', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    feed(e, [W, ...LLLL]);
    const r = e.recordRealResult({ win: false, profit: -2.1, stake: 2.1, entryDigit: L, exitDigit: 0 });
    expect(r).toMatchObject({ galeLevel: 1, baseStake: 1, stake: 2.1, payout: 0.2 });
    const [head, row] = e.exportTradesCSV().split('\n').map(x => x.split(','));
    const col = (n: string) => row[head.indexOf(n)];
    expect([col('stake_base'), col('stake'), col('payout'), col('lucro')]).toEqual(['1.00', '2.10', '0.2000', '-2.10']);
  });

  it('resultado tardio fora do ciclo também leva a base e a cotação', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    feed(e, [W, ...LLLL]);
    e.realAborted({ late: true });
    e.endCycle();
    expect(e.recordLateRealResult({ win: false, profit: -2.1, stake: 2.1, entryDigit: L, exitDigit: 0 })).toMatchObject({ baseStake: 1, stake: 2.1, payout: 0.2 });
  });

  it('carregar une com o que já está em memória e não conta o mesmo contrato duas vezes', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0, account: 'CR1', contractId: 2 });
    e.loadRealTrades('CR1', [trade(1, -3)]);
    expect(e.realLimits().pnlToday).toBe(-4);
    e.loadRealTrades('CR1', [trade(1, -3), trade(2, -1)]);
    expect(e.realLimits().pnlToday).toBe(-4);
    e.loadRealTrades('CR2', [trade(9, 0.2)]);
    expect(e.realLimits().pnlToday).toBe(0.2);
  });

  it('liquidação da conta anterior não entra no resultado da conta nova', () => {
    const e = make();
    e.setRealBridge(bridge());
    e.requestMode('REAL');
    feed(e, LLLL);
    e.loadRealTrades('CR2', []);
    expect(e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0, account: 'CR1', contractId: 3 })).not.toBeNull();
    expect(e.realLimits().pnlToday).toBe(0);
  });

  it('o snapshot do papel não leva mais o REAL; o bloco antigo é copiado adiante e lido para a migração', () => {
    const e = make();
    const old = { start: 0, balance: 0, nextId: 2, records: [{ ...trade(0, -1), contractId: undefined, id: 1, balance: null }] };
    e.restorePaper({ ...e.snapshotPaper(), real: old });
    expect(e.legacyRealTrades()).toEqual([expect.objectContaining({ contractId: -1, profit: -1 })]);
    expect(e.getView().paper.real.today.entries).toBe(0);
    expect(e.snapshotPaper().real).toEqual(old);
    e.resetPaper();
    expect(e.snapshotPaper().real).toEqual(old);
  });
});

describe('tamanho do padrão mudado na config (item 3)', () => {
  it('automático não abre ciclo novo com padrão fora do tamanho atual', () => {
    const e = make();
    e.updateConfig({ minLen: 5 });
    feed(e, LLLL);
    expect(view(e).paper.phase).toBe('idle');
    e.updateConfig({ minLen: 4 });
    feed(e, [W, ...LLLL]);
    expect(view(e).paper.phase).toBe('pending');
  });

  it('automático: o gale já aberto termina como começou (D29)', () => {
    const e = make();
    feed(e, [...LLLL, L]);                          // LOSS: gale 1
    expect(view(e).paper.galeLevel).toBe(1);
    e.updateConfig({ minLen: 5 });
    feed(e, LLLL);
    expect(view(e).paper.phase).toBe('pending');
    feed(e, [7]);
    expect(view(e).paper.records[0]).toMatchObject({ galeLevel: 1, result: 'WIN' });
    expect(view(e).paper.selection).toBeNull();
  });

  it('manual: a seleção fora do tamanho é solta, ou no fim do gale', () => {
    const e = make({ exec: 'manual' });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }).ok).toBe(true);
    e.updateConfig({ minLen: 5 });
    expect(view(e).paper.selection).toBeNull();

    const g = make({ exec: 'manual' });
    g.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    feed(g, [...LLLL, L]);
    g.updateConfig({ minLen: 5 });
    expect(view(g).paper.selection).not.toBeNull();
    feed(g, [...LLLL, 7]);
    expect(view(g).paper.selection).toBeNull();
  });
});

describe('tamanho mudado com REAL no meio', () => {
  const LOST = { win: false, profit: -1, stake: 1, payout: null, entryDigit: 0, exitDigit: 0 };
  function real() {
    const e = make({ exec: 'manual' });
    const b = bridge();
    e.setRealBridge(b);
    expect(e.requestMode('REAL')).toMatchObject({ ok: true, applied: true });
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }).ok).toBe(true);
    feed(e, [W, ...LLLL]);
    expect(b.fired).toHaveLength(1);
    return { e, b };
  }

  it('voltar ao PAPEL no meio do gale solta o padrão que não tem mais o tamanho', () => {
    const { e } = real();
    e.recordRealResult(LOST);
    expect(view(e).paper.galeLevel).toBe(1);
    e.updateConfig({ minLen: 5 });
    expect(view(e).paper.selection).not.toBeNull();
    e.requestMode('PAPEL');
    expect(view(e).paper.selection).toBeNull();
  });

  it('resultado tardio de ordem em timeout não traz de volta o padrão solto', () => {
    const { e } = real();
    e.realAborted({ late: true });
    e.updateConfig({ minLen: 5 });
    expect(view(e).paper.selection).toBeNull();
    expect(e.recordLateRealResult(LOST)).toMatchObject({ mode: 'REAL', result: 'LOSS' });
    expect(view(e).paper).toMatchObject({ selection: null, galeLevel: 0 });
  });
});

describe('lacuna preenchida com o laboratório ligado', () => {
  const hist = (e: PatternLabEngine) => e.getTicks(SYM);
  const gapTicks = (from: number, ds: number[]) => ds.map((digit, i) => ({ sym: SYM, epoch: from + i, digit }));

  it('REAL: resultados recuperados não completam o gale; o padrão forma de novo ao vivo', () => {
    const e = make({ exec: 'manual' });
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    feed(e, [W, ...LLLL]);
    const last = epoch - 1;
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: 0, exitDigit: 0 }); // liquida durante a busca
    e.refill(SYM, [...hist(e), ...gapTicks(last + 1, [L, L, L, L, L, L])]);
    epoch = last + 7;
    feed(e, [L, L, L]);
    expect(b.fired).toHaveLength(1);
    feed(e, [L]);
    expect(b.fired).toHaveLength(2);
  });

  it('papel: sem o tick seguinte à abertura, a entrada cai sem resultado e o gale fica', () => {
    const e = make({ exec: 'manual' });
    e.selectManual({ sym: SYM, key: KEY, pattern: PAT });
    feed(e, [W, ...LLLL, L, ...LLLL]);               // perdeu no nível 0 e abriu o nível 1
    expect(view(e).paper).toMatchObject({ phase: 'pending', galeLevel: 1 });
    e.refill(SYM, gapTicks(epoch + 900, random(600, 9)));
    expect(view(e).paper).toMatchObject({ phase: 'waiting', galeLevel: 1 });
    expect(view(e).paper.records).toHaveLength(1);
  });
});

describe('lacuna: vale para qualquer padrão da volatilidade, não só o travado', () => {
  it('REAL: padrão escolhido depois da busca não usa os resultados recuperados', () => {
    const e = make({ exec: 'manual' });
    const b = bridge();
    e.setRealBridge(b);
    e.requestMode('REAL');
    e.refill(SYM, [...e.getTicks(SYM), ...LLLL.map((digit, i) => ({ sym: SYM, epoch: epoch + i, digit }))]);
    epoch += 4;
    expect(e.selectManual({ sym: SYM, key: KEY, pattern: PAT }).ok).toBe(true);
    feed(e, [L, L, L]);
    expect(b.fired).toHaveLength(0);
    feed(e, [L]);
    expect(b.fired).toHaveLength(1);
  });
});

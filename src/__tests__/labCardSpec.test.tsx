// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine, type GeneratedPatternView } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { mulberry32 } from '../app/services/patternLab/stats';
import { patternId } from '../app/services/patternLab/lifecycle';
import { buildSymRanking } from '../app/services/patternLab/ranking';
import type { LabConfig, LabStatus } from '../app/services/patternLab/types';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const SYM = 'R_100', KEY = 'over:1';
const NOW = Date.UTC(2026, 10, 30, 15);
const OPTS = { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2 };

/** Termina a fita do over:1 com L L L L W W W: o padrão WWWL está formando (D2 não bloqueia). */
function engineWith(cfg: Partial<LabConfig> = {}) {
  const e = new PatternLabEngine(clampLabConfig({
    labOn: true, exec: 'manual', contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], ...cfg,
  }), { store: memoryTickStore(), now: () => NOW, seed: 7 });
  const r = mulberry32(5);
  const digits = [...Array.from({ length: 400 }, () => Math.floor(r() * 10)), 0, 0, 0, 0, 5, 5, 5];
  e.seed(SYM, digits.map((digit, i) => ({ sym: SYM, epoch: i + 1, digit })));
  e.setPayout(SYM, KEY, 0.2);
  return e;
}

/** Padrão gerado no livro com status e validação forçados (antes do primeiro getView). */
function addGenerated(e: PatternLabEngine, pattern: string, status: LabStatus, v: { entries?: number; wins?: number; llr?: number } = {}) {
  e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern, origin: 'gerado' }] }));
  const p = (e as any).book.get(patternId(SYM, KEY, pattern));
  p.status = status;
  Object.assign(p.validation, { entries: v.entries ?? 0, wins: v.wins ?? 0, losses: (v.entries ?? 0) - (v.wins ?? 0), llr: v.llr ?? 0 });
}

function gen(over: Partial<GeneratedPatternView>): GeneratedPatternView {
  return {
    id: 'x', sym: SYM, key: KEY, pattern: 'WWWL', origin: 'gerado', status: 'aprovado', pinned: false,
    cutEpoch: 0, createdAt: 0, pValue: null, discovery: null,
    validation: { entries: 150, wins: 140, losses: 10, llr: 2.5, busts: 0, unitPnl: 0, discarded: 0 },
    sprt: { llr: 2.5, A: 2.77, B: -1.6, entries: 150 },
    validatedAccuracy: 140 / 150, validatedWilson: 0.88, validatedMargin: 0.05, validatedExpectation: 0.06,
    rejections: 0, fallingStreak: 0, rollingN: 0, approval: null, log: [],
    ...over,
  } as GeneratedPatternView;
}

describe('buildSymRanking — seção Validados (item 10A, #40)', () => {
  it('só APROVADOS da volatilidade, com margem e métricas VALIDADAS e a prova', () => {
    const view = engineWith().getView().syms[SYM];
    const r = buildSymRanking(view, OPTS, [
      gen({ id: 'a', pattern: 'WWWL' }),
      gen({ id: 'b', pattern: 'LLLL', status: 'em_prova' }),
      gen({ id: 'c', pattern: 'WLWL', sym: 'R_50' }),
    ]);
    expect(r.validated.map(x => x.pattern)).toEqual(['WWWL']);
    const row = r.validated[0];
    expect(row.status).toBe('aprovado');
    expect(row.origins).toEqual(['gerado']);
    expect(row.stats.margin).toBe(0.05);
    expect(row.stats.wilson).toBe(0.88);
    expect(row.stats.occurrences).toBe(150);
    expect(row.validationEntries).toBe(150);
    expect(row.proof).toEqual({ llr: 2.5, A: 2.77, B: -1.6, entries: 150 });
  });

  it('ordena pela margem validada, respeita o filtro de contrato e o TOP N', () => {
    const view = engineWith().getView().syms[SYM];
    const many = Array.from({ length: 7 }, (_, i) => gen({ id: `g${i}`, pattern: `WWW${'WL'[i % 2]}${'WL'[(i >> 1) % 2]}${'WL'[(i >> 2) % 2]}`, validatedMargin: i / 100 }));
    const r = buildSymRanking(view, OPTS, many);
    expect(r.validated).toHaveLength(5);
    expect(r.validated[0].stats.margin).toBe(0.06);
    expect(buildSymRanking(view, { ...OPTS, contractFilter: 'under:7' }, many).validated).toEqual([]);
  });

  it('contrato inativo não entra nos validados', () => {
    const view = engineWith().getView().syms[SYM];
    expect(buildSymRanking(view, OPTS, [gen({ key: 'under:7' })]).validated).toEqual([]);
  });

  it('linha do exploratório que está no livro leva a prova; sem livro, null', () => {
    const view = engineWith().getView().syms[SYM];
    const anyRow = buildSymRanking(view, OPTS).exploratory[0];
    expect(anyRow.proof).toBeNull();
    const r = buildSymRanking(view, OPTS, [gen({ pattern: anyRow.pattern, key: anyRow.key, status: 'em_prova' })]);
    expect(r.exploratory.find(x => x.pattern === anyRow.pattern)!.proof).toMatchObject({ entries: 150 });
  });
});

describe('engine — gerados no exploratório e PADRÃO FORMANDO do livro (#40)', () => {
  it('candidato/em prova do livro entra no exploratório com a etiqueta gerado', () => {
    const e = engineWith();
    addGenerated(e, 'LLLLLLLL', 'em_prova'); // raro na janela: não está no TOP 30 da janela
    const row = e.getView().syms[SYM].windowPatterns.find(r => r.pattern === 'LLLLLLLL');
    expect(row?.origins).toContain('gerado');
  });

  it('gerado que já está no ranking da janela só ganha a etiqueta', () => {
    const e = engineWith();
    const top = e.getView().syms[SYM].windowPatterns[0];
    const e2 = engineWith();
    addGenerated(e2, top.pattern, 'candidato');
    const rows = e2.getView().syms[SYM].windowPatterns.filter(r => r.pattern === top.pattern && r.key === top.key);
    expect(rows).toHaveLength(1);
    expect(rows[0].origins).toEqual(['janela', 'gerado']);
  });

  it('APROVADO e REPROVADO fora da janela não viram linha nova do exploratório', () => {
    const e = engineWith();
    addGenerated(e, 'LLLLLLLL', 'aprovado');
    addGenerated(e, 'LLLLLLLW', 'reprovado');
    const pats = e.getView().syms[SYM].windowPatterns.map(r => r.pattern);
    expect(pats).not.toContain('LLLLLLLL');
    expect(pats).not.toContain('LLLLLLLW');
  });

  it('formingBook lista os padrões do livro que estão formando', () => {
    const e = engineWith();
    addGenerated(e, 'WWWL', 'aprovado');
    addGenerated(e, 'LLLLLLLL', 'aprovado');
    expect(e.getView().syms[SYM].formingBook).toEqual([`${KEY}|WWWL`]);
  });

  it('o livro mudar invalida o cache da volatilidade', () => {
    const e = engineWith();
    e.getView();
    addGenerated(e, 'LLLLLLLL', 'em_prova');
    expect(e.getView().syms[SYM].windowPatterns.some(r => r.pattern === 'LLLLLLLL')).toBe(true);
  });
});

function actionsFor(e: PatternLabEngine) {
  return {
    selectManual: vi.fn((sel, o) => e.selectManual(sel, o)), clearManual: vi.fn(), resetPaper: vi.fn(), exportCsv: vi.fn(() => ''),
    generateNow: vi.fn(async () => {}), pinPattern: vi.fn(), removePattern: vi.fn(() => true), reactivatePattern: vi.fn(() => true),
    exportPatterns: vi.fn(() => '{}'), importPatterns: vi.fn(() => ({ imported: 0, skipped: 0 })), clearData: vi.fn(async () => {}),
    setRealBridge: vi.fn(), recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn(),
    requestMode: vi.fn(() => ({ ok: true })), endCycle: vi.fn(() => ({ ok: true })), releasePause: vi.fn(),
  } as unknown as LabActions & { releasePause: ReturnType<typeof vi.fn> };
}

function renderCard(e: PatternLabEngine) {
  const actions = actionsFor(e);
  render(<PatternLabPanel
    config={e.getConfig()} updateConfig={vi.fn()} view={e.getView()}
    status={{ phase: 'ready', storeFallback: false, pollerOn: true }}
    getRngHealth={(s: string) => e.getRngHealth(s)} hasAccount actions={actions}
  />);
  return { card: screen.getByTestId(`vol-card-${SYM}`), actions };
}

describe('VolatilityCard — itens 10–11 da spec (#40)', () => {
  it('sem aprovados mostra "Nenhum padrão validado nesta volatilidade"', () => {
    const { card } = renderCard(engineWith());
    expect(within(within(card).getByTestId(`validated-${SYM}`)).getByText('Nenhum padrão validado nesta volatilidade.')).toBeDefined();
  });

  it('aprovado aparece na seção Validados com status, margem validada e a prova (LLR / entradas)', () => {
    const e = engineWith();
    addGenerated(e, 'LLLL', 'aprovado', { entries: 150, wins: 142, llr: 3.1 });
    const { card } = renderCard(e);
    const sec = within(card).getByTestId(`validated-${SYM}`);
    expect(sec.textContent).toMatch(/margem validada/i);
    const rows = within(sec).getAllByTestId('validated-row');
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByTestId('cell-status').textContent).toMatch(/APROVADO/i);
    expect(within(rows[0]).getByTestId('cell-proof').textContent).toMatch(/3,10 \/ 150/);
    expect(within(rows[0]).getByTestId('cell-margin').textContent).not.toBe('—');
  });

  it('cada tabela diz a base da vantagem, e a conta fecha com ela (R16)', () => {
    const e = engineWith({ topN: 10 });
    for (let i = 0; i < 20; i++) e.onTick({ sym: SYM, epoch: 1000 + i, digit: i % 2 ? 0 : 5 }); // taxa medida longe dos 80%
    addGenerated(e, 'LLLL', 'aprovado', { entries: 150, wins: 142 });
    const { card } = renderCard(e);
    const pts = (row: HTMLElement, table: HTMLElement, name: RegExp) => {
      const i = within(table).getAllByRole('columnheader').findIndex(h => name.test(h.textContent!));
      return Number(within(row).getAllByRole('cell')[i].textContent!.replace('−', '-').replace(',', '.').replace(/[^\d.-]/g, ''));
    };
    const [validated, window_] = within(card).getAllByRole('table');
    // fora da amostra: 142/150 − 80% teóricos; o usuário reproduz o filtro do automático
    expect(pts(within(validated).getByTestId('validated-row'), validated, /Vantagem × teórica/)).toBeCloseTo((142 / 150 - 0.8) * 100, 1);
    // janela: a taxa medida difere da teórica e é a que aparece no topo do card
    const view = e.getView().syms[SYM];
    const natural = view.contracts[0].naturalRate;
    expect(Math.abs(natural - 0.8)).toBeGreaterThan(0.001);
    const top = buildSymRanking(view, { ...OPTS, topN: 10 }, e.getView().generated.patterns).exploratory[0];
    expect(pts(within(window_).getAllByTestId('pattern-row')[0], window_, /Vantagem × medida/)).toBeCloseTo((top.stats.rawAccuracy - natural) * 100, 1);
  });

  it('padrão manual sem ocorrências na janela mostra — em vez de 0% (dívida 51)', () => {
    const { card } = renderCard(engineWith({ topN: 10, rankMinOcc: 1000, manualPatterns: [{ id: 'm1', pattern: 'LLLLLLLL', contractKey: 'all', validate: false }] }));
    const row = within(card).getByTestId('pattern-row');
    const heads = within(row.closest('table')!).getAllByRole('columnheader').map(h => h.textContent!);
    const cell = (name: RegExp) => within(row).getAllByRole('cell')[heads.findIndex(h => name.test(h))].textContent;
    expect(cell(/^Ocorr/)).toBe('0');
    expect([cell(/^Bruta/), cell(/^Segura/), cell(/^Vantagem/)]).toEqual(['—', '—', '—']);
  });

  it('a tabela tem a coluna "Prova (LLR / entradas)"', () => {
    const { card } = renderCard(engineWith());
    expect(within(card).getAllByText('Prova (LLR / entradas)').length).toBeGreaterThan(0);
  });

  it('gerado em prova aparece no exploratório com a etiqueta gerado', () => {
    const e = engineWith({ topN: 10 });
    const top = e.getView().syms[SYM].windowPatterns[0];
    const e2 = engineWith({ topN: 10 });
    addGenerated(e2, top.pattern, 'em_prova', { entries: 40, wins: 35, llr: 0.5 });
    const { card } = renderCard(e2);
    const row = within(card).getAllByTestId('pattern-row').find(r => within(r).getByTestId('cell-origin').textContent!.includes('gerado'));
    expect(row).toBeDefined();
    expect(within(row!).getByTestId('cell-proof').textContent).toMatch(/\/ 40/);
  });

  it('PADRÃO FORMANDO vale também para os validados', () => {
    const e = engineWith();
    addGenerated(e, 'WWWL', 'aprovado', { entries: 150, wins: 142 });
    const { card } = renderCard(e);
    const banner = within(card).getByTestId('forming-banner');
    expect(banner.textContent).toMatch(/VALIDADO 1/);
  });

  it('volatilidade pausada mostra o contador no próprio card e "Liberar"', () => {
    const e = engineWith({ pauseOn: true, pauseTrigger: 'bust' });
    (e as any).pause.onResult(SYM, { loss: true, bust: true }, NOW, (e as any).pauseCfg());
    const { card, actions } = renderCard(e);
    const p = within(card).getByTestId(`card-pause-${SYM}`);
    expect(p.textContent).toMatch(/Pausada · volta em \d{2}:\d{2}/);
    fireEvent.click(within(p).getByRole('button', { name: 'Liberar' }));
    expect(actions.releasePause).toHaveBeenCalledWith(SYM);
  });
});

// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/bear-bot-ultra-2/components/patternLab/PatternLabPanel';
import { buildSymRanking } from '../app/services/patternLab/ranking';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { mulberry32 } from '../app/services/patternLab/stats';
import type { LabConfig } from '../app/services/patternLab/types';
import type { LabRuntimeStatus } from '../app/services/patternLab/labRuntime';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const READY: LabRuntimeStatus = { phase: 'ready', storeFallback: false, pollerOn: true };
const W = 5, L = 0;

function engineWith(cfg: Partial<LabConfig> = {}, withPayout = true) {
  const e = new PatternLabEngine(clampLabConfig({ labOn: true, ...cfg }), { store: memoryTickStore(), now: () => Date.UTC(2026, 10, 28, 15), seed: 7 });
  const r = mulberry32(5);
  for (const sym of ['R_100', 'R_50']) for (let i = 0; i < 400; i++) e.onTick({ sym, epoch: i + 1, digit: Math.floor(r() * 10) });
  if (withPayout) {
    e.setPayout('R_100', 'over:1', 0.2);
    e.setPayout('R_100', 'under:7', 0.4);
    e.setPayout('R_50', 'over:1', 0.2);
  }
  return e;
}

function actionsFor(e: PatternLabEngine): LabActions & { spy: Record<string, ReturnType<typeof vi.fn>> } {
  const spy = {
    selectManual: vi.fn((sel) => e.selectManual(sel)),
    clearManual: vi.fn(() => e.clearManual()),
    resetPaper: vi.fn(() => e.resetPaper()),
    exportCsv: vi.fn(() => e.exportTradesCSV()),
  };
  return { ...spy, spy } as never;
}

function setup(engine = engineWith(), over: Record<string, unknown> = {}) {
  const updateConfig = vi.fn();
  const actions = actionsFor(engine);
  const props = {
    config: engine.getConfig(),
    updateConfig,
    view: engine.getView(),
    status: READY,
    getRngHealth: (s: string) => engine.getRngHealth(s),
    paperMode: true,
    hasAccount: true,
    actions,
    ...over,
  } as never;
  const utils = render(<PatternLabPanel {...(props as object as React.ComponentProps<typeof PatternLabPanel>)} />);
  return { updateConfig, actions, engine, ...utils };
}

const tab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

describe('ranking — operar em papel', () => {
  it('cada linha tem "Operar em papel" e o clique envia sym, contrato e padrão', () => {
    const { actions } = setup();
    const card = screen.getByTestId('vol-card-R_100');
    const btn = within(card).getAllByTestId('row-operate')[0];
    fireEvent.click(btn);
    expect(actions.spy.selectManual).toHaveBeenCalledTimes(1);
    const arg = actions.spy.selectManual.mock.calls[0][0];
    expect(arg.sym).toBe('R_100');
    expect(arg.key).toMatch(/^(over|under):/);
    expect(arg.pattern).toMatch(/^[WL]{4,8}$/);
  });

  it('padrão travado aparece como "● operando" e a recusa durante o ciclo mostra a mensagem', () => {
    const e = engineWith();
    const first = buildSymRanking(e.getView().syms.R_100, { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2.1 }).exploratory[0];
    e.selectManual({ sym: 'R_100', key: first.key, pattern: first.pattern });
    setup(e);
    expect(within(screen.getByTestId('vol-card-R_100')).getAllByTestId('row-operating')).toHaveLength(1);
  });

  it('seleção recusada (ciclo em andamento) mostra o erro no card', () => {
    const e = engineWith();
    const actions = actionsFor(e);
    actions.spy.selectManual.mockReturnValue({ ok: false, reason: 'Ciclo em andamento: termine o gale antes de trocar.' });
    setup(e, { actions });
    fireEvent.click(within(screen.getByTestId('vol-card-R_100')).getAllByTestId('row-operate')[0]);
    expect(screen.getByText(/Ciclo em andamento/)).toBeDefined();
  });

  it('coluna Origem mostra a etiqueta manual (e janela quando funde)', () => {
    const base = engineWith();
    const top = base.getView().syms.R_100.windowPatterns.find(r => r.key === 'over:1')!;
    const e = engineWith({ manualPatterns: [{ id: 'm1', pattern: top.pattern, contractKey: 'over:1', validate: false }], topN: 10 });
    setup(e);
    fireEvent.change(screen.getByLabelText('Contrato'), { target: { value: 'over:1' } });
    const origins = within(screen.getByTestId('vol-card-R_100')).getAllByTestId('cell-origin').map(c => c.textContent);
    expect(origins.some(t => t?.includes('manual') && t.includes('janela'))).toBe(true);
  });

  it('filtro por contrato esconde as linhas dos outros contratos', () => {
    setup(engineWith({ topN: 10 }));
    fireEvent.change(screen.getByLabelText('Contrato'), { target: { value: 'under:7' } });
    const card = screen.getByTestId('vol-card-R_100');
    const rows = within(card).getAllByTestId('pattern-row');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(within(r).getByText('Under 7')).toBeDefined();
  });
});

describe('padrões manuais', () => {
  it('bloqueia padrão curto com a mensagem exata da spec', () => {
    const { updateConfig } = setup();
    fireEvent.change(screen.getByLabelText('Padrão manual'), { target: { value: 'WWL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));
    expect(screen.getByText('Padrão muito curto. Mínimo de 4 resultados.')).toBeDefined();
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it('bloqueia caractere inválido e padrão longo', () => {
    const { updateConfig } = setup();
    fireEvent.change(screen.getByLabelText('Padrão manual'), { target: { value: 'WWXL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));
    expect(screen.getByText('Use apenas W e L.')).toBeDefined();
    fireEvent.change(screen.getByLabelText('Padrão manual'), { target: { value: 'WWWWWWWWW' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));
    expect(screen.getByText(/Padrão muito longo/)).toBeDefined();
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it('adiciona normalizado em maiúsculas e para o contrato escolhido', () => {
    const { updateConfig } = setup();
    fireEvent.change(screen.getByLabelText('Padrão manual'), { target: { value: 'wwwl' } });
    fireEvent.change(screen.getByLabelText('Contrato do padrão manual'), { target: { value: 'under:7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));
    expect(updateConfig).toHaveBeenCalledTimes(1);
    const arg = updateConfig.mock.calls[0][0];
    expect(arg.manualPatterns).toHaveLength(1);
    expect(arg.manualPatterns[0]).toMatchObject({ pattern: 'WWWL', contractKey: 'under:7', validate: false });
  });

  it('a caixa "validar" do formulário está habilitada (a prova existe desde a Fase 3)', () => {
    setup();
    expect((screen.getByLabelText('Validar este padrão') as HTMLInputElement).disabled).toBe(false);
  });

  it('remove um padrão manual', () => {
    const e = engineWith({ manualPatterns: [{ id: 'm1', pattern: 'WWWL', contractKey: 'all', validate: false }] });
    const { updateConfig } = setup(e);
    fireEvent.click(screen.getByRole('button', { name: /Remover padrão WWWL/ }));
    expect(updateConfig).toHaveBeenCalledWith({ manualPatterns: [] });
  });
});

describe('papel operacional', () => {
  it('mostra saldo, resultado e o que está esperando', () => {
    setup();
    expect(screen.getByTestId('paper-balance').textContent).toBe('$100,00');
    expect(screen.getByTestId('paper-phase').textContent).toMatch(/Nenhum padrão travado/);
  });

  it('campos gravam no Enter/blur (stake, gale, stops, saldo)', () => {
    const { updateConfig } = setup();
    const stake = screen.getByLabelText('Stake');
    fireEvent.change(stake, { target: { value: '2,5' } });
    expect(updateConfig).not.toHaveBeenCalled();
    fireEvent.keyDown(stake, { key: 'Enter' });
    expect(updateConfig).toHaveBeenLastCalledWith({ stake: 2.5 });
    fireEvent.change(screen.getByLabelText('Stop loss'), { target: { value: '30' } });
    fireEvent.blur(screen.getByLabelText('Stop loss'));
    expect(updateConfig).toHaveBeenLastCalledWith({ stopLoss: 30 });
    fireEvent.change(screen.getByLabelText('Saldo inicial de papel'), { target: { value: '500' } });
    fireEvent.blur(screen.getByLabelText('Saldo inicial de papel'));
    expect(updateConfig).toHaveBeenLastCalledWith({ paperBalanceStart: 500 });
  });

  it('valor inválido volta ao anterior sem gravar', () => {
    const { updateConfig } = setup();
    const stake = screen.getByLabelText('Stake') as HTMLInputElement;
    fireEvent.change(stake, { target: { value: 'abc' } });
    fireEvent.blur(stake);
    expect(updateConfig).not.toHaveBeenCalled();
    expect(stake.value).toBe('1');
  });

  it('ZERAR PAPEL pede confirmação e só então zera', () => {
    const { actions } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'ZERAR PAPEL' }));
    expect(actions.spy.resetPaper).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(actions.spy.resetPaper).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'ZERAR PAPEL' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(actions.spy.resetPaper).toHaveBeenCalledTimes(1);
  });

  it('destravar com ciclo em andamento mostra o motivo', () => {
    const e = engineWith();
    e.selectManual({ sym: 'R_100', key: 'over:1', pattern: 'WWWL' });
    const feed = (ds: number[]) => ds.forEach((d, i) => e.onTick({ sym: 'R_100', epoch: 10000 + Math.random() * 1e6 + i, digit: d }));
    // monta um ciclo em gale: WWWL (abre) + L (perde)
    let ep = 50000;
    for (const d of [W, W, W, L, L]) e.onTick({ sym: 'R_100', epoch: ep++, digit: d });
    void feed;
    expect(e.getView().paper.locked).toBe(true);
    setup(e);
    expect(screen.getByText(/ciclo em andamento/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'Destravar padrão' }));
    expect(screen.getByText(/termine o gale antes de limpar/)).toBeDefined();
  });
});

describe('aba Menor custo', () => {
  it('destaca o menor custo e marca os 3 primeiros', () => {
    setup();
    tab(/Menor custo/);
    const best = screen.getByTestId('cost-best').textContent!;
    expect(best).toMatch(/Menor custo agora/);
    expect(best).toMatch(/R_100 · Under 7 · −2,0¢ por \$1/);
    const rows = screen.getAllByTestId('cost-row');
    expect(rows.filter(r => r.getAttribute('data-top3') === 'true')).toHaveLength(3);
    expect(rows[0].textContent).toContain('−2,0¢');
  });

  it('payout indisponível mostra — e vai para o fim', () => {
    setup(engineWith({}, false));
    tab(/Menor custo/);
    expect(screen.getByTestId('cost-best').textContent).toMatch(/Sem payout/);
    const cells = screen.getAllByTestId('cost-cell');
    expect(cells.every(c => c.textContent === '—')).toBe(true);
  });
});

describe('aba Controle', () => {
  it('mostra padrões operados × controle aleatório', () => {
    setup();
    tab(/Controle/);
    expect(screen.getByTestId('control-operated').textContent).toMatch(/Padrões operados/);
    expect(screen.getByTestId('control-random').textContent).toMatch(/Controle aleatório/);
  });
});

describe('aba Log', () => {
  it('sem entradas: mensagem vazia; CSV chama a exportação', () => {
    const { actions } = setup();
    tab(/Log/);
    expect(screen.getByTestId('log-empty')).toBeDefined();
    const createUrl = vi.fn(() => 'blob:x');
    (URL as unknown as { createObjectURL: unknown }).createObjectURL = createUrl;
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: 'Baixar CSV' }));
    expect(actions.spy.exportCsv).toHaveBeenCalledTimes(1);
    expect(createUrl).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'CSV para Excel (pt-BR)' }));
    expect(actions.spy.exportCsv).toHaveBeenLastCalledWith({ excelBr: true });
  });

  it('lista as entradas de papel com [PAPEL], resultado e saldo', () => {
    const e = engineWith();
    e.selectManual({ sym: 'R_100', key: 'over:1', pattern: 'WWWL' });
    let ep = 90000;
    for (const d of [W, W, W, L, 7]) e.onTick({ sym: 'R_100', epoch: ep++, digit: d });
    setup(e);
    tab(/Log/);
    const rows = screen.getAllByTestId('log-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('[PAPEL]');
    expect(rows[0].textContent).toContain('WIN');
    expect(rows[0].textContent).toContain('$100,20');
  });
});

describe('revisão da Fase 2 — colunas e destaques', () => {
  it('ranking mostra Custo/$1 do contrato e Resultado papel por padrão', () => {
    const e = engineWith();
    const cfg = e.getConfig();
    const row = buildSymRanking(e.getView().syms['R_100'], { topN: cfg.topN, contractFilter: null, maxGales: cfg.maxGales, galeMult: cfg.galeMult }).exploratory[0];
    // dígitos que dão W/L nos dois contratos: 5 (W em over:1 e under:7) e 8 (L em under:7) / 0 (L em over:1)
    const lossDigit = row.key === 'over:1' ? 0 : 8;
    const digits = row.pattern.split('').map(c => (c === 'W' ? 5 : lossDigit));
    e.selectManual({ sym: 'R_100', key: row.key, pattern: row.pattern });
    let ep = 90000;
    for (const d of [...digits, 5]) e.onTick({ sym: 'R_100', epoch: ep++, digit: d });
    const expectedCost = row.key === 'over:1' ? '−4,0¢' : '−2,0¢';
    const expectedPaper = row.key === 'over:1' ? '1 · +$0,20' : '1 · +$0,40';
    setup(e);
    const card = screen.getByTestId('vol-card-R_100');
    const heads = within(card).getAllByRole('columnheader').map(h => h.textContent);
    expect(heads.some(h => h?.includes('Custo/$1'))).toBe(true);
    expect(heads.some(h => h?.includes('Resultado papel'))).toBe(true);
    const costs = within(card).getAllByTestId('cell-cost').map(c => c.textContent);
    expect(costs[0]).toBe(expectedCost);
    const paper = within(card).getAllByTestId('cell-paper').map(c => c.textContent);
    expect(paper).toContain(expectedPaper);
    expect(paper.filter(t => t === '—').length).toBeGreaterThan(0);
  });

  it('o resumo do topo destaca o menor custo agora', () => {
    setup();
    expect(screen.getByTestId('best-cost').textContent).toMatch(/Menor custo agora.*R_100 · Under 7 · −2,0¢ por \$1/);
  });

  it('sem payout o resumo do topo não inventa custo', () => {
    setup(engineWith({}, false));
    expect(screen.queryByTestId('best-cost')).toBeNull();
  });

  it('controle compara os mesmos pares e mostra o total de todos os pares à parte', () => {
    setup();
    tab(/Controle/);
    expect(screen.getByTestId('control-random').textContent).toMatch(/mesmos pares/);
    expect(screen.getByTestId('control-all').textContent).toMatch(/todos os pares ativos/);
  });

  it('selo do laboratório é MODO PAPEL mesmo com o clássico em real (lab só opera papel até a Fase 4)', () => {
    setup(engineWith(), { paperMode: false });
    expect(screen.getByText('MODO PAPEL')).toBeDefined();
    expect(screen.queryByText('MODO REAL')).toBeNull();
  });
});

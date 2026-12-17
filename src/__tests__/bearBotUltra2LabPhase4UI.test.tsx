// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { mulberry32 } from '../app/services/patternLab/stats';
import { patternId } from '../app/services/patternLab/lifecycle';
import { buildSymRanking } from '../app/services/patternLab/ranking';
import type { LabConfig } from '../app/services/patternLab/types';
import type { LabRuntimeStatus } from '../app/services/patternLab/labRuntime';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const READY: LabRuntimeStatus = { phase: 'ready', storeFallback: false, pollerOn: true };
const SYM = 'R_100', KEY = 'over:1';
const L = 0;

function bridge(over: Partial<RealBridge> = {}): RealBridge {
  return { fire: () => true, gate: () => null, available: () => null, account: () => 'CR1', ...over };
}

function engineWith(cfg: Partial<LabConfig> = {}, withBridge: RealBridge | null = bridge()) {
  let clock = Date.UTC(2026, 10, 28, 15);
  const e = new PatternLabEngine(clampLabConfig({ labOn: true, exec: 'manual', contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], ...cfg }), { store: memoryTickStore(), now: () => clock, seed: 7 });
  const r = mulberry32(5);
  e.seed(SYM, Array.from({ length: 400 }, (_, i) => ({ sym: SYM, epoch: i + 1, digit: Math.floor(r() * 10) })));
  e.setPayout(SYM, KEY, 0.2);
  if (withBridge) e.setRealBridge(withBridge);
  return Object.assign(e, { tickClock: () => { clock += 1000; } });
}

function actionsFor(e: PatternLabEngine) {
  const spy = {
    selectManual: vi.fn((sel, o) => e.selectManual(sel, o)),
    clearManual: vi.fn(() => e.clearManual()),
    resetPaper: vi.fn(() => e.resetPaper()),
    exportCsv: vi.fn(() => e.exportTradesCSV()),
    generateNow: vi.fn(async () => {}), pinPattern: vi.fn(), removePattern: vi.fn(() => true), reactivatePattern: vi.fn(() => true),
    exportPatterns: vi.fn(() => '{}'), importPatterns: vi.fn(() => ({ imported: 0, skipped: 0 })), clearData: vi.fn(async () => {}),
    setRealBridge: vi.fn(), recordRealResult: vi.fn(), realAborted: vi.fn(),
    requestMode: vi.fn((m, o) => e.requestMode(m, o)),
    endCycle: vi.fn(() => e.endCycle()),
    requestExec: vi.fn((x) => { const why = e.execBlock(x); return why ? { ok: false, reason: why } : { ok: true }; }),
    releasePause: vi.fn((s) => e.releasePause(s)),
  };
  return { ...spy, spy } as unknown as LabActions & { spy: typeof spy };
}

function setup(e: PatternLabEngine, hasAccount = true) {
  const updateConfig = vi.fn();
  const actions = actionsFor(e);
  const view = e.getView();
  const utils = render(<PatternLabPanel
    config={e.getConfig()} updateConfig={updateConfig} view={view} status={READY}
    getRngHealth={(s: string) => e.getRngHealth(s)} hasAccount={hasAccount} actions={actions}
  />);
  return { updateConfig, actions, ...utils };
}
const rerenderFrom = (e: PatternLabEngine, actions: LabActions, updateConfig = vi.fn()) => render(
  <PatternLabPanel config={e.getConfig()} updateConfig={updateConfig} view={e.getView()} status={READY}
    getRngHealth={(s: string) => e.getRngHealth(s)} hasAccount actions={actions} />);

describe('selo e troca de modo', () => {
  it('nasce em MODO PAPEL e o botão "Operar no real" pede confirmação com o texto exato', () => {
    const e = engineWith();
    const { actions } = setup(e);
    expect(screen.getByTestId('mode-badge').textContent).toMatch(/Modo atual: PAPEL/);
    fireEvent.click(screen.getByRole('button', { name: /Operar no real/i }));
    expect(actions.spy.requestMode).not.toHaveBeenCalled();
    expect(screen.getByTestId('confirm-real').textContent).toContain('Você vai operar com dinheiro real. Confirmar?');
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(actions.spy.requestMode).toHaveBeenCalledWith('REAL');
  });

  it('Cancelar fecha o diálogo sem trocar', () => {
    const e = engineWith();
    const { actions } = setup(e);
    fireEvent.click(screen.getByRole('button', { name: /Operar no real/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByTestId('confirm-real')).toBeNull();
    expect(actions.spy.requestMode).not.toHaveBeenCalled();
  });

  it('com REAL aplicado mostra MODO REAL e "Voltar ao papel" sem confirmação', () => {
    const e = engineWith();
    e.requestMode('REAL');
    const { actions } = setup(e);
    expect(screen.getByTestId('mode-badge').textContent).toMatch(/Modo atual: REAL/);
    expect(screen.getByText('MODO REAL')).toBeTruthy(); // selo do topo
    fireEvent.click(screen.getByRole('button', { name: /Voltar ao papel/i }));
    expect(actions.spy.requestMode).toHaveBeenCalledWith('PAPEL');
  });

  it('recusa da ponte (sem conta, paper do clássico) aparece como aviso', () => {
    const e = engineWith({}, bridge({ available: () => 'Conecte uma conta para operar no real.' }));
    setup(e, false);
    fireEvent.click(screen.getByRole('button', { name: /Operar no real/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(screen.getByRole('alert').textContent).toMatch(/Conecte uma conta/);
  });

  it('troca pedida no meio do ciclo mostra "vale no fim do ciclo"', () => {
    const e = engineWith();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' });
    let ep = 10_000;
    const feed = (ds: number[]) => ds.forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
    feed([L, L, L, L, L]);                                     // PAPEL perde: gale em andamento
    expect(e.getView().paper.locked).toBe(true);
    const { actions } = setup(e);
    fireEvent.click(screen.getByRole('button', { name: /Operar no real/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
    expect(actions.spy.requestMode).toHaveBeenCalledWith('REAL');
    // padrão manual sem validação: o aviso do item 12 aparece antes de valer
    expect(screen.getByTestId('confirm-unvalidated').textContent).toMatch(/Padrão sem validação fora da amostra/);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar mesmo assim' }));
    expect(actions.spy.requestMode).toHaveBeenLastCalledWith('REAL', { confirmUnvalidated: true });
    cleanup();
    rerenderFrom(e, actions);
    expect(screen.getByTestId('exec-pending').textContent).toMatch(/fim do ciclo/i);
    expect(screen.getByTestId('mode-badge').textContent).toMatch(/Modo atual: PAPEL/);
  });
});

describe('automático', () => {
  it('mostra o status "Aguardando padrão validado" e o seletor Auto/Manual pede a troca', () => {
    const e = engineWith({ exec: 'auto' });
    const { actions, updateConfig } = setup(e);
    expect(screen.getByTestId('exec-status').textContent).toBe('Aguardando padrão validado');
    fireEvent.change(screen.getByLabelText('Execução'), { target: { value: 'manual' } });
    expect(actions.spy.requestExec).toHaveBeenCalledWith('manual');
    expect(updateConfig).not.toHaveBeenCalled();
  });

  it('com ciclo aberto a troca Auto/Manual é recusada e o motivo aparece (R11)', () => {
    const e = engineWith();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' });
    let ep = 30_000;
    [L, L, L, L, L].forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
    setup(e);
    fireEvent.change(screen.getByLabelText('Execução'), { target: { value: 'auto' } });
    expect(screen.getByRole('alert').textContent).toMatch(/Ciclo em andamento/);
  });

  it('REAL desligado pelo sistema mostra o motivo (R01, R08)', () => {
    const e = engineWith();
    e.requestMode('REAL');
    e.revokeReal('A conta mudou: confirme o REAL de novo nesta conta.');
    setup(e);
    expect(screen.getByTestId('exec-revoked').textContent).toMatch(/A conta mudou/);
    expect(screen.getByTestId('mode-badge').textContent).toMatch(/PAPEL/);
  });

  it('filtros do automático gravam na config', () => {
    const e = engineWith({ exec: 'auto' });
    const { updateConfig } = setup(e);
    fireEvent.change(screen.getByLabelText('Top por volatilidade'), { target: { value: '3' } });
    expect(updateConfig).toHaveBeenCalledWith({ autoTop: 3 });
    fireEvent.click(screen.getByLabelText('Priorizar menor custo'));
    expect(updateConfig).toHaveBeenCalledWith({ preferLowestCost: true });
    const adv = screen.getByLabelText('Vantagem mínima × teórica (pts)');
    fireEvent.change(adv, { target: { value: '2' } });
    fireEvent.keyDown(adv, { key: 'Enter' });
    expect(updateConfig).toHaveBeenCalledWith({ autoMinAdvantagePts: 2 });
  });

  it('filtros só aparecem no automático', () => {
    const e = engineWith({ exec: 'manual' });
    setup(e);
    expect(screen.queryByLabelText('Top por volatilidade')).toBeNull();
  });
});

describe('pausa por volatilidade', () => {
  function withPause() {
    const e = engineWith({ exec: 'auto', pauseOn: true, pauseTrigger: 'bust', maxGales: 0 });
    const id = patternId(SYM, KEY, 'LLLL');
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: KEY, pattern: 'LLLL' }] }));
    const p = (e as any).book.get(id);
    p.status = 'aprovado'; p.validation.entries = 150; p.validation.wins = 142; p.approval = { at: 0, entries: 150, accuracy: 0.95 };
    e.requestMode('REAL');
    let ep = 50_000;
    [L, L, L, L].forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
    e.recordRealResult({ win: false, profit: -1, stake: 1, entryDigit: L, exitDigit: 0 });
    return e;
  }

  it('lista a volatilidade pausada com contagem e "Liberar" chama a ação', () => {
    const e = withPause();
    const { actions } = setup(e);
    const row = screen.getByTestId(`pause-${SYM}`);
    expect(row.textContent).toMatch(/volta em \d{2}:\d{2}/);
    fireEvent.click(within(row).getByRole('button', { name: 'Liberar' }));
    expect(actions.spy.releasePause).toHaveBeenCalledWith(SYM);
  });

  it('controles da pausa gravam na config', () => {
    const off = engineWith({ exec: 'auto' });
    const first = setup(off);
    fireEvent.click(screen.getByLabelText('Pausar volatilidade'));
    expect(first.updateConfig).toHaveBeenCalledWith({ pauseOn: true });
    cleanup();
    const e = engineWith({ exec: 'auto', pauseOn: true });
    const { updateConfig } = setup(e);
    fireEvent.change(screen.getByLabelText('Gatilho da pausa'), { target: { value: 'losses' } });
    expect(updateConfig).toHaveBeenCalledWith({ pauseTrigger: 'losses' });
  });
});

describe('manual em REAL com padrão não validado', () => {
  it('o botão vira "Operar em real" e pede a confirmação com a expectativa estimada', () => {
    const e = engineWith();
    e.requestMode('REAL');
    const { actions } = setup(e);
    const card = screen.getByTestId(`vol-card-${SYM}`);
    const btn = within(card).getAllByTestId('row-operate')[0];
    expect(btn.textContent).toBe('Operar em real');
    fireEvent.click(btn);
    const msg = screen.getByTestId('confirm-unvalidated').textContent!;
    expect(msg).toMatch(/Padrão sem validação fora da amostra\. Expectativa estimada: .+ por \$1\. Confirmar\?/);
    expect(actions.spy.selectManual).toHaveBeenCalledTimes(1);
    fireEvent.click(within(screen.getByTestId('confirm-unvalidated')).getByRole('button', { name: 'Confirmar' }));
    expect(actions.spy.selectManual).toHaveBeenCalledTimes(2);
    expect(actions.spy.selectManual.mock.calls[1][1]).toEqual({ mode: 'REAL', confirmUnvalidated: true });
  });

  it('Cancelar não trava o padrão', () => {
    const e = engineWith();
    e.requestMode('REAL');
    setup(e);
    fireEvent.click(within(screen.getByTestId(`vol-card-${SYM}`)).getAllByTestId('row-operate')[0]);
    fireEvent.click(within(screen.getByTestId('confirm-unvalidated')).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByTestId('confirm-unvalidated')).toBeNull();
    expect(e.getView().paper.selection).toBeNull();
  });

  it('em PAPEL o botão segue "Operar em papel" e não pede confirmação', () => {
    const e = engineWith();
    setup(e);
    const btn = within(screen.getByTestId(`vol-card-${SYM}`)).getAllByTestId('row-operate')[0];
    expect(btn.textContent).toBe('Operar em papel');
    fireEvent.click(btn);
    expect(screen.queryByTestId('confirm-unvalidated')).toBeNull();
  });
});

describe('log com entradas REAL', () => {
  it('mostra o modo REAL sem saldo e inclui no CSV', () => {
    const e = engineWith({ exec: 'manual' });
    e.requestMode('REAL');
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' }); // o aviso vem antes do confirmar
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' }, { confirmUnvalidated: true });
    let ep = 70_000;
    [L, L, L, L].forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
    e.recordRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 7 });
    setup(e);
    fireEvent.click(screen.getByRole('tab', { name: /Log/ }));
    const rows = screen.getAllByTestId('log-row');
    expect(rows[0].textContent).toMatch(/\[REAL\]/);
    expect(e.exportTradesCSV()).toMatch(/REAL/);
  });
});

describe('revisão da Fase 4 — Encerrar ciclo', () => {
  it('com gale em andamento mostra "Encerrar ciclo" e chama a ação', () => {
    const e = engineWith();
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' });
    let ep = 20_000;
    [L, L, L, L, L].forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
    const { actions } = setup(e);
    fireEvent.click(screen.getByRole('button', { name: 'Encerrar ciclo' }));
    expect(actions.spy.endCycle).toHaveBeenCalledTimes(1);
    expect(e.getView().paper.galeLevel).toBe(0);
  });

  it('sem gale não mostra "Encerrar ciclo"', () => {
    setup(engineWith());
    expect(screen.queryByRole('button', { name: 'Encerrar ciclo' })).toBeNull();
  });
});

describe('resultado real na tela (#36)', () => {
  function withReal() {
    const e = engineWith({ exec: 'manual' });
    // padrão da 1ª linha do ranking exibido: é a que a tabela mostra
    const top = buildSymRanking(e.getView().syms[SYM], { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2.1 }).exploratory[0];
    e.requestMode('REAL');
    e.selectManual({ sym: SYM, key: top.key, pattern: top.pattern }); // o aviso vem antes do confirmar
    e.selectManual({ sym: SYM, key: top.key, pattern: top.pattern }, { confirmUnvalidated: true });
    let ep = 90_000;
    const digits = top.pattern.split('').map(c => (c === 'W' ? 5 : L));
    digits.forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
    e.recordRealResult({ win: true, profit: 0.2, stake: 1, entryDigit: L, exitDigit: 7 });
    return { e, top };
  }
  it('painel mostra "real hoje" separado do papel', () => {
    setup(withReal().e);
    expect(screen.getByTestId('paper-real-today').textContent).toMatch(/real hoje: 1 entrada · 1W\/0L · \+\$0,20/);
  });
  it('sem entrada real a linha não aparece', () => {
    setup(engineWith());
    expect(screen.queryByTestId('paper-real-today')).toBeNull();
  });
  it('ranking tem a coluna Resultado real com o resultado do padrão', () => {
    setup(withReal().e);
    const card = screen.getByTestId(`vol-card-${SYM}`);
    expect(within(card).getAllByRole('columnheader').some(h => h.textContent?.includes('Resultado real'))).toBe(true);
    const texts = within(card).getAllByTestId('cell-real').map(c => c.textContent);
    expect(texts.some(t => t === '1 · +$0,20')).toBe(true);
  });
});

describe('coluna Status do ranking (#26)', () => {
  it('mostra o status do padrão quando ele está no livro e "—" quando não está', () => {
    const e = engineWith();
    const rows = buildSymRanking(e.getView().syms[SYM], { topN: 5, contractFilter: null, maxGales: 2, galeMult: 2.1 }).exploratory;
    e.importPatterns(JSON.stringify({ version: 1, patterns: [{ sym: SYM, key: rows[0].key, pattern: rows[0].pattern }] }));
    setup(e);
    const cells = within(screen.getByTestId(`vol-card-${SYM}`)).getAllByTestId('cell-status').map(c => c.textContent);
    expect(cells[0]).toBe('CANDIDATO');
    expect(cells.slice(1).every(t => t === '—')).toBe(true);
  });
});

describe('resumos do real na tela (#37)', () => {
  function withReal() {
    const e = engineWith({ exec: 'manual' });
    e.requestMode('REAL');
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' }); // o aviso vem antes do confirmar
    e.selectManual({ sym: SYM, key: KEY, pattern: 'LLLL' }, { confirmUnvalidated: true });
    let ep = 95_000;
    const run = (win: boolean) => {
      [L, L, L, L].forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
      e.recordRealResult({ win, profit: win ? 0.2 : -1, stake: 1, entryDigit: L, exitDigit: win ? 7 : 0 });
      [5, 5].forEach(d => { (e as any).tickClock(); e.onTick({ sym: SYM, epoch: ep++, digit: d }); });
    };
    run(true);
    return { e, run };
  }

  it('painel mostra o P&L total do real', () => {
    setup(withReal().e);
    expect(screen.getByTestId('paper-real-total').textContent).toMatch(/real total: 1 entrada · \+\$0,20/);
  });

  it('aba Log tem a tabela "Real por contrato" com hoje e total', () => {
    setup(withReal().e);
    fireEvent.click(screen.getByRole('tab', { name: /Log/ }));
    const row = screen.getByTestId(`real-contract-${SYM}-${KEY}`);
    expect(row.textContent).toMatch(/R_100/);
    expect(row.textContent).toMatch(/Over 1/);
    expect(within(row).getByTestId('real-contract-today').textContent).toMatch(/1 · 1W\/0L · \+\$0,20/);
    expect(within(row).getByTestId('real-contract-total').textContent).toMatch(/1 · 1W\/0L · \+\$0,20/);
  });

  it('aba Log tem "Real por padrão" separado da do papel', () => {
    setup(withReal().e);
    fireEvent.click(screen.getByRole('tab', { name: /Log/ }));
    const t = screen.getByTestId('real-by-pattern');
    expect(t.textContent).toMatch(/LLLL/);
    expect(screen.queryByTestId('by-pattern')).toBeNull(); // o papel não operou
  });

  it('sem entrada real as tabelas do real não aparecem', () => {
    setup(engineWith());
    fireEvent.click(screen.getByRole('tab', { name: /Log/ }));
    expect(screen.queryByTestId('real-by-pattern')).toBeNull();
    expect(screen.queryByTestId(/^real-contract-/)).toBeNull();
  });
});

// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/bear-bot-ultra-2/components/patternLab/PatternLabPanel';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { mulberry32 } from '../app/services/patternLab/stats';
import type { LabRuntimeStatus } from '../app/services/patternLab/labRuntime';

const READY: LabRuntimeStatus = { phase: 'ready', storeFallback: false, pollerOn: true };

function engineWith(n: number, cfg: Partial<LabConfig> = {}) {
  const e = new PatternLabEngine(clampLabConfig({ labOn: true, ...cfg }), { store: memoryTickStore(), now: () => 0 });
  const r = mulberry32(5);
  for (const sym of ['R_100', 'R_50']) for (let i = 0; i < n; i++) e.onTick({ sym, epoch: i + 1, digit: Math.floor(r() * 10) });
  return e;
}

function setup(over: Record<string, unknown> = {}, engine = engineWith(400)) {
  const updateConfig = vi.fn();
  const props = {
    config: clampLabConfig({ labOn: true }),
    updateConfig,
    view: engine.getView(),
    status: READY,
    getRngHealth: (sym: string) => engine.getRngHealth(sym),
    paperMode: false,
    hasAccount: true,
    ...over,
  } as any;
  const utils = render(<PatternLabPanel {...props} />);
  return { updateConfig, props, ...utils };
}

describe('PatternLabPanel — desligado', () => {
  it('mostra só o convite para ativar, sem cards nem tabelas', () => {
    const { updateConfig } = setup({ config: DEFAULT_LAB_CONFIG, view: null, status: { phase: 'idle', storeFallback: false, pollerOn: false } });
    expect(screen.getByText(/Laboratório de Padrões/i)).toBeDefined();
    expect(screen.queryByText(/Coletando/)).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Ativar laboratório/i }));
    expect(updateConfig).toHaveBeenCalledWith({ labOn: true });
  });
});

describe('PatternLabPanel — cabeçalho', () => {
  it('selo MODO REAL (vermelho) e MODO PAPEL', () => {
    const { unmount } = setup({ paperMode: false });
    const real = screen.getByText('MODO REAL');
    expect(real.className).toContain('red');
    unmount();
    setup({ paperMode: true });
    expect(screen.getByText('MODO PAPEL')).toBeDefined();
  });

  it('janela: atalho altera e fica limitado a 120–500', () => {
    const { updateConfig } = setup();
    expect(screen.getByText(/Janela: 300 dígitos/)).toBeDefined();
    const input = screen.getByLabelText('Janela') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '200' } });
    expect(updateConfig).toHaveBeenLastCalledWith({ windowSize: 200 });
    fireEvent.change(input, { target: { value: '9999' } });
    expect(updateConfig).toHaveBeenLastCalledWith({ windowSize: 500 });
    fireEvent.change(input, { target: { value: '5' } });
    expect(updateConfig).toHaveBeenLastCalledWith({ windowSize: 120 });
  });

  it('avisa quando o IndexedDB caiu para memória e quando falta conta', () => {
    setup({ status: { phase: 'ready', storeFallback: true, pollerOn: false }, hasAccount: false });
    expect(screen.getByText(/IndexedDB indisponível/i)).toBeDefined();
    expect(screen.getByText(/Conecte uma conta/i)).toBeDefined();
  });

  it('botão Desativar volta labOn para false', () => {
    const { updateConfig } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Desativar/i }));
    expect(updateConfig).toHaveBeenCalledWith({ labOn: false });
  });
});

describe('ContractsPanel', () => {
  it('lista os contratos e bloqueia Over 9 com a mensagem, sem salvar', () => {
    const { updateConfig } = setup();
    const row = screen.getByTestId('contract-row-c1');
    const digit = within(row).getByLabelText('Dígito') as HTMLSelectElement;
    fireEvent.change(digit, { target: { value: '9' } });
    expect(screen.getByText('Over 9 não existe na Deriv.')).toBeDefined();
    expect(updateConfig).not.toHaveBeenCalledWith(expect.objectContaining({ contracts: expect.anything() }));
  });

  it('troca de dígito válida é salva', () => {
    const { updateConfig } = setup();
    fireEvent.change(within(screen.getByTestId('contract-row-c1')).getByLabelText('Dígito'), { target: { value: '3' } });
    const call = updateConfig.mock.calls.find(c => c[0].contracts)![0];
    expect(call.contracts[0]).toMatchObject({ kind: 'over', digit: 3 });
  });

  it('Differ todos mostra o aviso de ×10 testes', () => {
    const { updateConfig } = setup();
    fireEvent.click(screen.getByLabelText(/Differ: testar todos os dígitos/i));
    expect(updateConfig).toHaveBeenCalledWith({ differAll: true });
  });

  it('com differAll ligado o aviso aparece', () => {
    setup({ config: clampLabConfig({ labOn: true, differAll: true }) });
    expect(screen.getByText(/multiplica o número de testes por 10/i)).toBeDefined();
  });

  it('não deixa passar de 6 contratos ativos', () => {
    const contracts = [1, 2, 3, 4, 5, 6].map(d => ({ id: `o${d}`, kind: 'over' as const, digit: d, enabled: true }));
    const { updateConfig } = setup({ config: clampLabConfig({ labOn: true, contracts }) });
    fireEvent.click(screen.getByRole('button', { name: /Adicionar contrato/i }));
    expect(screen.getByText('Máximo de 6 contratos ativos.')).toBeDefined();
    expect(updateConfig).not.toHaveBeenCalledWith(expect.objectContaining({ contracts: expect.anything() }));
  });
});

describe('VolatilityCard', () => {
  it('mostra "Coletando N/301" enquanto não há dígitos suficientes', () => {
    const e = engineWith(12);
    setup({ view: e.getView() });
    expect(screen.getAllByText('Coletando 12/301').length).toBeGreaterThan(0);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('com dados: taxa natural, payout, empate e fita por contrato', () => {
    const e = engineWith(400);
    e.setPayout('R_100', 'over:1', 0.2);
    setup({ view: e.getView() });
    const card = screen.getByTestId('vol-card-R_100');
    expect(within(card).getByText('Volatilidade 100')).toBeDefined();
    const row = within(card).getByTestId('contract-line-over:1');
    expect(within(row).getByText('Over 1')).toBeDefined();
    expect(within(row).getByText(/83,3%/)).toBeDefined();   // empate 1/1.2
    expect(within(row).getByTestId('tape').textContent).toMatch(/^[WL]{60}$/);
    // payout ainda indisponível em under:7
    expect(within(card).getByTestId('contract-line-under:7').textContent).toContain('payout indisponível');
  });

  it('a tabela exploratória é rotulada como estimada e não validada', () => {
    const e = engineWith(400);
    setup({ view: e.getView() });
    const card = screen.getByTestId('vol-card-R_100');
    expect(within(card).getByText(/margem estimada \(não validada\)/i)).toBeDefined();
    expect(within(card).getAllByText('[janela]').length).toBeGreaterThan(0);
    expect(within(card).queryByText(/^Validados/)).toBeNull();
  });

  it('TOP 5 por padrão e TOP 10 quando configurado', () => {
    const e = engineWith(400, { rankMinOcc: 1 });
    e.setPayout('R_100', 'over:1', 0.2);
    e.setPayout('R_100', 'under:7', 0.3);
    const { unmount } = setup({ view: e.getView(), config: clampLabConfig({ labOn: true, rankMinOcc: 1, topN: 5 }) });
    const rows5 = within(screen.getByTestId('vol-card-R_100')).getAllByTestId('pattern-row').length;
    expect(rows5).toBe(5);
    unmount();
    setup({ view: e.getView(), config: clampLabConfig({ labOn: true, rankMinOcc: 1, topN: 10 }) });
    expect(within(screen.getByTestId('vol-card-R_100')).getAllByTestId('pattern-row').length).toBe(10);
  });

  it('aceita payout nulo: margem aparece como traço', () => {
    const e = engineWith(400, { rankMinOcc: 1 });
    setup({ view: e.getView() });
    const rows = within(screen.getByTestId('vol-card-R_100')).getAllByTestId('pattern-row');
    expect(rows.length).toBeGreaterThan(0);
    expect(within(rows[0]).getByTestId('cell-margin').textContent).toBe('—');
  });

  it('indicador PADRÃO FORMANDO quando um padrão está a 1 tick de completar', () => {
    const e = new PatternLabEngine(clampLabConfig({ labOn: true, windowSize: 120, rankMinOcc: 1, minLen: 4, maxLen: 4 }), { store: memoryTickStore(), now: () => 0 });
    const r = mulberry32(4);
    let ep = 1;
    for (let i = 0; i < 250; i++) e.onTick({ sym: 'R_100', epoch: ep++, digit: Math.floor(r() * 10) });
    for (const d of [5, 5, 5, 0, 5, 5, 5]) e.onTick({ sym: 'R_100', epoch: ep++, digit: d });
    setup({ view: e.getView(), config: clampLabConfig({ labOn: true, windowSize: 120, rankMinOcc: 1, minLen: 4, maxLen: 4 }) });
    expect(within(screen.getByTestId('vol-card-R_100')).getByText('PADRÃO FORMANDO')).toBeDefined();
  });

  it('cada métrica tem botão "?" (HelpTip), incluindo dentro × fora da amostra', () => {
    setup();
    expect(screen.getAllByRole('button', { name: /Como funciona: Segura/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /Como funciona: Dentro × fora da amostra/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /Como funciona: Margem/i }).length).toBeGreaterThan(0);
  });
});

describe('Saúde do RNG', () => {
  it('aba mostra frequência por dígito, qui-quadrado, autocorrelação e selo', () => {
    const e = engineWith(1500);
    setup({ view: e.getView(), getRngHealth: (s: string) => e.getRngHealth(s) });
    fireEvent.click(screen.getByRole('tab', { name: /Saúde do RNG/i }));
    const card = screen.getByTestId('rng-card-R_100');
    expect(within(card).getAllByTestId('digit-bar')).toHaveLength(10);
    expect(within(card).getByText(/qui-quadrado/i)).toBeDefined();
    expect(within(card).getByText(/Autocorrelação lag 1/i)).toBeDefined();
    expect(within(card).getByTestId('rng-seal').textContent).toMatch(/Sem desvio detectável|Desvio detectado \(p < 0,01\)/);
  });

  it('amostra pequena mostra "amostra insuficiente" em vez de selo', () => {
    const e = engineWith(50);
    setup({ view: e.getView(), getRngHealth: (s: string) => e.getRngHealth(s) });
    fireEvent.click(screen.getByRole('tab', { name: /Saúde do RNG/i }));
    expect(within(screen.getByTestId('rng-card-R_100')).getByTestId('rng-seal').textContent).toMatch(/amostra insuficiente/i);
  });

  it('nota sobre falsos alarmes', () => {
    setup();
    fireEvent.click(screen.getByRole('tab', { name: /Saúde do RNG/i }));
    expect(screen.getByText(/1 falso alarme a cada 100 cards/i)).toBeDefined();
  });
});

describe('estado de carregamento', () => {
  it('sem view ainda (inicializando) mostra aviso e nada quebra', () => {
    setup({ view: null, status: { phase: 'loading', storeFallback: false, pollerOn: false } });
    expect(screen.getByText(/Inicializando/i)).toBeDefined();
  });
});

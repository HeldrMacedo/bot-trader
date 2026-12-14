// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import { PatternLabEngine, compareWindowRows } from '../app/services/patternLab/PatternLabEngine';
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
  it('selo MODO PAPEL com o clássico em papel ou em real (o laboratório só opera papel até a Fase 4)', () => {
    const { unmount } = setup({ paperMode: false });
    expect(screen.getByText('MODO PAPEL')).toBeDefined();
    expect(screen.queryByText('MODO REAL')).toBeNull();
    unmount();
    setup({ paperMode: true });
    expect(screen.getByText('MODO PAPEL')).toBeDefined();
  });

  it('janela: digitar não grava a cada tecla; Enter/blur gravam limitado a 120–500', () => {
    const { updateConfig } = setup();
    const input = screen.getByLabelText('Janela') as HTMLInputElement;
    expect(input.value).toBe('300');
    fireEvent.change(input, { target: { value: '2' } });
    expect(input.value).toBe('2');                 // rascunho livre enquanto digita
    expect(updateConfig).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '250' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(updateConfig).toHaveBeenLastCalledWith({ windowSize: 250 });
    fireEvent.change(input, { target: { value: '9999' } });
    fireEvent.blur(input);
    expect(updateConfig).toHaveBeenLastCalledWith({ windowSize: 500 });
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);
    expect(updateConfig).toHaveBeenLastCalledWith({ windowSize: 120 });
  });

  it('janela: rerender com a config nova não atropela o que está sendo digitado', () => {
    const { props, rerender } = setup();
    const input = screen.getByLabelText('Janela') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1' } });
    rerender(<PatternLabPanel {...props} config={clampLabConfig({ labOn: true, windowSize: 300 })} />);
    expect(input.value).toBe('1');
    fireEvent.change(input, { target: { value: '15' } });
    expect(input.value).toBe('15');
  });

  it('janela: blur com valor vazio ou inválido volta ao valor atual sem gravar', () => {
    const { updateConfig } = setup();
    const input = screen.getByLabelText('Janela') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(updateConfig).not.toHaveBeenCalled();
    expect(input.value).toBe('300');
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

describe('PatternLabPanel — estrutura do mockup', () => {
  it('duas colunas: contratos à esquerda, abas e cards à direita', () => {
    setup();
    const aside = screen.getByTestId('lab-aside');
    const main = screen.getByTestId('lab-main');
    expect(within(aside).getByText(/Contratos analisados/i)).toBeDefined();
    expect(within(main).getByRole('tablist', { name: 'Laboratório' })).toBeDefined();
    expect(within(main).getByTestId('vol-card-R_100')).toBeDefined();
  });

  it('botão recolhe e mostra a coluna da esquerda; a principal ocupa a largura toda', () => {
    setup();
    const aside = screen.getByTestId('lab-aside');
    const main = screen.getByTestId('lab-main');
    const btn = screen.getByRole('button', { name: /Esconder painel lateral/i });
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(btn);
    expect(aside.hidden).toBe(true);
    expect(main.className).toContain('lg:col-span-12');
    const show = screen.getByRole('button', { name: /Mostrar painel lateral/i });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(show);
    expect(aside.hidden).toBe(false);
    expect(main.className).toContain('lg:col-span-9');
  });

  it('faixa "Melhores padrões agora" com um card por volatilidade', () => {
    setup({ view: engineWith(12).getView() });
    const strip = screen.getByTestId('best-strip');
    expect(within(strip).getByText(/Melhores padrões agora/i)).toBeDefined();
    for (const sym of ['R_100', 'R_75', 'R_50', 'R_25', 'R_10', 'RDBEAR', 'RDBULL']) {
      expect(within(strip).getByTestId(`best-${sym}`)).toBeDefined();
    }
    expect(within(screen.getByTestId('best-R_100')).getByText('Coletando 12/301')).toBeDefined();
  });

  it('sem padrão validado (fase 1), a faixa diz isso em vez de vender o exploratório', () => {
    setup();
    expect(within(screen.getByTestId('best-R_100')).getByText(/Nenhum padrão validado/i)).toBeDefined();
  });

  it('"Mostrar TOP" altera topN', () => {
    const { updateConfig } = setup();
    fireEvent.change(screen.getByLabelText('Mostrar'), { target: { value: '10' } });
    expect(updateConfig).toHaveBeenCalledWith({ topN: 10 });
  });

  it('selo ● MODO PAPEL na barra do topo e janela no formato "Janela: [300] dígitos"', () => {
    setup({ paperMode: true });
    expect(screen.getByText('MODO PAPEL').textContent).toBe('MODO PAPEL');
    expect(screen.queryByText(/Janela: 300 dígitos/)).toBeNull(); // valor não aparece duplicado
    expect((screen.getByLabelText('Janela') as HTMLInputElement).value).toBe('300');
  });
});

describe('ContractsPanel', () => {
  it('rodapé "N de 6 contratos ativos · salvo automaticamente" e Differ todos como switch', () => {
    setup();
    expect(screen.getByText(/2 de 6 contratos ativos · salvo automaticamente/)).toBeDefined();
    expect(screen.getByRole('switch', { name: /Differ: testar todos os dígitos/i })).toBeDefined();
  });

  it('tipo do contrato colorido pelo tipo (Over azul)', () => {
    setup();
    const tipo = within(screen.getByTestId('contract-row-c1')).getByLabelText('Tipo');
    expect(tipo.className).toContain('blue');
  });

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
    expect(within(card).getByText('R_100 · Volatilidade 100')).toBeDefined();
    expect(within(card).getByText(/508 dígitos no buffer · histórico 400|400 dígitos no buffer · histórico 400/)).toBeDefined();
    const row = within(card).getByTestId('contract-line-over:1');
    expect(within(row).getByText('Over 1')).toBeDefined();
    expect(within(row).getByText('83,3%')).toBeDefined();    // empate 1/1.2
    expect(within(row).getByText('0,200')).toBeDefined();    // payout como razão, não %
    expect(within(row).getByText('taxa natural')).toBeDefined();
    expect(within(row).getByText('empate')).toBeDefined();
    // fitas num bloco próprio, uma linha por contrato, sem quebrar
    const tape = within(card).getByTestId('tape-over:1');
    expect(tape.textContent).toMatch(/^[WL]{60}$/);
    expect(tape.className).toContain('whitespace-nowrap');
    // payout ainda indisponível em under:7
    expect(within(card).getByTestId('contract-line-under:7').textContent).toContain('payout indisponível');
  });

  it('a tabela exploratória é rotulada como estimada e não validada', () => {
    const e = engineWith(400);
    setup({ view: e.getView() });
    const card = screen.getByTestId('vol-card-R_100');
    expect(within(card).getByText(/margem estimada \(não validada\)/i)).toBeDefined();
    expect(within(card).getAllByText('janela').length).toBeGreaterThan(0);
    // #40: a seção Validados (item 10A) fica no card, separada do exploratório
    expect(within(card).getByText(/^Validados · margem validada/)).toBeDefined();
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

  it('faixa PADRÃO FORMANDO usa a melhor linha exibida que está formando e diz qual TOP dispara', () => {
    const e = engineWith(400, { rankMinOcc: 1 });
    const v = e.getView();
    const sorted = [...v.syms.R_100.windowPatterns].sort(compareWindowRows);
    const target = sorted[2];
    const rows = v.syms.R_100.windowPatterns.map(r => ({ ...r, forming: r === target }));
    setup({ view: { ...v, syms: { ...v.syms, R_100: { ...v.syms.R_100, windowPatterns: rows } } } });
    const banner = within(screen.getByTestId('vol-card-R_100')).getByTestId('forming-banner');
    expect(banner.textContent).toMatch(/PADRÃO FORMANDO/);
    expect(banner.textContent).toContain(`falta ${target.pattern.slice(-1)} para disparar o TOP 3`);
  });

  it('padrão formando fora do TOP exibido não acende a faixa', () => {
    const e = engineWith(400, { rankMinOcc: 1 });
    const v = e.getView();
    const sorted = [...v.syms.R_100.windowPatterns].sort(compareWindowRows);
    const rows = v.syms.R_100.windowPatterns.map(r => ({ ...r, forming: r === sorted[7] }));
    setup({ view: { ...v, syms: { ...v.syms, R_100: { ...v.syms.R_100, windowPatterns: rows } } } });
    expect(within(screen.getByTestId('vol-card-R_100')).queryByTestId('forming-banner')).toBeNull();
  });

  it('sem padrão formando entre as linhas exibidas, a faixa não aparece', () => {
    const e = engineWith(400, { rankMinOcc: 1 });
    const v = e.getView();
    const view = { ...v, syms: { ...v.syms, R_100: { ...v.syms.R_100, windowPatterns: v.syms.R_100.windowPatterns.map(r => ({ ...r, forming: false })) } } };
    setup({ view });
    expect(within(screen.getByTestId('vol-card-R_100')).queryByTestId('forming-banner')).toBeNull();
  });

  it('tabela: coluna Status ("—" na janela), estouros no formato "Gale G → Nx em janela" e rodapé com maior L cru', () => {
    const e = engineWith(400, { rankMinOcc: 1 });
    setup({ view: e.getView() });
    const card = screen.getByTestId('vol-card-R_100');
    expect(within(card).getByRole('columnheader', { name: /Status/ })).toBeDefined();
    const row = within(card).getAllByTestId('pattern-row')[0];
    expect(within(row).getByTestId('cell-status').textContent).toBe('—');
    expect(within(row).getByTestId('cell-busts').textContent).toMatch(/^Gale 2 → \d+x em 300$/);
    expect(within(card).getByText(/Maior sequência crua de L na janela: Over 1 = \d+ · Under 7 = \d+/)).toBeDefined();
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

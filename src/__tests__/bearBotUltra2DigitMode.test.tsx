// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/bear-bot-ultra-2/components/patternLab/PatternLabPanel';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import type { DigitLabView } from '../app/services/digitLab/DigitLabAnalyzer';
import type { DigitRankRow, DigitSeqStats } from '../app/services/digitLab/types';
import type { LabConfig } from '../app/services/patternLab/types';
import type { LabRuntimeStatus } from '../app/services/patternLab/labRuntime';

afterEach(cleanup);

const READY: LabRuntimeStatus = { phase: 'ready', storeFallback: false, pollerOn: true };
const st = (seq: string, profit: number, cycles = 828, accuracy = 0.9734): DigitSeqStats => ({
  seq, key: 'over:1', cycles, directWins: 0, recoveries: 0, doubleLosses: 0, accuracy, wilson: 0.96, profit,
});
const row = (seq: string, p: [number, number, number, number], tags: Partial<DigitRankRow> = {}): DigitRankRow => ({
  seq, key: 'over:1', total: st(seq, p[0]), discovery: st(seq, p[1], 270), selection: st(seq, p[2], 270), validation: st(seq, p[3], 270),
  consistent: p[1] > 0 && p[2] > 0 && p[3] > 0, fellInValidation: p[2] > 0 && p[3] < 0, ...tags,
});
const R522 = row('522', [91.82, 36.04, 34.47, 21.31]);
const R587 = row('587', [56.48, 31.3, 42.43, -17.25]);
const R431 = row('431', [12.5, 4, 3, 1]);
const VIEW: DigitLabView = {
  sym: 'R_100', ticks: 20000, rows: [R587, R522, R431], interesting: [R522], others: [R431],
  periodTicks: [6666, 6666, 6668], payouts: { 'over:1': 0.23 }, payoutSource: 'fixo', recoveryMult: 2.1,
  expectedCyclesPerSeq: 20, reason: null,
};

function setup(cfg: Partial<LabConfig>, getDigitView = vi.fn((_s: string, _f?: boolean): DigitLabView | null => VIEW)) {
  const config = clampLabConfig({ labOn: true, contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }], ...cfg });
  const e = new PatternLabEngine(config, { store: memoryTickStore(), now: () => 0, seed: 1 });
  const updateConfig = vi.fn();
  render(<PatternLabPanel config={config} updateConfig={updateConfig} view={e.getView()} status={READY}
    getRngHealth={() => null} getDigitView={getDigitView} paperMode={false} hasAccount />);
  return { updateConfig, getDigitView };
}

describe('seletor W/L | Dígitos', () => {
  it('nasce no W/L (tela atual) e grava a troca para Dígitos', () => {
    const { updateConfig, getDigitView } = setup({});
    const sel = screen.getByRole('tablist', { name: 'Modo de análise' });
    expect(within(sel).getByRole('tab', { name: 'W/L' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tablist', { name: 'Laboratório' })).toBeTruthy();
    expect(getDigitView).not.toHaveBeenCalled();
    fireEvent.click(within(sel).getByRole('tab', { name: 'Dígitos' }));
    expect(updateConfig).toHaveBeenCalledWith({ analysisMode: 'digits' });
  });

  it('no modo Dígitos a tela troca; as abas do W/L somem', () => {
    setup({ analysisMode: 'digits' });
    expect(screen.queryByRole('tablist', { name: 'Laboratório' })).toBeNull();
    expect(screen.getByTestId('digit-mode')).toBeTruthy();
  });
});

describe('tela do modo por dígitos', () => {
  it('cards: fichas dos dígitos, contrato, assertividade, ciclos e lucro', () => {
    setup({ analysisMode: 'digits' });
    const card = screen.getByTestId('digit-card-522-over:1');
    expect(within(card).getAllByTestId('digit-chip').map(c => c.textContent)).toEqual(['5', '2', '2']);
    expect(card.textContent).toContain('Over 1');
    expect(card.textContent).toContain('97,34%');
    expect(card.textContent).toContain('828 ciclos analisados');
    expect(card.textContent).toContain('+$91,82');
    expect(card.textContent).toContain('consistente');
  });

  it('tabela "Outros padrões lucrativos"', () => {
    setup({ analysisMode: 'digits' });
    const t = screen.getByTestId('digit-others');
    expect(t.textContent).toContain('431');
    expect(t.textContent).toContain('+$12,50');
  });

  it('consistência: três barras com valor; negativa marcada e "caiu na validação"', () => {
    setup({ analysisMode: 'digits' });
    const block = screen.getByTestId('digit-consistency-587-over:1');
    expect(block.textContent).toContain('Descoberta');
    expect(block.textContent).toContain('Seleção');
    expect(block.textContent).toContain('−$17,25');
    expect(block.textContent).toContain('caiu na validação');
    expect(screen.getByTestId('bar-587-over:1-validacao').getAttribute('data-negative')).toBe('true');
    expect(screen.getByTestId('bar-522-over:1-validacao').getAttribute('data-negative')).toBe('false');
  });

  it('aviso de amostra e rodapé da simulação', () => {
    setup({ analysisMode: 'digits' });
    expect(screen.getByTestId('digit-sample').textContent).toMatch(/20\.000 ticks.*20 ciclos/);
    const foot = screen.getByTestId('digit-footer').textContent ?? '';
    expect(foot).toContain('US$ 1');
    expect(foot).toContain('2,1');
    expect(foot).toContain('23%');
  });

  it('"Analisar agora" força o recálculo', () => {
    const { getDigitView } = setup({ analysisMode: 'digits' });
    fireEvent.click(screen.getByRole('button', { name: 'Analisar agora' }));
    expect(getDigitView).toHaveBeenCalledWith('R_100', true);
  });

  it('sem ranking mostra o motivo', () => {
    setup({ analysisMode: 'digits' }, vi.fn(() => ({ ...VIEW, rows: [], interesting: [], others: [], reason: 'Sem payout dos contratos.' })));
    expect(screen.getByTestId('digit-reason').textContent).toContain('Sem payout');
  });
});

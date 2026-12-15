// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { DEFAULT_LAB_CONFIG, type LabConfig } from '../app/services/patternLab/types';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const ONLY_OVER1: LabConfig['contracts'] = [{ id: 'c1', kind: 'over', digit: 1, enabled: true }];

function labWithDigits(over: Partial<LabConfig> = {}) {
  const cfg = { ...DEFAULT_LAB_CONFIG, labOn: true, contracts: ONLY_OVER1, digitMinCycles: 1, analysisMode: 'digits' as const, ...over };
  const e = new PatternLabEngine(cfg, { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 11, 12), seed: 7 });
  let epoch = 1000;
  const seed = Array.from({ length: 300 }, () => [5, 8, 7, 9]).flat();
  e.seed('R_100', seed.map(d => ({ sym: 'R_100', epoch: epoch++, digit: d })));
  e.setPayout('R_100', 'over:1', 0.2);
  e.onTick({ sym: 'R_100', epoch: epoch++, digit: 5 });
  return { e, cfg };
}

function renderPanel(over: Partial<LabConfig> = {}, actionsOver: Partial<LabActions> = {}, prepare: (e: PatternLabEngine) => void = () => {}) {
  const { e, cfg } = labWithDigits(over);
  prepare(e);
  const actions = {
    selectManual: vi.fn((sel, o) => e.selectManual(sel, o)),
    requestAnalysisMode: vi.fn(() => ({ ok: true as const })),
    analyzeDigitsNow: vi.fn(),
    releasePause: vi.fn(),
    ...actionsOver,
  } as unknown as LabActions;
  render(<PatternLabPanel config={cfg} updateConfig={vi.fn()} view={e.getView()} status={{ phase: 'ready' } as never} getRngHealth={() => null} hasAccount actions={actions} />);
  return { e, actions };
}

describe('modo Dígitos nos cards (spec dígitos 6)', () => {
  it('o card da volatilidade lista as sequências do livro com status, períodos e botão de operar', () => {
    renderPanel();
    const card = screen.getByTestId('vol-card-R_100');
    const rows = within(card).getAllByTestId('digit-row');
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText(/CANDIDATO/i)).toBeTruthy();
    expect(within(card).getAllByRole('button', { name: /Operar em papel/ }).length).toBe(4);
    expect(screen.queryByTestId('digit-others')).toBeNull(); // painel antigo removido
  });

  it('card sem padrões mostra o motivo', () => {
    renderPanel();
    expect(within(screen.getByTestId('vol-card-R_75')).getByText('Aguardando a primeira análise.')).toBeTruthy();
  });

  it('"Analisar agora" chama a ação', () => {
    const { actions } = renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Analisar agora' }));
    expect(actions.analyzeDigitsNow).toHaveBeenCalled();
  });

  it('seletor usa requestAnalysisMode e mostra a recusa', () => {
    renderPanel({}, { requestAnalysisMode: vi.fn(() => ({ ok: false as const, reason: 'Ciclo em andamento: termine o gale antes de trocar de modo.' })) });
    fireEvent.click(screen.getByRole('tab', { name: 'W/L' }));
    expect(screen.getByRole('alert').textContent).toContain('Ciclo em andamento');
  });

  it('operar uma sequência chama selectManual com os 3 dígitos', () => {
    const { actions } = renderPanel();
    fireEvent.click(within(screen.getByTestId('vol-card-R_100')).getAllByRole('button', { name: /Operar em papel/ })[0]);
    expect(actions.selectManual).toHaveBeenCalledWith(expect.objectContaining({ sym: 'R_100', key: 'over:1', pattern: expect.stringMatching(/^\d{3}$/) }), { mode: 'PAPEL' });
  });

  describe('o botão diz onde a próxima formação vai operar (R05)', () => {
    const goReal = (e: PatternLabEngine) => {
      e.setRealBridge({ fire: () => true, gate: () => null, available: () => null, account: () => 'CR1', resetGale: () => {}, holdClassic: () => {} });
      const p = (e as any).book.get('R_100|over:1|587');
      p.status = 'aprovado'; p.validation.entries = 150; p.validation.wins = 148;
      e.requestMode('REAL');
    };
    const card = () => within(screen.getByTestId('vol-card-R_100'));

    it('REAL: nada diz "papel"; só a aprovada com margem opera e as outras ficam desabilitadas', () => {
      const { actions } = renderPanel({}, {}, goReal);
      expect(card().queryByRole('button', { name: /papel/i })).toBeNull();
      const ok = card().getByRole('button', { name: 'Operar em real Over 1 587' });
      expect(ok.textContent).toBe('Operar em real');
      const barred = card().getAllByRole('button', { name: /^Não aprovada para o real/ });
      expect(barred).toHaveLength(3);
      barred.forEach(b => expect(b).toBeDisabled());
      fireEvent.click(ok);
      expect(actions.selectManual).toHaveBeenCalledWith(expect.objectContaining({ pattern: '587' }), { mode: 'REAL' });
    });

    it('de volta ao PAPEL o texto volta e todas operam', () => {
      renderPanel({}, {}, (e) => { goReal(e); e.requestMode('PAPEL'); });
      expect(card().getAllByRole('button', { name: /^Operar em papel/ })).toHaveLength(4);
    });

    it('tela atrasada: o clique em "papel" com o REAL já ligado não trava nada', () => {
      const { e } = renderPanel();
      goReal(e); // o painel ainda mostra PAPEL
      fireEvent.click(card().getByRole('button', { name: 'Operar em papel Over 1 587' }));
      expect(screen.getByRole('alert').textContent).toMatch(/O modo mudou para REAL/);
      expect(e.getView().paper.selection).toBeNull();
    });
  });

  it('configurações do modo: sem multiplicador da recuperação; com a cota', () => {
    renderPanel();
    expect(screen.queryByText(/Multiplicador da recuperação/)).toBeNull();
    expect(screen.getAllByText(/Máx\. padrões de dígito no livro/).length).toBeGreaterThan(0);
  });
});

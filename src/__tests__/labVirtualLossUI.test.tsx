// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ExecPanel from '../app/(withSidebar)/laboratorio-wl/components/ExecPanel';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine, type ExecView } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { mulberry32 } from '../app/services/patternLab/stats';
import { exportLabTradesCSV, LAB_CSV_HEADER } from '../app/services/patternLab/ledger';
import type { LabConfig, LabTradeRecord } from '../app/services/patternLab/types';
import type { LabRuntimeStatus } from '../app/services/patternLab/labRuntime';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const EXEC: ExecView = {
  mode: 'PAPEL', pendingMode: null, exec: 'manual', galeLevel: 0, status: 'Manual: escolha um padrão',
  gateReason: null, pauses: [], realReady: true, revoked: null, virtualLoss: [],
};
const actions = {} as LabActions;

function panel(cfg: Partial<LabConfig>) {
  const updateConfig = vi.fn();
  render(<ExecPanel config={clampLabConfig(cfg)} updateConfig={updateConfig} exec={EXEC} actions={actions} />);
  return updateConfig;
}

describe('ExecPanel — loss virtual', () => {
  it('a caixa liga o loss virtual', () => {
    const up = panel({});
    expect(screen.queryByLabelText('Losses virtuais')).toBeNull();
    fireEvent.click(screen.getByLabelText('Loss virtual'));
    expect(up).toHaveBeenCalledWith({ vlOn: true });
  });

  it('ligado: modo, quantidade (grava no Enter) e ação depois de entrar', () => {
    const up = panel({ vlOn: true });
    fireEvent.change(screen.getByLabelText('Modo do loss virtual'), { target: { value: 'accum' } });
    expect(up).toHaveBeenCalledWith({ vlMode: 'accum' });
    const qty = screen.getByLabelText('Losses virtuais');
    fireEvent.change(qty, { target: { value: '4' } });
    expect(up).not.toHaveBeenCalledWith({ vlQty: 4 });
    fireEvent.keyDown(qty, { key: 'Enter' });
    expect(up).toHaveBeenCalledWith({ vlQty: 4 });
    fireEvent.change(screen.getByLabelText('Depois de entrar'), { target: { value: 'recover' } });
    expect(up).toHaveBeenCalledWith({ vlAfter: 'recover' });
  });

  it('janela só aparece no acumulado', () => {
    panel({ vlOn: true, vlMode: 'consec' });
    expect(screen.queryByLabelText('Janela (formações)')).toBeNull();
    cleanup();
    panel({ vlOn: true, vlMode: 'accum' });
    expect(screen.getByLabelText('Janela (formações)')).toBeTruthy();
  });
});

describe('card da volatilidade — contador do padrão travado', () => {
  it('mostra "Loss virtual X/N" no card da volatilidade do padrão travado, e só nele', () => {
    const e = new PatternLabEngine(
      clampLabConfig({ labOn: true, exec: 'manual', vlOn: true, vlQty: 3, contracts: [{ id: 'c1', kind: 'over', digit: 1, enabled: true }] }),
      { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 10, 15), seed: 7 },
    );
    const r = mulberry32(5);
    let ep = 1;
    e.seed('R_100', Array.from({ length: 400 }, () => ({ sym: 'R_100', epoch: ep++, digit: Math.floor(r() * 10) })));
    e.setPayout('R_100', 'over:1', 0.2);
    e.selectManual({ sym: 'R_100', key: 'over:1', pattern: 'WWWL' });
    for (const d of [5, 5, 5, 0, 0]) e.onTick({ sym: 'R_100', epoch: ep++, digit: d });
    const READY: LabRuntimeStatus = { phase: 'ready', storeFallback: false, pollerOn: true };
    render(<PatternLabPanel config={e.getConfig()} updateConfig={vi.fn()} view={e.getView()} status={READY}
      getRngHealth={(s: string) => e.getRngHealth(s)} hasAccount actions={{ releasePause: vi.fn() } as unknown as LabActions} />);
    expect(screen.getByTestId('card-vl-R_100').textContent).toContain('Loss virtual 1/3');
    expect(screen.queryByTestId('card-vl-R_75')).toBeNull();
    expect(screen.getByTestId('exec-status').textContent).toBe('Aguardando loss virtual: 1 de 3 (R_100)');
  });
});

describe('card no automático — ciclo travado', () => {
  it('mostra o contador do padrão travado, não o maior da volatilidade', () => {
    const e = new PatternLabEngine(clampLabConfig({ labOn: true, exec: 'auto', vlOn: true, vlQty: 3 }), { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 10, 15), seed: 7 });
    const view = e.getView();
    const item = (pattern: string, count: number) => ({ id: `R_100|over:1|${pattern}`, sym: 'R_100', key: 'over:1', pattern, count, need: 3, seen: 0, open: count >= 3 });
    const show = (selection: typeof view.paper.selection, galeLevel: number) => {
      cleanup();
      render(<PatternLabPanel config={e.getConfig()} updateConfig={vi.fn()} status={{ phase: 'ready', storeFallback: false, pollerOn: true }}
        view={{ ...view, paper: { ...view.paper, selection }, exec: { ...view.exec, galeLevel, virtualLoss: [item('LLLL', 0), item('WWWW', 3)] } }}
        getRngHealth={(s: string) => e.getRngHealth(s)} hasAccount actions={{ releasePause: vi.fn() } as unknown as LabActions} />);
      return screen.getByTestId('card-vl-R_100').textContent;
    };
    expect(show({ sym: 'R_100', key: 'over:1', pattern: 'LLLL' }, 1)).toContain('Loss virtual 0/3');
    // seleção que sobrou do manual, sem ciclo aberto, não trava o card
    expect(show({ sym: 'R_100', key: 'over:1', pattern: 'WWWL' }, 0)).toContain('Loss virtual 3/3');
    expect(show(null, 0)).toContain('Loss virtual 3/3');
  });
});

describe('CSV — coluna loss_virtual', () => {
  const rec = (vlCount: number | null | undefined): LabTradeRecord => ({
    id: 1, t: '2026-12-10T15:00:00.000Z', mode: 'PAPEL', sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0,
    baseStake: 1, stake: 1, payout: 0.2, entryDigit: 0, exitDigit: 7, result: 'WIN', profit: 0.2, balance: 100.2,
    meta: {
      kind: 'padrao', origins: ['janela'], status: null, rank: 1, patternLen: 4, wilson: 0.7, margin: 0.01,
      marginKind: 'estimada', expectationPer1: 0.01, windowSize: 300, validationEntries: null, llr: null, costPer1: -0.04, costRank: 1,
      ...(vlCount === undefined ? {} : { vlCount }),
    },
  });

  it('cabeçalho tem loss_virtual e a linha leva o contador da entrada', () => {
    expect(LAB_CSV_HEADER).toContain('loss_virtual');
    const idx = LAB_CSV_HEADER.indexOf('loss_virtual');
    const row = exportLabTradesCSV([rec(3)]).split('\n')[1].split(',');
    expect(row[idx]).toBe('3');
    const empty = exportLabTradesCSV([rec(undefined)]).split('\n')[1].split(',');
    expect(empty[idx]).toBe('');
    const br = exportLabTradesCSV([rec(2)], { excelBr: true }).split('\n')[1].split(';');
    expect(br[idx]).toBe('2');
  });
});

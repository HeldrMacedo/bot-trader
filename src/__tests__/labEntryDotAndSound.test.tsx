// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within, renderHook, cleanup } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine, type LabView } from '../app/services/patternLab/PatternLabEngine';
import { buildSymRanking } from '../app/services/patternLab/ranking';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { formatPattern } from '../app/services/patternLab/patternMath';
import { mulberry32 } from '../app/services/patternLab/stats';
import type { LabRuntimeStatus } from '../app/services/patternLab/labRuntime';
import type { LabTradeRecord } from '../app/services/patternLab/types';
import { nextLabResult, useLabResultSound } from '../app/hooks/useLabResultSound';
import { WIN_TONES, LOSS_TONES } from '../app/hooks/resultTones';

afterEach(cleanup);

const READY: LabRuntimeStatus = { phase: 'ready', storeFallback: false, pollerOn: true };

function baseView(): LabView {
  const e = new PatternLabEngine(clampLabConfig({ labOn: true, rankMinOcc: 1 }), { store: memoryTickStore(), now: () => 0 });
  const r = mulberry32(5);
  for (const sym of ['R_100', 'R_50']) for (let i = 0; i < 400; i++) e.onTick({ sym, epoch: i + 1, digit: Math.floor(r() * 10) });
  return e.getView();
}

function renderWith(view: LabView) {
  render(<PatternLabPanel {...({
    config: clampLabConfig({ labOn: true, rankMinOcc: 1 }), updateConfig: vi.fn(), view, status: READY,
    getRngHealth: () => null, hasAccount: true,
  } as any)} />);
}

function withSelection(phase: 'pending' | 'waiting') {
  const v = baseView();
  const cfg = clampLabConfig({ labOn: true, rankMinOcc: 1 });
  const target = buildSymRanking(v.syms.R_100, { topN: cfg.topN, contractFilter: null, maxGales: cfg.maxGales, galeMult: cfg.galeMult }, v.generated.patterns).exploratory[1];
  const view: LabView = {
    ...v,
    syms: { ...v.syms, R_100: { ...v.syms.R_100, windowPatterns: v.syms.R_100.windowPatterns.map(r => ({ ...r, forming: r.key === target.key && r.pattern === target.pattern })) } },
    paper: { ...v.paper, selection: { sym: 'R_100', key: target.key, pattern: target.pattern }, phase },
  };
  return { view, target };
}

describe('VolatilityCard — bolinha verde de entrada', () => {
  it('entrada aberta (pending) no padrão: bolinha verde na linha dele, no lugar da amarela', () => {
    const { view, target } = withSelection('pending');
    renderWith(view);
    const card = screen.getByTestId('vol-card-R_100');
    const dots = within(card).getAllByTestId('entry-dot');
    expect(dots).toHaveLength(1);
    expect(dots[0].closest('td')!.getAttribute('title')).toBe(formatPattern(target.pattern));
    const row = dots[0].closest('tr')!;
    expect(within(row).queryByTestId('forming-dot')).toBeNull();
    expect(dots[0].className).toMatch(/green/);
  });

  it('padrão selecionado mas esperando disparo: sem bolinha verde', () => {
    const { view } = withSelection('waiting');
    renderWith(view);
    expect(within(screen.getByTestId('vol-card-R_100')).queryByTestId('entry-dot')).toBeNull();
    expect(within(screen.getByTestId('vol-card-R_100')).getAllByTestId('forming-dot').length).toBeGreaterThan(0);
  });

  it('entrada em outra volatilidade não acende a verde neste card', () => {
    const { view } = withSelection('pending');
    renderWith(view);
    expect(within(screen.getByTestId('vol-card-R_50')).queryByTestId('entry-dot')).toBeNull();
  });
});

const rec = (id: number, result: 'WIN' | 'LOSS') => ({ id, result }) as LabTradeRecord;

describe('nextLabResult', () => {
  it('primeira leitura só marca a base, sem som (histórico carregado)', () => {
    expect(nextLabResult(undefined, [rec(3, 'WIN')])).toEqual({ lastId: 3, play: null });
    expect(nextLabResult(undefined, [])).toEqual({ lastId: null, play: null });
  });
  it('registro novo toca o resultado do mais novo', () => {
    expect(nextLabResult(3, [rec(4, 'LOSS'), rec(3, 'WIN')])).toEqual({ lastId: 4, play: 'LOSS' });
    expect(nextLabResult(null, [rec(1, 'WIN')])).toEqual({ lastId: 1, play: 'WIN' });
  });
  it('sem novidade não toca; ZERAR PAPEL (ids recomeçam) volta a tocar', () => {
    expect(nextLabResult(4, [rec(4, 'LOSS')])).toEqual({ lastId: 4, play: null });
    expect(nextLabResult(4, [])).toEqual({ lastId: null, play: null });
    expect(nextLabResult(9, [rec(1, 'WIN')])).toEqual({ lastId: 1, play: 'WIN' });
  });
});

const paperOf = (records: LabTradeRecord[], realRecords: LabTradeRecord[] = []) => ({ records, realRecords });

describe('useLabResultSound', () => {
  it('toca só liquidações novas do papel, sem tocar o histórico carregado', () => {
    const play = vi.fn();
    const { rerender } = renderHook(({ p }) => useLabResultSound(p, play), { initialProps: { p: paperOf([rec(1, 'WIN')]) as ReturnType<typeof paperOf> | undefined } });
    expect(play).not.toHaveBeenCalled();
    rerender({ p: paperOf([rec(2, 'LOSS'), rec(1, 'WIN')]) });
    expect(play).toHaveBeenLastCalledWith('LOSS');
    rerender({ p: paperOf([rec(3, 'WIN'), rec(2, 'LOSS')]) });
    expect(play).toHaveBeenLastCalledWith('WIN');
    rerender({ p: paperOf([rec(3, 'WIN'), rec(2, 'LOSS')]) });
    expect(play).toHaveBeenCalledTimes(2);
  });
  it('REAL próprio do laboratório também toca (ledger separado, ids próprios)', () => {
    const play = vi.fn();
    const { rerender } = renderHook(({ p }) => useLabResultSound(p, play), { initialProps: { p: paperOf([rec(4, 'WIN')], []) as ReturnType<typeof paperOf> | undefined } });
    rerender({ p: paperOf([rec(4, 'WIN')], [rec(1, 'LOSS')]) });
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenLastCalledWith('LOSS');
    rerender({ p: paperOf([rec(4, 'WIN')], [rec(2, 'WIN'), rec(1, 'LOSS')]) });
    expect(play).toHaveBeenLastCalledWith('WIN');
    expect(play).toHaveBeenCalledTimes(2);
  });
  it('laboratório desligado (sem paper) não toca e reinicia a base', () => {
    const play = vi.fn();
    const { rerender } = renderHook(({ p }) => useLabResultSound(p, play), { initialProps: { p: undefined as ReturnType<typeof paperOf> | undefined } });
    rerender({ p: paperOf([rec(5, 'WIN')], [rec(2, 'LOSS')]) });
    expect(play).not.toHaveBeenCalled();
  });
});

describe('tons de resultado', () => {
  it('são os mesmos do Bear Bot Ultra 2', () => {
    expect(WIN_TONES.map(t => t.freq)).toEqual([1318, 1568, 2093]);
    expect(LOSS_TONES.map(t => t.freq)).toEqual([440, 330, 220]);
  });
});

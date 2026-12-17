// @vitest-environment jsdom
// Página /laboratorio-wl (exec-plan 2026-12-10, módulo próprio): monta o laboratório sem o bot clássico
// e, a partir da Fase 3, opera REAL pelo executor próprio (stake, gale e stops do laboratório).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine, type RealBridge } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import type { LabActions } from '../app/hooks/useBearPatternLab';

const ACC = { activeToken: 'a', tokens: [{ token: 'a', acct: 'CR1', is_virtual: false }] };
const labHook = vi.fn();
const ticksHook = vi.fn();
vi.mock('../app/hooks/useBearPatternLab', () => ({
  useBearPatternLab: (opts: { hasAccount: boolean }) => labHook(opts),
}));
vi.mock('../app/hooks/useLabMarketFeed', async (orig) => ({
  ...(await orig<typeof import('../app/hooks/useLabMarketFeed')>()),
  useLabMarketFeed: () => ({ connected: true, hasAccount: true, accountInfo: ACC }),
  useLabTicks: (active: boolean) => ticksHook(active),
}));
const realHook = vi.fn();
vi.mock('../app/hooks/useLabRealExecution', () => ({
  useLabRealExecution: (args: unknown) => realHook(args),
}));
vi.mock('../app/hooks/useBearBot2', () => ({
  useBearBot: () => { throw new Error('a página do laboratório não pode montar o bot clássico'); },
}));
const panelProps = vi.fn();
vi.mock('../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel', async (orig) => {
  const real = (await orig()) as { default: typeof PatternLabPanel };
  return { default: (p: React.ComponentProps<typeof PatternLabPanel>) => { panelProps(p); return real.default(p); } };
});

import LaboratorioWL from '../app/(withSidebar)/laboratorio-wl/LaboratorioWL';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const READY = { phase: 'ready', storeFallback: false, pollerOn: true } as const;
const BRIDGE: RealBridge = { fire: () => true, gate: () => null, available: () => null, account: () => 'CR1' };

function engine(real = false) {
  const e = new PatternLabEngine(clampLabConfig({ labOn: true, stopWin: 7, stopLoss: 4 }), { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 10), seed: 7 });
  if (real) { e.setRealBridge(BRIDGE); e.requestMode('REAL'); }
  return e;
}

function mountWith(e: PatternLabEngine) {
  const actions = { setRealBridge: vi.fn(), requestMode: vi.fn((m) => e.requestMode(m)) } as unknown as LabActions;
  labHook.mockReturnValue({
    config: e.getConfig(), updateConfig: vi.fn(), view: e.getView(), status: READY,
    getRngHealth: () => null, actions,
  });
  return { actions, ...render(<LaboratorioWL />) };
}

describe('página do laboratório fora do Ultra 2', () => {
  it('liga o executor REAL próprio com a conta, as ações e o modo do laboratório', () => {
    const { actions } = mountWith(engine());
    expect(labHook).toHaveBeenCalledWith({ hasAccount: true, accountId: 'CR1' });
    expect(realHook).toHaveBeenCalledWith({
      enabled: true, ready: true, accountInfo: ACC, actions, mode: 'PAPEL',
    });
    expect(panelProps.mock.calls[0][0]).toMatchObject({ hasAccount: true });
  });

  it('com o laboratório desligado não pede os ticks dos mercados (item 19)', () => {
    const e = engine();
    labHook.mockReturnValue({ config: { ...e.getConfig(), labOn: false }, updateConfig: vi.fn(), view: null, status: READY, getRngHealth: () => null, actions: {} });
    render(<LaboratorioWL />);
    expect(ticksHook).toHaveBeenLastCalledWith(false);
    cleanup();
    mountWith(e);
    expect(ticksHook).toHaveBeenLastCalledWith(true);
  });

  it('"Operar no real" fica habilitado', () => {
    mountWith(engine());
    expect(screen.getByRole('button', { name: /Operar no real/i })).not.toBeDisabled();
  });

  it('textos dizem que o REAL usa o stake, o gale e os stops do próprio laboratório', () => {
    mountWith(engine(true));
    expect(screen.getByText(/No REAL valem o stake, o gale e os stops do painel Operação desta página/)).toBeInTheDocument();
    expect(screen.getByText(/valem para o papel e para o REAL desta página/)).toBeInTheDocument();
    expect(screen.queryByText(/stake, gale e stops do bot clássico|são os do bot clássico/)).toBeNull();
  });
});

// Fase 5 do módulo próprio: o REAL pelo clássico não existe mais, então a tela não tem variante "clássico".
describe('PatternLabPanel sem variante do bot clássico', () => {
  it('por padrão diz que o REAL usa o stake, o gale e os stops do próprio laboratório', () => {
    const e = engine(true);
    render(<PatternLabPanel config={e.getConfig()} updateConfig={vi.fn()} view={e.getView()} status={READY}
      getRngHealth={() => null} hasAccount actions={{ requestMode: vi.fn() } as unknown as LabActions} />);
    expect(screen.getByText(/No REAL valem o stake, o gale e os stops do painel Operação desta página/)).toBeInTheDocument();
    expect(screen.queryByText(/stake, gale e stops do bot clássico|são os do bot clássico/)).toBeNull();
  });
});

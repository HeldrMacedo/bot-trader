// @vitest-environment jsdom
// Fase 2 do módulo próprio: a página nova monta o laboratório sem o bot clássico e sem REAL.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import type { LabActions } from '../app/hooks/useBearPatternLab';

const labHook = vi.fn();
const setRealBridge = vi.fn();
vi.mock('../app/hooks/useBearPatternLab', () => ({
  useBearPatternLab: (opts: { hasAccount: boolean }) => labHook(opts),
}));
vi.mock('../app/hooks/useLabMarketFeed', () => ({
  useLabMarketFeed: () => ({ connected: true, hasAccount: true }),
}));
vi.mock('../app/hooks/useBearBot2', () => ({
  useBearBot: () => { throw new Error('a página do laboratório não pode montar o bot clássico'); },
}));
const panelProps = vi.fn();
vi.mock('../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel', async (orig) => {
  const real = (await orig()) as { default: typeof PatternLabPanel };
  return { default: (p: React.ComponentProps<typeof PatternLabPanel>) => { panelProps(p); return real.default(p); } };
});

import LaboratorioWL, { REAL_BLOCKED_REASON } from '../app/(withSidebar)/laboratorio-wl/LaboratorioWL';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const READY = { phase: 'ready', storeFallback: false, pollerOn: true } as const;

function engine() {
  return new PatternLabEngine(clampLabConfig({ labOn: true }), { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 10), seed: 7 });
}

function mountWith(e: PatternLabEngine) {
  const actions = { setRealBridge, requestMode: vi.fn((m) => e.requestMode(m)) } as unknown as LabActions;
  labHook.mockReturnValue({
    config: e.getConfig(), updateConfig: vi.fn(), view: e.getView(), status: READY,
    getRngHealth: () => null, getDigitView: () => null, actions,
  });
  return render(<LaboratorioWL />);
}

describe('página do laboratório fora do Ultra 2', () => {
  it('liga o laboratório com a conta do feed e nunca registra ponte REAL', () => {
    mountWith(engine());
    expect(labHook).toHaveBeenCalledWith({ hasAccount: true });
    expect(setRealBridge).not.toHaveBeenCalled();
    expect(panelProps.mock.calls[0][0]).toMatchObject({ hasAccount: true, realBlockedReason: REAL_BLOCKED_REASON });
  });

  it('"Operar no real" fica desabilitado com o motivo na tela', () => {
    mountWith(engine());
    expect(screen.getByRole('button', { name: /Operar no real/i })).toBeDisabled();
    expect(screen.getByText(REAL_BLOCKED_REASON)).toBeInTheDocument();
    expect(REAL_BLOCKED_REASON).toMatch(/Bear Bot Ultra 2/);
  });
});

describe('PatternLabPanel sem motivo de bloqueio (aba do Ultra 2)', () => {
  it('"Operar no real" continua habilitado', () => {
    const e = engine();
    render(<PatternLabPanel config={e.getConfig()} updateConfig={vi.fn()} view={e.getView()} status={READY}
      getRngHealth={() => null} paperMode hasAccount actions={{ requestMode: vi.fn() } as unknown as LabActions} />);
    expect(screen.getByRole('button', { name: /Operar no real/i })).not.toBeDisabled();
  });
});

// @vitest-environment jsdom
// Textos da tela que ainda diziam "só papel" depois que a Fase 4 ligou o REAL pela ponte do clássico.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import PatternLabPanel from '../app/(withSidebar)/laboratorio-wl/components/PatternLabPanel';
import PaperPanel from '../app/(withSidebar)/laboratorio-wl/components/PaperPanel';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import type { LabActions } from '../app/hooks/useBearPatternLab';

afterEach(cleanup);

const STATUS = { phase: 'ready', storeFallback: false, pollerOn: true } as const;

describe('textos do laboratório depois do REAL', () => {
  it('apresentação do laboratório desligado não diz que opera só em papel', () => {
    render(<PatternLabPanel config={clampLabConfig({ labOn: false })} updateConfig={() => {}} view={null} status={STATUS}
      getRngHealth={() => null} hasAccount />);
    expect(screen.queryByText(/Opera apenas em papel/)).toBeNull();
    expect(screen.getByText(/nasce em papel/)).toBeTruthy();
  });

  it('ajuda da Operação: os campos valem para o papel e para o REAL do laboratório', () => {
    const cfg = clampLabConfig({ labOn: true });
    const e = new PatternLabEngine(cfg, { store: memoryTickStore(), now: () => Date.UTC(2026, 11, 10), seed: 7 });
    render(<PaperPanel config={cfg} updateConfig={() => {}} paper={e.getView().paper} actions={{ resetPaper: () => {} } as unknown as LabActions} />);
    expect(screen.queryByText(/ainda não opera em real/)).toBeNull();
    expect(screen.getByText(/valem para o papel e para o REAL desta página/)).toBeTruthy();
    expect(screen.queryByText(/stake, gale e stops do bot clássico|são os do bot clássico/)).toBeNull();
  });
});

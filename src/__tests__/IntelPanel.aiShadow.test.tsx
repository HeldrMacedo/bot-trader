// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import IntelPanel from '../app/(withSidebar)/bear-bot-ultra-2/components/IntelPanel';
import { DEFAULT_CONFIG, DEFAULT_BOT_STATE } from '../app/services/bearbot2.types';
import type { AiLastDecision } from '../app/hooks/useBearBotAi';

const approve: AiLastDecision = {
  kind: 'over', action: 'approve', approveEntry: 0.82, riskAboveMax: 0.1,
  latencyMs: 210, fallbackApplied: false, at: 1,
};

describe('IntelPanel — última decisão do Jev (Shadow)', () => {
  it('mostra aprovaria, probabilidade, risco acima do máximo e latência', () => {
    render(<IntelPanel config={DEFAULT_CONFIG} state={DEFAULT_BOT_STATE} aiShadow={{ mode: 'shadow', lastDecision: approve }} />);
    expect(screen.getByText('Jev: aprovaria')).toBeInTheDocument();
    expect(screen.getByTestId('ai-shadow-approve').textContent).toBe('82%');
    expect(screen.getByTestId('ai-shadow-risk').textContent).toBe('10%');
    expect(screen.getByTestId('ai-shadow-latency').textContent).toBe('210 ms');
    expect(screen.queryByText(/fallback:/)).toBeNull();
  });

  it('mostra vetaria e o marcador de fallback com o motivo', () => {
    const veto: AiLastDecision = { kind: 'over', action: 'veto', latencyMs: 400, fallbackApplied: true, reason: 'timeout', at: 2 };
    render(<IntelPanel config={DEFAULT_CONFIG} state={DEFAULT_BOT_STATE} aiShadow={{ mode: 'shadow', lastDecision: veto }} />);
    expect(screen.getByText('Jev: vetaria')).toBeInTheDocument();
    expect(screen.getByText('fallback: timeout')).toBeInTheDocument();
    expect(screen.getByTestId('ai-shadow-approve').textContent).toBe('—');
  });

  it('não mostra nada em modo normal ou sem decisão', () => {
    const { rerender } = render(<IntelPanel config={DEFAULT_CONFIG} state={DEFAULT_BOT_STATE} aiShadow={{ mode: 'normal', lastDecision: approve }} />);
    expect(screen.queryByText(/Jev:/)).toBeNull();
    rerender(<IntelPanel config={DEFAULT_CONFIG} state={DEFAULT_BOT_STATE} aiShadow={{ mode: 'shadow', lastDecision: null }} />);
    expect(screen.queryByText(/Jev:/)).toBeNull();
    rerender(<IntelPanel config={DEFAULT_CONFIG} state={DEFAULT_BOT_STATE} />);
    expect(screen.queryByText(/Jev:/)).toBeNull();
  });
});

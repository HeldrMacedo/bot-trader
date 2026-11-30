// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import LabSettings from '../app/(withSidebar)/bear-bot-ultra-2/components/patternLab/LabSettings';
import PatternLabPanel from '../app/(withSidebar)/bear-bot-ultra-2/components/patternLab/PatternLabPanel';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import { PatternLabEngine } from '../app/services/patternLab/PatternLabEngine';
import { memoryTickStore } from '../app/services/patternLab/tickStore';

function setup(over: Parameters<typeof clampLabConfig>[0] = {}) {
  const updateConfig = vi.fn();
  render(<LabSettings config={clampLabConfig({ labOn: true, ...over })} updateConfig={updateConfig} />);
  return { updateConfig };
}

function edit(label: string, value: string) {
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('LabSettings — parâmetros configuráveis da spec (#39)', () => {
  it('aparece no painel lateral do laboratório', () => {
    const e = new PatternLabEngine(clampLabConfig({ labOn: true }), { store: memoryTickStore(), now: () => 0 });
    render(<PatternLabPanel
      config={clampLabConfig({ labOn: true })} updateConfig={vi.fn()} view={e.getView()}
      status={{ phase: 'ready', storeFallback: false, pollerOn: true }} getRngHealth={() => null}
      paperMode={false} hasAccount
    />);
    expect(within(screen.getByTestId('lab-aside')).getByText('Configurações avançadas')).toBeDefined();
  });

  it('todo parâmetro sem tela ganha um campo', () => {
    setup();
    for (const label of [
      'Tamanho mínimo', 'Tamanho máximo', 'Ocorrências mínimas no ranking', 'z (confiança)', 'Histórico por volatilidade (ticks)',
      'Padrões ativos (máximo)', 'SPRT: vantagem δ (pts)', 'SPRT: α (%)', 'SPRT: β (%)', 'SPRT: entradas mínimas',
      'SPRT: entradas máximas', 'Estouros para reprovar', 'Janela móvel (entradas)', 'Reavaliar a cada (entradas)',
      'Quedas para suspender', 'Suspensão: entradas mínimas', 'Suspensão: queda (pts)',
    ]) expect(screen.getByLabelText(label)).toBeDefined();
  });

  it('estouros para reprovar: o usuário consegue afrouxar o D42', () => {
    const { updateConfig } = setup();
    edit('Estouros para reprovar', '2');
    expect(updateConfig).toHaveBeenCalledWith({ approveMaxBusts: 2 });
  });

  it('δ em pontos e α/β em %: a config recebe a fração', () => {
    const { updateConfig } = setup();
    expect((screen.getByLabelText('SPRT: vantagem δ (pts)') as HTMLInputElement).value).toBe('3');
    expect((screen.getByLabelText('SPRT: α (%)') as HTMLInputElement).value).toBe('5');
    edit('SPRT: vantagem δ (pts)', '5');
    edit('SPRT: α (%)', '1');
    edit('SPRT: β (%)', '10');
    expect(updateConfig).toHaveBeenCalledWith({ sprtDelta: 0.05 });
    expect(updateConfig).toHaveBeenCalledWith({ sprtAlpha: 0.01 });
    expect(updateConfig).toHaveBeenCalledWith({ sprtBeta: 0.1 });
  });

  it('tamanho mínimo é 4 ou 5', () => {
    const { updateConfig } = setup();
    fireEvent.change(screen.getByLabelText('Tamanho mínimo'), { target: { value: '5' } });
    expect(updateConfig).toHaveBeenCalledWith({ minLen: 5 });
  });

  it('campos inteiros gravam o número como veio (as faixas são do clampLabConfig)', () => {
    const { updateConfig } = setup();
    edit('Histórico por volatilidade (ticks)', '8000');
    edit('Janela móvel (entradas)', '500');
    expect(updateConfig).toHaveBeenCalledWith({ historyMax: 8000 });
    expect(updateConfig).toHaveBeenCalledWith({ rollingWindow: 500 });
  });

  it('Restaurar padrões volta só os parâmetros desta tela', () => {
    const { updateConfig } = setup({ approveMaxBusts: 3, sprtAlpha: 0.01, stake: 5 });
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar padrões' }));
    const arg = updateConfig.mock.calls.at(-1)![0];
    expect(arg).toMatchObject({ approveMaxBusts: 2, sprtAlpha: 0.05, minLen: 4, historyMax: 5000 });
    expect(arg).not.toHaveProperty('stake');
  });
});

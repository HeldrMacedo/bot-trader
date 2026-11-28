// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const store: Record<string, string> = {};
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => (k in store ? store[k] : null),
    setItem: (k: string, v: string) => { store[k] = String(v); },
    removeItem: (k: string) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
  },
});
class MockAudioContext {
  createOscillator() { return { connect: vi.fn(), start: vi.fn(), stop: vi.fn(), type: 'sine', frequency: { value: 440 } }; }
  createGain() { return { connect: vi.fn(), gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() } }; }
  destination = {}; currentTime = 0; state = 'running'; resume = vi.fn();
}
(window as any).AudioContext = MockAudioContext;

const mockSend = vi.fn().mockResolvedValue({});
const mockSubscribe = vi.fn().mockResolvedValue({ subscription: { id: 's' } });
const mockOn = vi.fn().mockImplementation((event: string) => `${event}_id`);
vi.mock('../app/services/DerivService', () => ({
  DerivService: {
    getInstance: () => ({
      send: mockSend, subscribe: mockSubscribe, switchAccount: vi.fn(),
      getStorageDerivAccount: vi.fn().mockReturnValue([]),
      isMarketConnected: true,
      observerInstance: { on: mockOn, removeById: vi.fn() },
    }),
  },
}));

import BearBotUltra from '../app/(withSidebar)/bear-bot-ultra-2/bearBotUltra2';

beforeEach(() => { window.localStorage.clear(); vi.clearAllMocks(); });

describe('aba Laboratório W/L na tela do Ultra 2', () => {
  it('tem as abas Clássico | Laboratório W/L, com Clássico selecionada e o clássico intacto', () => {
    render(<BearBotUltra />);
    const classic = screen.getByRole('tab', { name: 'Clássico' });
    const lab = screen.getByRole('tab', { name: 'Laboratório W/L' });
    expect(classic.getAttribute('aria-selected')).toBe('true');
    expect(lab.getAttribute('aria-selected')).toBe('false');
    expect(screen.getByText(/PÓS-LOSS/i)).toBeDefined();           // o clássico continua montado
    expect(screen.queryByText(/Laboratório de Padrões/i)).toBeNull(); // painel do lab não existe ainda
  });

  it('desligado: abrir a aba mostra só o convite e não dispara nenhuma requisição do laboratório', async () => {
    render(<BearBotUltra />);
    fireEvent.click(screen.getByRole('tab', { name: 'Laboratório W/L' }));
    expect(screen.getByRole('button', { name: /Ativar laboratório/i })).toBeDefined();
    await new Promise(r => setTimeout(r, 30));
    const historyCalls = mockSend.mock.calls.filter(c => (c[0] as any)?.ticks_history);
    expect(historyCalls).toHaveLength(0);
    expect(mockOn.mock.calls.filter(c => c[0] === 'deriv.tick').length).toBeLessThanOrEqual(1); // só o do bot clássico
  });

  it('voltar para Clássico esconde o laboratório sem desmontar o clássico', () => {
    render(<BearBotUltra />);
    fireEvent.click(screen.getByRole('tab', { name: 'Laboratório W/L' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Clássico' }));
    expect(screen.queryByRole('button', { name: /Ativar laboratório/i })).toBeNull();
    expect(screen.getByText(/PÓS-LOSS/i)).toBeDefined();
  });
});

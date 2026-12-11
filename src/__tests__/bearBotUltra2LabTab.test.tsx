// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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

// Fase 4 do módulo próprio: o laboratório saiu do Ultra 2 e mora em /laboratorio-wl.
describe('Ultra 2 sem a aba do Laboratório W/L', () => {
  it('não tem abas nem painel do laboratório; o clássico continua na tela', () => {
    render(<BearBotUltra />);
    expect(screen.queryByRole('tab', { name: 'Laboratório W/L' })).toBeNull();
    expect(screen.queryByRole('tablist', { name: 'Módulos do Bear Bot' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Ativar laboratório/i })).toBeNull();
    expect(screen.getByText(/PÓS-LOSS/i)).toBeDefined();
  });

  it('mostra um aviso com link para a página própria do laboratório', () => {
    render(<BearBotUltra />);
    const link = screen.getByRole('link', { name: /Laboratório W\/L/i });
    expect(link.getAttribute('href')).toBe('/laboratorio-wl');
  });

  it('não dispara nenhuma requisição do laboratório', async () => {
    render(<BearBotUltra />);
    await new Promise(r => setTimeout(r, 30));
    expect(mockSend.mock.calls.filter(c => (c[0] as any)?.ticks_history)).toHaveLength(0);
    expect(mockOn.mock.calls.filter(c => c[0] === 'deriv.tick').length).toBeLessThanOrEqual(1); // só o do bot clássico
  });
});

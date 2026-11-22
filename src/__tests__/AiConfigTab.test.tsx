// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import React from 'react';
import AiConfigTab, { NORMAL_MODE_BADGE } from '../app/(withSidebar)/bear-bot-ultra-2/components/AiConfigTab';
import BearBotUltra from '../app/(withSidebar)/bear-bot-ultra-2/bearBotUltra2';
import { BearBot2AiConfigSchema, type BearBot2AiConfig } from '../app/services/ai/shared/aiConfig.schema';
import { DEFAULT_CONFIG, DEFAULT_BOT_STATE } from '../app/services/bearbot2.types';

vi.mock('react-toastify', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

// A página real só é renderizada no teste de visibilidade da aba: o hook do robô
// é trocado por um stub (sem DerivService/WS).
vi.mock('../app/hooks/useBearBot2', () => {
  const engine = { onAutoTrade: () => () => {}, getAiSnapshot: () => null };
  const aiBridge = { engine, onSettlement: () => () => {}, setAiMetaProvider: () => {} };
  return {
    useBearBot: () => ({
      state: DEFAULT_BOT_STATE,
      config: DEFAULT_CONFIG,
      updateConfig: () => {}, executeTrade: () => {}, startBot: () => {}, stopBot: () => {},
      abortOp: () => {}, resetStats: () => {}, manualFire: () => {}, exportCSV: () => {},
      isConnected: false, accountInfo: null, switchAccount: async () => {},
      getDynamicDifferDigit: () => ({ digit: 0, score: 50, scores: {}, breakdown: {} }),
      aiBridge,
    }),
  };
});

const cfg = (over: Partial<BearBot2AiConfig> = {}): BearBot2AiConfig => BearBot2AiConfigSchema.parse(over);

type Route = { status: number; body: unknown };
type Handler = (url: string, init: any) => Route;

const res = ({ status, body }: Route) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

let fetchMock: ReturnType<typeof vi.fn>;
let routes: Record<string, Handler>;

const call = (method: string, prefix: string) =>
  fetchMock.mock.calls.filter(([u, i]) => (i?.method ?? 'GET') === method && String(u).startsWith(prefix));

beforeEach(() => {
  routes = {
    'GET /api/ai/credentials': () => ({ status: 200, body: { byokAvailable: true, credentials: [{ provider: 'typesafe', hasKey: false, last4: null }, { provider: 'gemini', hasKey: false, last4: null }] } }),
    'GET /api/ai/credits/balance': () => ({ status: 200, body: { credits: 1250, balanceMilli: '1250000', blocked: false } }),
    'GET /api/ai/settings': () => ({ status: 200, body: { config: cfg(), activeUnlocked: false } }),
  };
  fetchMock = vi.fn(async (url: string, init: any = {}) => {
    const path = String(url).split('?')[0];
    const key = `${init.method ?? 'GET'} ${path}`;
    const h = routes[key];
    if (!h) return res({ status: 500, body: { error: `no route ${key}` } });
    return res(h(String(url), init));
  });
  vi.stubGlobal('fetch', fetchMock);
  const store: Record<string, string> = { access_token: 'jwt' };
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => { store[k] = v; },
    removeItem: (k: string) => { delete store[k]; },
    clear: () => {},
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const renderTab = (settings: { config: BearBot2AiConfig; activeUnlocked: boolean }, extra: Partial<React.ComponentProps<typeof AiConfigTab>> = {}) => {
  const onSettingsSaved = vi.fn();
  render(<AiConfigTab settings={settings} onSettingsSaved={onSettingsSaved} {...extra} />);
  return { onSettingsSaved };
};

describe('Aba "Configuração da IA" — visibilidade', () => {
  it('sem o Module bear-bot-ai a aba não aparece e nenhuma rota de IA é chamada', async () => {
    render(<BearBotUltra hasAiModule={false} />);
    await act(async () => {});
    expect(screen.queryByRole('tab', { name: 'Configuração da IA' })).toBeNull();
    expect(fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/ai'))).toHaveLength(0);
  });

  it('com o Module a aba aparece; em modo normal só o GET de settings é feito', async () => {
    render(<BearBotUltra hasAiModule />);
    await waitFor(() => expect(call('GET', '/api/ai/settings')).toHaveLength(1));
    const tab = screen.getByRole('tab', { name: 'Configuração da IA' });
    fireEvent.click(tab);
    expect(await screen.findByText(NORMAL_MODE_BADGE)).toBeInTheDocument();
    await act(async () => {});
    const aiCalls = fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/ai'));
    expect(aiCalls).toHaveLength(1);
  });
});

describe('AiConfigTab', () => {
  it('modo Normal recolhe os blocos e mostra o selo exato', async () => {
    renderTab({ config: cfg({ mode: 'normal' }), activeUnlocked: false });
    expect(screen.getByText('IA Desativada — Operando 100% no motor local')).toBeInTheDocument();
    expect(screen.queryByText('Fonte de Acesso e Faturamento')).toBeNull();
    expect(screen.queryByLabelText(/Confiança Mínima para Comprar/)).toBeNull();
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('em Shadow mostra os blocos 1, 2, 3, 5 e 6 (4 como Fase 3)', async () => {
    renderTab({ config: cfg({ mode: 'shadow' }), activeUnlocked: false });
    expect(screen.queryByText(NORMAL_MODE_BADGE)).toBeNull();
    for (const t of ['Modo Geral e Motores', 'Fonte de Acesso e Faturamento', 'Execução em Tempo Real (Jev)',
      'Análise, Relatórios e Calibração (LLM)', 'Proteção, Latência e Controle de Custos', 'Telemetria, Saldo e Consumo']) {
      expect(screen.getByText(t)).toBeInTheDocument();
    }
    expect(screen.getByText(/Disponível na Fase 3/)).toBeInTheDocument();
    const slider = screen.getByLabelText(/Confiança Mínima para Comprar/) as HTMLInputElement;
    expect(slider.min).toBe('0.5');
    expect(slider.max).toBe('0.95');
    expect(slider.step).toBe('0.05');
    const timeout = screen.getByLabelText(/Timeout Máximo do Jev/) as HTMLInputElement;
    expect(timeout.min).toBe('200');
    expect(timeout.max).toBe('1000');
    await act(async () => {});
  });

  it('IA Ativa fica desabilitada enquanto activeUnlocked = false, com a explicação da elegibilidade', async () => {
    renderTab({ config: cfg({ mode: 'normal' }), activeUnlocked: false });
    const active = screen.getByRole('button', { name: 'IA Ativa' });
    expect(active).toBeDisabled();
    expect(active.getAttribute('title')).toMatch(/300 decisões/);
    expect(screen.getByText(/Liberado após ≥ 300 decisões Shadow/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'IA Shadow (Simulação)' })).not.toBeDisabled();
  });

  it('IA Ativa habilitada quando activeUnlocked = true', () => {
    renderTab({ config: cfg({ mode: 'normal' }), activeUnlocked: true });
    expect(screen.getByRole('button', { name: 'IA Ativa' })).not.toBeDisabled();
  });

  it('BYOK: salva a chave uma vez e depois mostra só ••••last4, nunca a chave', async () => {
    routes['POST /api/ai/credentials'] = () => ({ status: 200, body: { provider: 'typesafe', hasKey: true, last4: '1234' } });
    renderTab({ config: cfg({ mode: 'shadow', accessSource: 'own_api_key' }), activeUnlocked: false });
    const input = await screen.findByLabelText('Chave API Jev') as HTMLInputElement;
    expect(input.type).toBe('password');
    fireEvent.change(input, { target: { value: 'sk-segredo-1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar chave' }));
    expect(await screen.findByText('••••1234')).toBeInTheDocument();
    const posts = call('POST', '/api/ai/credentials');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body)).toEqual({ provider: 'typesafe', apiKey: 'sk-segredo-1234' });
    expect(screen.queryByLabelText('Chave API Jev')).toBeNull();
    expect(screen.queryByDisplayValue('sk-segredo-1234')).toBeNull();
    expect(document.body.textContent).not.toContain('sk-segredo-1234');
  });

  it('BYOK: chave existente mostra ••••last4; Testar e Remover chamam as rotas', async () => {
    routes['GET /api/ai/credentials'] = () => ({ status: 200, body: { byokAvailable: true, credentials: [{ provider: 'typesafe', hasKey: true, last4: '9f2a' }] } });
    routes['POST /api/ai/credentials/test'] = () => ({ status: 200, body: { ok: true, latencyMs: 180 } });
    routes['DELETE /api/ai/credentials'] = () => ({ status: 200, body: { provider: 'typesafe', hasKey: false, last4: null } });
    renderTab({ config: cfg({ mode: 'shadow', accessSource: 'own_api_key' }), activeUnlocked: false });
    expect(await screen.findByText('••••9f2a')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Testar Conexão' }));
    expect(await screen.findByText('Conexão OK (180 ms)')).toBeInTheDocument();
    expect(JSON.parse(call('POST', '/api/ai/credentials/test')[0][1].body)).toEqual({ provider: 'typesafe' });

    fireEvent.click(screen.getByRole('button', { name: 'Remover' }));
    expect(await screen.findByLabelText('Chave API Jev')).toBeInTheDocument();
    expect(call('DELETE', '/api/ai/credentials')[0][0]).toBe('/api/ai/credentials?provider=typesafe');
    expect(screen.queryByText('••••9f2a')).toBeNull();
  });

  it('BYOK: teste com chave inválida mostra o erro', async () => {
    routes['GET /api/ai/credentials'] = () => ({ status: 200, body: { byokAvailable: true, credentials: [{ provider: 'typesafe', hasKey: true, last4: '9f2a' }] } });
    routes['POST /api/ai/credentials/test'] = () => ({ status: 200, body: { ok: false, error: 'invalid_key' } });
    renderTab({ config: cfg({ mode: 'shadow', accessSource: 'own_api_key' }), activeUnlocked: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Testar Conexão' }));
    // mensagem do teste + selo de status das credenciais
    await waitFor(() => expect(screen.getAllByText('Chave Inválida')).toHaveLength(2));
  });

  it('exibe o saldo em créditos e o consumo da sessão', async () => {
    routes['GET /api/ai/credits/balance'] = (url) => ({
      status: 200,
      body: url.includes('sessionId=s-1')
        ? { credits: 1250, balanceMilli: '1250000', blocked: false, session: { jevCalls: 12, llmCalls: 0, spentMilli: '12000' } }
        : { credits: 1250, balanceMilli: '1250000', blocked: false },
    });
    renderTab({ config: cfg({ mode: 'shadow' }), activeUnlocked: false }, { sessionId: 's-1' });
    expect(await screen.findByText('1.250 créditos')).toBeInTheDocument();
    expect(screen.getByText('12 chamadas Jev · 0 LLM · 12 créditos gastos')).toBeInTheDocument();
  });

  it('salvar chama PUT /api/ai/settings com a config editada', async () => {
    routes['PUT /api/ai/settings'] = (_u, init) => ({ status: 200, body: { config: JSON.parse(init.body), activeUnlocked: false } });
    const { onSettingsSaved } = renderTab({ config: cfg({ mode: 'normal' }), activeUnlocked: false });
    fireEvent.click(screen.getByRole('button', { name: 'IA Shadow (Simulação)' }));
    fireEvent.change(screen.getByLabelText(/Confiança Mínima para Comprar/), { target: { value: '0.8' } });
    fireEvent.change(screen.getByLabelText('Risco Máximo Aceito'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }));
    await waitFor(() => expect(call('PUT', '/api/ai/settings')).toHaveLength(1));
    const body = JSON.parse(call('PUT', '/api/ai/settings')[0][1].body);
    expect(body.mode).toBe('shadow');
    expect(body.minApprovalProbability).toBe(0.8);
    expect(body.maxRiskScore).toBe(3);
    expect(body.jevModelVersion).toBe('jev-1.14.0');
    await waitFor(() => expect(onSettingsSaved).toHaveBeenCalledWith({ config: body, activeUnlocked: false }));
  });

  it('400 invalid_config mostra os erros do zod junto ao formulário', async () => {
    routes['PUT /api/ai/settings'] = () => ({
      status: 400,
      body: { error: 'invalid_config', issues: [{ path: ['maxConsecutiveApiErrors'], message: 'Number must be less than or equal to 10' }] },
    });
    const { onSettingsSaved } = renderTab({ config: cfg({ mode: 'shadow' }), activeUnlocked: false });
    fireEvent.change(screen.getByLabelText(/Circuit Breaker da API/), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }));
    expect(await screen.findByText(/maxConsecutiveApiErrors: Number must be less than or equal to 10/)).toBeInTheDocument();
    expect(onSettingsSaved).not.toHaveBeenCalled();
  });

  it('403 active_not_unlocked mostra que o modo Ativo não está liberado', async () => {
    routes['PUT /api/ai/settings'] = () => ({ status: 403, body: { error: 'active_not_unlocked' } });
    renderTab({ config: cfg({ mode: 'active' }), activeUnlocked: false });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar configuração' }));
    expect(await screen.findByText(/Modo Ativo ainda não liberado/)).toBeInTheDocument();
    await act(async () => {});
  });
});

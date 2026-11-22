// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import GrantCreditsModal from '../app/(withSidebar)/users/GrantCreditsModal';

const res = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('Ação admin "Conceder créditos"', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('localStorage', { getItem: (k: string) => (k === 'access_token' ? 'admin-jwt' : null) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('POST /api/admin/ai/credits/grant com { userId, credits } e mostra o novo saldo', async () => {
    fetchMock.mockResolvedValue(res(200, { userId: 7, balanceMilli: '1500000', credits: 1500 }));
    render(<GrantCreditsModal isOpen user={{ id: 7, name: 'Ana' }} onClose={() => {}} />);
    expect(screen.getByText(/Ana/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Créditos a conceder'), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Conceder' }));
    expect(await screen.findByText('Novo saldo: 1.500 créditos')).toBeInTheDocument();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/admin/ai/credits/grant');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer admin-jwt');
    expect(JSON.parse(init.body)).toEqual({ userId: 7, credits: 500 });
  });

  it('mostra erro de quantidade inválida (400) e não chama a rota com valor acima de 1.000.000', async () => {
    render(<GrantCreditsModal isOpen user={{ id: 7, name: 'Ana' }} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Créditos a conceder'), { target: { value: '2000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Conceder' }));
    expect(await screen.findByText(/entre 1 e 1.000.000/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(res(404, { error: 'user_not_found' }));
    fireEvent.change(screen.getByLabelText('Créditos a conceder'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Conceder' }));
    expect(await screen.findByText('Usuário não encontrado')).toBeInTheDocument();
  });

  it('fechado não renderiza nada', () => {
    const { container } = render(<GrantCreditsModal isOpen={false} user={null} onClose={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
});

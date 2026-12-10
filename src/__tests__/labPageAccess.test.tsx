// @vitest-environment jsdom
// Fase 2 do módulo próprio (exec-plan 2026-12-10): rota /laboratorio-wl com o mesmo acesso do Ultra 2 (premissa M2).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import Page from '../app/(withSidebar)/laboratorio-wl/page';

const mockUseModuleAccess = vi.fn();
vi.mock('@/app/hooks/useModuleAccess', () => ({
  useModuleAccess: (moduleName: string) => mockUseModuleAccess(moduleName),
}));

vi.mock('../app/(withSidebar)/laboratorio-wl/LaboratorioWL', () => ({
  default: () => <div data-testid="lab-wl-content">Laboratório</div>,
}));

describe('página /laboratorio-wl: acesso', () => {
  beforeEach(() => vi.clearAllMocks());

  it('usa o módulo de acesso do Ultra 2', () => {
    mockUseModuleAccess.mockReturnValue({ hasAccess: true, loading: false });
    render(<Page />);
    expect(mockUseModuleAccess).toHaveBeenCalledWith('BearBotUltra2.0');
  });

  it('mostra o carregamento enquanto verifica permissões', () => {
    mockUseModuleAccess.mockReturnValue({ hasAccess: false, loading: true });
    render(<Page />);
    expect(screen.getByText('Verificando permissões...')).toBeInTheDocument();
    expect(screen.queryByTestId('lab-wl-content')).not.toBeInTheDocument();
  });

  it('nega o acesso sem permissão', () => {
    mockUseModuleAccess.mockReturnValue({ hasAccess: false, loading: false });
    render(<Page />);
    expect(screen.getByText('Acesso Negado')).toBeInTheDocument();
    expect(screen.queryByTestId('lab-wl-content')).not.toBeInTheDocument();
  });

  it('mostra o laboratório com acesso', () => {
    mockUseModuleAccess.mockReturnValue({ hasAccess: true, loading: false });
    render(<Page />);
    expect(screen.getByTestId('lab-wl-content')).toBeInTheDocument();
  });
});

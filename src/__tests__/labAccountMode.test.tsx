// @vitest-environment jsdom
// Conta (VIRTUAL/REAL) visível no laboratório e escolha entre dinheiro virtual e real no bloco Execução.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import React from 'react';

const switchAccount = vi.fn(async (_token: string) => {});
vi.mock('../app/services/DerivService', () => ({ DerivService: { getInstance: () => ({ switchAccount }) } }));

import ExecPanel from '../app/(withSidebar)/laboratorio-wl/components/ExecPanel';
import LabHeader from '../app/(withSidebar)/laboratorio-wl/components/LabHeader';
import { labAccount, switchLabAccount, type LabAccount } from '../app/hooks/useLabMarketFeed';
import { clampLabConfig } from '../app/services/patternLab/contracts';
import type { LabActions } from '../app/hooks/useBearPatternLab';
import type { ExecView } from '../app/services/patternLab/PatternLabEngine';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

const cfg = clampLabConfig({ labOn: true });
const EXEC: ExecView = { mode: 'PAPEL', pendingMode: null, exec: 'manual', galeLevel: 0, status: '', gateReason: null, pauses: [], realReady: true, revoked: null, virtualLoss: [] };
const VIRTUAL: LabAccount = { virtual: true, hasVirtual: true, hasReal: true };
const REAL: LabAccount = { virtual: false, hasVirtual: true, hasReal: true };
const button = (name: RegExp) => screen.getByRole('button', { name });

function panel(account: LabAccount | null, onSwitchAccount = vi.fn(async (_v: boolean) => {}), exec = EXEC) {
  const requestMode = vi.fn(() => ({ ok: true, applied: true }));
  const el = (a: LabAccount | null) => <ExecPanel config={cfg} updateConfig={() => {}} exec={exec} actions={{ requestMode } as unknown as LabActions} account={a} onSwitchAccount={onSwitchAccount} />;
  const r = render(el(account));
  return { requestMode, onSwitchAccount, setAccount: (a: LabAccount | null) => r.rerender(el(a)) };
}

describe('cabeçalho do laboratório', () => {
  const header = (account: LabAccount | null, mode: 'PAPEL' | 'REAL' = 'PAPEL') =>
    render(<LabHeader config={cfg} updateConfig={() => {}} status={{ phase: 'ready', storeFallback: false, pollerOn: true }} hasAccount={account !== null} account={account} mode={mode} />);

  it.each([['CONTA VIRTUAL', VIRTUAL], ['CONTA REAL', REAL]] as const)('mostra %s também em papel', (text, account) => {
    header(account);
    expect(screen.getByTestId('account-badge').textContent).toBe(text);
    expect(screen.getByText('papel · sem risco')).toBeTruthy();
  });

  it('em REAL diz se o dinheiro é virtual ou real; sem conta não há selo', () => {
    header(VIRTUAL, 'REAL');
    expect(screen.getByText('dinheiro virtual')).toBeTruthy();
    cleanup();
    header(REAL, 'REAL');
    expect(screen.getByText('dinheiro real')).toBeTruthy();
    cleanup();
    header(null);
    expect(screen.queryByTestId('account-badge')).toBeNull();
  });
});

describe('Execução: dinheiro virtual ou real', () => {
  it('conta virtual ativa: confirma com o texto certo e liga, sem trocar de conta', () => {
    const t = panel(VIRTUAL);
    fireEvent.click(button(/Operar com dinheiro virtual/));
    expect(screen.getByTestId('confirm-real').textContent).toContain('dinheiro virtual (conta demo)');
    expect(screen.getByTestId('confirm-real').textContent).not.toContain('dinheiro real');
    expect(t.requestMode).not.toHaveBeenCalled();
    fireEvent.click(button(/^Confirmar$/));
    expect(t.requestMode).toHaveBeenCalledWith('REAL');
    expect(t.onSwitchAccount).not.toHaveBeenCalled();
  });

  it('conta real ativa e escolha do virtual: troca primeiro, e só então pede a confirmação', async () => {
    const t = panel(REAL);
    fireEvent.click(button(/Operar com dinheiro virtual/));
    expect(screen.getByTestId('confirm-switch').textContent).toContain('conta REAL');
    expect(screen.queryByRole('button', { name: /^Confirmar$/ })).toBeNull();
    await act(async () => { fireEvent.click(button(/Trocar para a conta VIRTUAL/)); });
    expect(t.onSwitchAccount).toHaveBeenCalledWith(true);
    expect(t.requestMode).not.toHaveBeenCalled();
    t.setAccount(VIRTUAL);
    fireEvent.click(button(/^Confirmar$/));
    expect(t.requestMode).toHaveBeenCalledTimes(1);
  });

  it('a conta muda com a confirmação aberta: o "Confirmar" some e volta a pedir a troca', () => {
    const t = panel(VIRTUAL);
    fireEvent.click(button(/Operar com dinheiro virtual/));
    t.setAccount(REAL);
    expect(screen.queryByRole('button', { name: /^Confirmar$/ })).toBeNull();
    expect(screen.getByTestId('confirm-switch')).toBeTruthy();
    t.setAccount(null); // conta caiu
    expect(screen.queryByRole('button', { name: /^Confirmar$/ })).toBeNull();
    expect(t.requestMode).not.toHaveBeenCalled();
  });

  it('escolha do real com a conta virtual ativa também passa pela troca', () => {
    panel(VIRTUAL);
    fireEvent.click(button(/Operar no real/));
    expect(button(/Trocar para a conta REAL/)).toBeTruthy();
  });

  it('troca que falha mostra o motivo e não liga nada', async () => {
    const t = panel(REAL, vi.fn(async () => { throw new Error('Sem conexão.'); }));
    fireEvent.click(button(/Operar com dinheiro virtual/));
    await act(async () => { fireEvent.click(button(/Trocar para a conta VIRTUAL/)); });
    expect(screen.getByRole('alert').textContent).toContain('Sem conexão.');
    expect(t.requestMode).not.toHaveBeenCalled();
  });

  it('login sem conta virtual: o botão do dinheiro virtual fica desabilitado', () => {
    panel({ virtual: false, hasVirtual: false, hasReal: true });
    expect(button(/Operar com dinheiro virtual/)).toBeDisabled();
    expect(button(/Operar no real/)).not.toBeDisabled();
  });

  it('com o REAL ligado o selo diz de quem é o dinheiro', () => {
    const on = { ...EXEC, mode: 'REAL' as const };
    panel(VIRTUAL, undefined, on);
    expect(screen.getByTestId('mode-badge').textContent).toContain('REAL · dinheiro virtual');
    cleanup();
    panel(REAL, undefined, on);
    expect(screen.getByTestId('mode-badge').textContent).toContain('REAL · dinheiro real');
  });
});

describe('conta do laboratório', () => {
  const info = { activeToken: 'r', tokens: [{ token: 'd', is_virtual: true }, { token: 'r', is_virtual: false }] };
  it('lê o tipo da conta ativa e troca pelo token do tipo pedido', async () => {
    expect(labAccount(info)).toEqual(REAL);
    expect(labAccount({ ...info, activeToken: 'd' })).toEqual(VIRTUAL);
    expect(labAccount(null)).toBeNull();
    expect(labAccount({ ...info, activeToken: 'x' })).toBeNull();
    await switchLabAccount(info, true);
    expect(switchAccount).toHaveBeenCalledWith('d');
    await expect(switchLabAccount({ activeToken: 'r', tokens: [info.tokens[1]] }, true)).rejects.toThrow(/conta VIRTUAL/);
  });
});

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const saveOperationMock = vi.fn().mockResolvedValue({ ok: true });
vi.mock('../app/services/operationService', () => ({
  saveOperation: (...args: unknown[]) => saveOperationMock(...args),
}));

import { persistBotOperation, flushPendingOperations, setPageOwner, operationOwner } from '../app/services/botOperationPersistence';

const poc = {
  contract_id: 20144452219,
  transaction_ids: { buy: 40288904438 },
  account_id: 62923101,
  underlying_symbol: 'R_100',
  contract_type: 'DIGITDIFF',
  barrier: '7',
  buy_price: '0.35',
  profit: '0.03',
  payout: '0.38',
  currency: 'USD',
  entry_spot: '1234.50',
  exit_spot: '1234.52',
  purchase_time: 1763000000,
  date_expiry: 1763000002,
  shortcode: 'DIGITDIFF_R_100_0.38_1763000000_1T_7_0',
  audit_details: { all_ticks: [{ epoch: 1, tick: 1234.5 }] },
};

const account = (activeToken: string) => ({
  name: 'Fulano',
  activeToken,
  tokens: [
    { token: 'vrt', is_virtual: true },
    { token: 'real', is_virtual: false },
  ],
});

describe('persistBotOperation', () => {
  beforeEach(() => {
    saveOperationMock.mockClear();
    localStorage.clear();
    setPageOwner();
    localStorage.setItem('access_token', 'jwt-123');
  });

  it('salva a operação da conta real com os dados completos do contrato', () => {
    persistBotOperation(poc, account('real'));

    expect(saveOperationMock).toHaveBeenCalledTimes(1);
    expect(saveOperationMock).toHaveBeenCalledWith(
      expect.objectContaining({
        operationId: '20144452219',
        contractId: '20144452219',
        account: 'Fulano',
        symbol: 'R_100',
        contractType: 'DIGITDIFF',
        deposit: '0.35',
        result: '0.03',
        exitDigit: 2,
        token: 'jwt-123',
        isVirtual: false,
      })
    );
  });

  it('não salva operação da conta demo', () => {
    persistBotOperation(poc, account('vrt'));
    expect(saveOperationMock).not.toHaveBeenCalled();
  });

  it('não salva quando não sabe qual conta comprou o contrato', () => {
    persistBotOperation(poc, null);
    persistBotOperation(poc, account('token-desconhecido'));
    expect(saveOperationMock).not.toHaveBeenCalled();
  });

  it('não derruba a liquidação do robô se a gravação falhar', async () => {
    saveOperationMock.mockRejectedValueOnce(new Error('offline'));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => persistBotOperation(poc, account('real'))).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));

    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  // Dívida 50: operação cuja gravação falhou fica guardada e é reenviada.
  const jwt = (userId: number) => `h.${btoa(JSON.stringify({ userId }))}.s`;
  const queued = () => Object.keys(localStorage).filter((k) => k.startsWith('op_pending:'));
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it.each([
    ['erro de rede', () => Promise.reject(new Error('offline'))],
    ['HTTP 500', () => Promise.resolve({ ok: false, status: 500 })],
    ['token vencido', () => Promise.resolve({ ok: false, status: 404 })],
  ])('%s: guarda sem o token e reenvia depois com o token atual', async (_n, fail) => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('access_token', jwt(7));
    saveOperationMock.mockImplementationOnce(fail);
    persistBotOperation(poc, account('real'));
    await settle();
    expect(queued()).toHaveLength(1);
    expect(localStorage.getItem(queued()[0])).not.toContain(jwt(7));

    localStorage.setItem('access_token', `${jwt(7)}2`);
    await flushPendingOperations();
    expect(saveOperationMock).toHaveBeenLastCalledWith(expect.objectContaining({ operationId: '20144452219', token: `${jwt(7)}2`, isVirtual: false }));
    expect(queued()).toEqual([]);
    errSpy.mockRestore();
  });

  it('gravada, ou já registrada no servidor (400), sai da fila', async () => {
    localStorage.setItem('access_token', jwt(7));
    persistBotOperation(poc, account('real'));
    expect(queued()).toHaveLength(1); // guardada antes do envio: fechar a página não perde
    await settle();
    expect(queued()).toEqual([]);
    saveOperationMock.mockResolvedValueOnce({ ok: false, status: 400 });
    persistBotOperation(poc, account('real'));
    await settle();
    expect(queued()).toEqual([]);
  });

  it('outra aba entrou como outro usuário antes da liquidação: a operação fica guardada para quem comprou', async () => {
    localStorage.setItem('access_token', jwt(7));
    setPageOwner();
    localStorage.setItem('access_token', jwt(8)); // o localStorage é de todas as abas
    expect(operationOwner()).toBe(7);
    persistBotOperation(poc, account('real'));
    await settle();
    expect(saveOperationMock).not.toHaveBeenCalled();
    localStorage.setItem('access_token', jwt(7));
    await flushPendingOperations();
    expect(saveOperationMock).toHaveBeenCalledTimes(1);
    expect(queued()).toEqual([]);
  });

  it('o dono informado (ordem do diário do laboratório) vale mais que o da página', async () => {
    localStorage.setItem('access_token', jwt(8));
    setPageOwner();
    persistBotOperation(poc, account('real'), 7);
    await settle();
    expect(saveOperationMock).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(queued()[0])!).owner).toBe(7);
  });

  it('a operação de um usuário nunca é enviada com o login de outro', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem('access_token', jwt(7));
    saveOperationMock.mockRejectedValueOnce(new Error('offline'));
    persistBotOperation(poc, account('real'));
    await settle();
    localStorage.setItem('access_token', jwt(8));
    await flushPendingOperations();
    expect(saveOperationMock).toHaveBeenCalledTimes(1);
    expect(queued()).toHaveLength(1);
    errSpy.mockRestore();
  });

  it('não derruba a liquidação se o POC vier incompleto', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => persistBotOperation({ profit: 1 } as any, account('real'))).not.toThrow();
    errSpy.mockRestore();
  });
});

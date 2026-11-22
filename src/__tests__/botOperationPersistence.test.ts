// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const saveOperationMock = vi.fn().mockResolvedValue({ ok: true });
vi.mock('../app/services/operationService', () => ({
  saveOperation: (...args: unknown[]) => saveOperationMock(...args),
}));

import { persistBotOperation } from '../app/services/botOperationPersistence';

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
    const store: Record<string, string> = { access_token: 'jwt-123' };
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
    });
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

  it('não derruba a liquidação se o POC vier incompleto', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => persistBotOperation({ profit: 1 } as any, account('real'))).not.toThrow();
    errSpy.mockRestore();
  });
  describe('metadados de IA (ARQUITETURA_IA.md 8.3)', () => {
    const ai = {
      mode: 'shadow' as const, accessSource: 'system_credits' as const, sessionId: 's-1',
      jevModel: 'jev-1.14.0', approveEntry: 0.81, riskAboveMax: 0.12, action: 'approve' as const,
      latencyMs: 212, fallbackApplied: false,
    };

    it('com metadados, grava audit.ai junto dos ticks', () => {
      persistBotOperation(poc, account('real'), ai);
      const saved = saveOperationMock.mock.calls[0][0];
      expect(saved.audit).toEqual({ ticks: poc.audit_details.all_ticks, ai });
    });

    it('sem metadados, o audit continua sendo a lista de ticks', () => {
      persistBotOperation(poc, account('real'));
      persistBotOperation(poc, account('real'), null);
      expect(saveOperationMock.mock.calls[0][0].audit).toEqual(poc.audit_details.all_ticks);
      expect(saveOperationMock.mock.calls[1][0].audit).toEqual(poc.audit_details.all_ticks);
    });

    it('metadados não mudam a regra: conta demo continua sem gravação', () => {
      persistBotOperation(poc, account('vrt'), ai);
      expect(saveOperationMock).not.toHaveBeenCalled();
    });

    it('POC sem ticks: audit.ai é gravado com ticks vazios', () => {
      const { audit_details: _omit, ...noTicks } = poc;
      persistBotOperation(noTicks, account('real'), ai);
      expect(saveOperationMock.mock.calls[0][0].audit).toEqual({ ticks: [], ai });
    });
  });
});

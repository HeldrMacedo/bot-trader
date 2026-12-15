// Executor REAL próprio do laboratório (exec-plan 2026-12-10, módulo próprio, Tarefa 3.1).
// Implementa a RealBridge que o PatternLabEngine já conhece, sem passar pelo engine do clássico.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LabRealExecutor, REAL_TIMEOUT_MS, LATE_TTL_MS, type LabTradingPort, type SettledContract, type ExecutorDeps } from '../app/services/patternLab/realExecutor';
import type { RealEntryRequest } from '../app/services/patternLab/decision';

const META = { kind: 'padrao', origins: ['manual'] } as unknown as RealEntryRequest['meta'];
const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1, baseStake: 1, meta: META };
const ACC_A = { name: 'A', activeToken: 'a', tokens: [{ token: 'a', is_virtual: false }] };
const ACC_B = { name: 'B', activeToken: 'b', tokens: [{ token: 'b', is_virtual: false }] };

function settled(profit: number, over: Partial<SettledContract> = {}): SettledContract {
  return { profit, buyPrice: 1, entryDigit: 0, exitDigit: profit > 0 ? 7 : 0, raw: { profit }, ...over };
}

function setup(over: Partial<ExecutorDeps> = {}) {
  let buyResolve: (v: { contractId: number } | { error: string }) => void = () => {};
  let buyReject: (e: unknown) => void = () => {};
  const watchers = new Map<number, (c: SettledContract) => void>();
  const unwatched: number[] = [];
  const port: LabTradingPort = {
    buy: vi.fn(() => new Promise((res, rej) => { buyResolve = res; buyReject = rej; })) as unknown as LabTradingPort['buy'],
    watch: vi.fn((id: number, cb: (c: SettledContract) => void) => { watchers.set(id, cb); return () => { unwatched.push(id); watchers.delete(id); }; }),
  };
  const sink = { recordRealResult: vi.fn(), realAborted: vi.fn(), recordLateRealResult: vi.fn() };
  const persist = vi.fn();
  let account: typeof ACC_A | null = ACC_A;
  let lease = true;
  let lockReason: string | null = null;
  let limits = { stopWin: 20, stopLoss: 20, pnlToday: 0 };
  const ex = new LabRealExecutor({
    port, sink, persist,
    account: () => account,
    accountId: () => account?.name ?? null,
    leaseHeld: () => lease,
    lockedBy: () => lockReason,
    limits: () => limits,
    ...over,
  });
  return {
    ex, port, sink, persist, watchers, unwatched, setLease: (v: boolean) => { lease = v; },
    buyOk: async (id: number) => { buyResolve({ contractId: id }); await Promise.resolve(); await Promise.resolve(); },
    buyErr: async (msg: string) => { buyResolve({ error: msg }); await Promise.resolve(); await Promise.resolve(); },
    buyThrow: async () => { buyReject(new Error('rede')); await Promise.resolve(); await Promise.resolve(); },
    setAccount: (a: typeof ACC_A | null) => { account = a; },
    setLock: (r: string | null) => { lockReason = r; },
    setLimits: (l: typeof limits) => { limits = l; },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('LabRealExecutor — disponibilidade e porta', () => {
  it('sem conta, ou com a trava de outro módulo, o REAL não está disponível', () => {
    const t = setup();
    expect(t.ex.available()).toBeNull();
    t.setAccount(null);
    expect(t.ex.available()).toBe('Conecte uma conta para operar no real.');
    t.setAccount(ACC_A);
    t.setLock('Bot clássico operando REAL em outra aba.');
    expect(t.ex.available()).toBe('Bot clássico operando REAL em outra aba.');
    expect(t.ex.gate()).toBe('Bot clássico operando REAL em outra aba.');
  });

  it('stops do laboratório sobre o PnL REAL do dia', () => {
    const t = setup();
    t.setLimits({ stopWin: 5, stopLoss: 3, pnlToday: -3 });
    expect(t.ex.gate()).toBe('Stop Loss do REAL do laboratório atingido.');
    t.setLimits({ stopWin: 5, stopLoss: 3, pnlToday: 5 });
    expect(t.ex.gate()).toBe('Stop Win do REAL do laboratório atingido.');
    t.setLimits({ stopWin: 5, stopLoss: 3, pnlToday: 1 });
    expect(t.ex.gate()).toBeNull();
  });
});

describe('LabRealExecutor — posse exclusiva (R08)', () => {
  it('sem a posse nada é enviado, mesmo que ela caia depois da porta', () => {
    const t = setup();
    expect(t.ex.gate()).toBeNull();
    t.setLease(false);
    expect(t.ex.gate()).toBe('Aguardando a trava exclusiva do REAL.');
    expect(t.ex.fire(REQ)).toBe(false);
    expect(t.port.buy).not.toHaveBeenCalled();
  });
});

describe('LabRealExecutor — compra e liquidação', () => {
  it('compra o contrato pedido com o stake do nível e liquida pelo contract_id', async () => {
    const t = setup();
    expect(t.ex.fire({ ...REQ, galeLevel: 1, stake: 2.1, kind: 'under', barrier: 7 })).toBe(true);
    expect(t.port.buy).toHaveBeenCalledWith({ sym: 'R_100', contractType: 'DIGITUNDER', barrier: 7, stake: 2.1 });
    expect(t.ex.gate()).toBe('Operação em andamento.');
    expect(t.ex.fire(REQ)).toBe(false);
    await t.buyOk(42);
    expect(t.port.watch).toHaveBeenCalledWith(42, expect.any(Function));
    t.watchers.get(42)!(settled(0.42, { buyPrice: 2.1, entryDigit: 3, exitDigit: 2 }));
    expect(t.sink.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.42, stake: 2.1, entryDigit: 3, exitDigit: 2 });
    expect(t.unwatched).toEqual([42]);
    expect(t.ex.gate()).toBeNull();
  });

  it('loss: stake do contrato', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(7);
    t.watchers.get(7)!(settled(-1));
    expect(t.sink.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ win: false, profit: -1, stake: 1 }));
  });

  it('resultado que chega dentro do próprio watch também cancela a escuta', async () => {
    const t = setup();
    (t.port.watch as ReturnType<typeof vi.fn>).mockImplementationOnce((id: number, cb: (c: SettledContract) => void) => {
      cb(settled(0.2));
      return () => { t.unwatched.push(id); };
    });
    t.ex.fire(REQ);
    await t.buyOk(31);
    expect(t.sink.recordRealResult).toHaveBeenCalledTimes(1);
    expect(t.unwatched).toEqual([31]);
  });

  it('resultado repetido do mesmo contrato conta uma vez só', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(9);
    const cb = t.watchers.get(9)!;
    cb(settled(0.2));
    cb(settled(0.2));
    expect(t.sink.recordRealResult).toHaveBeenCalledTimes(1);
  });

  it('grava a operação com a conta da COMPRA, mesmo que a conta mude antes de liquidar', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(5);
    t.setAccount(ACC_B);
    t.watchers.get(5)!(settled(0.2));
    expect(t.persist).toHaveBeenCalledWith({ profit: 0.2 }, ACC_A);
  });

  it('erro na compra devolve a entrada sem contar nada e libera a porta', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyErr('Saldo insuficiente');
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Saldo insuficiente' });
    expect(t.sink.recordRealResult).not.toHaveBeenCalled();
    expect(t.ex.lastError).toBe('Saldo insuficiente');
    expect(t.ex.gate()).toBeNull();
  });

  it('exceção na compra também libera a porta', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyThrow();
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: expect.any(String) });
    expect(t.sink.realAborted.mock.calls[0][0].reason).not.toMatch(/object Object/);
    expect(t.ex.gate()).toBeNull();
  });
});

describe('LabRealExecutor — timeout e resultado tardio', () => {
  it('sem resultado em 30 s: aborta como tardio, espera até 10 min e contabiliza o tardio', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(11);
    vi.advanceTimersByTime(REAL_TIMEOUT_MS);
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: true });
    expect(t.ex.gate()).toBe('Aguardando o contrato anterior liquidar na Deriv.');
    expect(t.ex.fire(REQ)).toBe(false);
    t.watchers.get(11)!(settled(-1));
    expect(t.sink.recordLateRealResult).toHaveBeenCalledWith(expect.objectContaining({ win: false, profit: -1 }));
    expect(t.sink.recordRealResult).not.toHaveBeenCalled();
    expect(t.persist).toHaveBeenCalledTimes(1);
    expect(t.ex.gate()).toBeNull();
  });

  it('tardio que passa de 10 min é abandonado: para de escutar e libera a porta', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(12);
    vi.advanceTimersByTime(REAL_TIMEOUT_MS + LATE_TTL_MS);
    expect(t.unwatched).toEqual([12]);
    expect(t.ex.gate()).toBeNull();
    expect(t.sink.recordLateRealResult).not.toHaveBeenCalled();
  });

  it('compra lenta que responde depois do timeout vira espera tardia', async () => {
    const t = setup();
    t.ex.fire(REQ);
    vi.advanceTimersByTime(REAL_TIMEOUT_MS);
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: true });
    await t.buyOk(13);
    t.watchers.get(13)!(settled(0.2));
    expect(t.sink.recordLateRealResult).toHaveBeenCalledTimes(1);
    expect(t.ex.gate()).toBeNull();
  });

  it('compra lenta que falha depois do timeout só libera a porta', async () => {
    const t = setup();
    t.ex.fire(REQ);
    vi.advanceTimersByTime(REAL_TIMEOUT_MS);
    await t.buyErr('falhou');
    expect(t.sink.realAborted).toHaveBeenCalledTimes(1);
    expect(t.ex.gate()).toBeNull();
  });
});

describe('LabRealExecutor — encerramento', () => {
  // Regra 6 do CLAUDE.md: operação real liquidada é sempre gravada, mesmo com a página fechada
  // ou o laboratório desligado no meio do contrato. O engine já não existe: só grava.
  it('dispose com contrato aberto: segue ouvindo só para gravar, sem avisar o engine', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(21);
    t.ex.dispose();
    t.watchers.get(21)!(settled(0.2));
    expect(t.persist).toHaveBeenCalledWith({ profit: 0.2 }, ACC_A);
    expect(t.unwatched).toEqual([21]);
    expect(t.sink.recordRealResult).not.toHaveBeenCalled();
    expect(t.sink.recordLateRealResult).not.toHaveBeenCalled();
    expect(t.sink.realAborted).not.toHaveBeenCalled();
  });

  it('compra que responde depois do dispose é ouvida e gravada', async () => {
    const t = setup();
    t.ex.fire(REQ);
    t.ex.dispose();
    await t.buyOk(22);
    t.watchers.get(22)!(settled(-1));
    expect(t.persist).toHaveBeenCalledWith({ profit: -1 }, ACC_A);
    expect(t.sink.realAborted).not.toHaveBeenCalled();
    expect(t.sink.recordRealResult).not.toHaveBeenCalled();
  });

  it('contrato tardio no dispose também é gravado ao liquidar', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(24);
    vi.advanceTimersByTime(REAL_TIMEOUT_MS);
    t.sink.realAborted.mockClear();
    t.ex.dispose();
    t.watchers.get(24)!(settled(0.2));
    expect(t.persist).toHaveBeenCalledTimes(1);
    expect(t.sink.recordLateRealResult).not.toHaveBeenCalled();
  });

  it('depois do dispose a escuta expira em LATE_TTL_MS e nada mais é aceito', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(23);
    t.ex.dispose();
    expect(t.ex.fire(REQ)).toBe(false);
    vi.advanceTimersByTime(LATE_TTL_MS);
    expect(t.unwatched).toEqual([23]);
    expect(t.sink.realAborted).not.toHaveBeenCalled();
    expect(t.persist).not.toHaveBeenCalled();
  });

  it('resetGale e holdClassic não fazem nada (o gale é do próprio laboratório)', () => {
    const t = setup();
    expect(() => { t.ex.resetGale(); t.ex.holdClassic('x'); }).not.toThrow();
  });
});

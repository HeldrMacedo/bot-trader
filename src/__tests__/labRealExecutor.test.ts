// Executor REAL próprio do laboratório (exec-plan 2026-12-10, módulo próprio, Tarefa 3.1).
// Implementa a RealBridge que o PatternLabEngine já conhece, sem passar pelo engine do clássico.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LabRealExecutor, REAL_TIMEOUT_MS, LATE_TTL_MS, type LabTradingPort, type SettledContract, type ExecutorDeps } from '../app/services/patternLab/realExecutor';
import type { RealEntryRequest } from '../app/services/patternLab/decision';

const META = { kind: 'padrao', origins: ['manual'] } as unknown as RealEntryRequest['meta'];
const REQ: RealEntryRequest = { sym: 'R_100', key: 'over:1', pattern: 'WWWL', galeLevel: 0, kind: 'over', barrier: 1, payout: 0.2, stake: 1, baseStake: 1, meta: META };
const ACC_A = 'CR1', ACC_B = 'CR2';

function settled(profit: number, over: Partial<SettledContract> = {}): SettledContract {
  return { profit, buyPrice: 1, entryDigit: 0, exitDigit: profit > 0 ? 7 : 0, raw: { profit }, ...over };
}

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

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
  const journal = {
    open: vi.fn(async () => 'p1'), bought: vi.fn(async () => {}), failed: vi.fn(async () => {}),
    settle: vi.fn(async () => true), block: vi.fn((): string | null => null),
  };
  const recheck = vi.fn();
  let account: string | null = ACC_A;
  let lease = true;
  let lockReason: string | null = null;
  let limits = { stopWin: 20, stopLoss: 20, pnlToday: 0 };
  let block: string | null = null;
  const ex = new LabRealExecutor({
    port, sink, journal, recheck,
    accountId: () => account,
    leaseHeld: () => lease,
    lockedBy: () => lockReason,
    limits: () => limits,
    entryBlock: () => block,
    ...over,
  });
  return {
    ex, port, sink, journal, recheck, watchers, unwatched, placed: flush, setLease: (v: boolean) => { lease = v; },
    buyOk: async (id: number) => { await flush(); buyResolve({ contractId: id }); await flush(); },
    buyErr: async (msg: string) => { await flush(); buyResolve({ error: msg }); await flush(); },
    buyThrow: async () => { await flush(); buyReject(new Error('rede')); await flush(); },
    setAccount: (a: string | null) => { account = a; },
    setLock: (r: string | null) => { lockReason = r; },
    setLimits: (l: typeof limits) => { limits = l; },
    setBlock: (r: string | null) => { block = r; },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('LabRealExecutor — autorização conferida no envio', () => {
  it('padrão que perde a elegibilidade enquanto a ordem é registrada não é comprado', async () => {
    let registered!: (id: string) => void;
    const t = setup();
    t.journal.open.mockImplementationOnce(() => new Promise<string>(r => { registered = r; }));
    expect(t.ex.fire(REQ)).toBe(true);
    t.setBlock('Padrão em queda.');
    registered('p1');
    await flush();
    expect(t.port.buy).not.toHaveBeenCalled();
    expect(t.journal.failed).toHaveBeenCalledWith('p1');
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Padrão em queda.' });
  });

  it('stop atingido enquanto a ordem é registrada: a compra não sai', async () => {
    let registered!: (id: string) => void;
    const t = setup();
    t.setLimits({ stopWin: 20, stopLoss: 20, pnlToday: -10 });
    t.journal.open.mockImplementationOnce(() => new Promise<string>(r => { registered = r; }));
    expect(t.ex.gate()).toBeNull();
    expect(t.ex.fire(REQ)).toBe(true);
    t.setLimits({ stopWin: 20, stopLoss: 10, pnlToday: -10 }); // o usuário baixou o stop
    registered('p1');
    await flush();
    expect(t.port.buy).not.toHaveBeenCalled();
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Stop Loss do REAL do laboratório atingido.' });
  });
});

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

describe('LabRealExecutor — compra e liquidação', () => {
  it('compra o contrato pedido com o stake do nível e liquida pelo contract_id', async () => {
    const t = setup();
    expect(t.ex.fire({ ...REQ, galeLevel: 1, stake: 2.1, kind: 'under', barrier: 7 })).toBe(true);
    await t.placed();
    expect(t.port.buy).toHaveBeenCalledWith({ sym: 'R_100', contractType: 'DIGITUNDER', barrier: 7, stake: 2.1 });
    expect(t.ex.gate()).toBe('Operação em andamento.');
    expect(t.ex.fire(REQ)).toBe(false);
    await t.buyOk(42);
    expect(t.port.watch).toHaveBeenCalledWith(42, expect.any(Function));
    t.watchers.get(42)!(settled(0.42, { buyPrice: 2.1, entryDigit: 3, exitDigit: 2 }));
    expect(t.sink.recordRealResult).toHaveBeenCalledWith({ win: true, profit: 0.42, stake: 2.1, account: 'CR1', contractId: 42, entryDigit: 3, exitDigit: 2 });
    expect(t.unwatched).toEqual([42]);
    expect(t.ex.gate()).toBeNull();
  });

  it('loss: stake do contrato', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(7);
    t.watchers.get(7)!(settled(-1));
    expect(t.sink.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ win: false, profit: -1, stake: 1, contractId: 7 }));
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
    expect(t.journal.settle).toHaveBeenCalledWith('p1', ACC_A, REQ, 5, expect.objectContaining({ profit: 0.2 }));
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
    expect(t.journal.settle).toHaveBeenCalledTimes(1);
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
    await t.placed();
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
    await t.placed();
    vi.advanceTimersByTime(REAL_TIMEOUT_MS);
    await t.buyErr('falhou');
    expect(t.sink.realAborted).toHaveBeenCalledTimes(1);
    expect(t.ex.gate()).toBeNull();
  });
});

describe('LabRealExecutor — diário e posse exclusiva', () => {
  it('prazo tardio esgotado sem resultado: pede a conferência antes de liberar a porta', async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      t.ex.fire(REQ);
      await t.buyOk(31);
      vi.advanceTimersByTime(REAL_TIMEOUT_MS);
      expect(t.recheck).not.toHaveBeenCalled();
      vi.advanceTimersByTime(LATE_TTL_MS);
      expect(t.recheck).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('a ordem é registrada antes da compra; sem registro não há compra', async () => {
    const t = setup();
    t.journal.open.mockRejectedValueOnce(new Error('Sem armazenamento durável neste navegador: REAL indisponível.'));
    t.ex.fire(REQ);
    await t.placed();
    expect(t.port.buy).not.toHaveBeenCalled();
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: expect.stringMatching(/armazenamento durável/) });
    t.ex.fire(REQ);
    expect(t.port.buy).not.toHaveBeenCalled();
    await t.placed();
    expect(t.port.buy).toHaveBeenCalledTimes(1);
  });

  it('página fechada durante o registro: a compra não sai e a ordem é retirada do diário', async () => {
    const t = setup();
    t.ex.fire(REQ);
    t.ex.dispose();
    await t.placed();
    expect(t.port.buy).not.toHaveBeenCalled();
    expect(t.journal.failed).toHaveBeenCalledWith('p1');
  });

  it.each([['conta', (t: ReturnType<typeof setup>) => t.setAccount(ACC_B)], ['posse', (t: ReturnType<typeof setup>) => t.setLease(false)]])('%s que muda durante o registro: a compra não sai', async (_n, change) => {
    const t = setup();
    t.ex.fire(REQ);
    change(t);
    await t.placed();
    expect(t.port.buy).not.toHaveBeenCalled();
    expect(t.sink.realAborted).toHaveBeenCalledWith({ late: false, reason: 'Ordem cancelada antes do envio.' });
  });

  it('sem a posse exclusiva nada é enviado, mesmo que ela caia depois da porta', () => {
    const t = setup();
    t.setLease(false);
    expect(t.ex.gate()).toBe('Aguardando a trava exclusiva do REAL.');
    expect(t.ex.fire(REQ)).toBe(false);
  });

  it('contrato anterior sem conferência segura a porta', () => {
    const t = setup();
    t.journal.block.mockReturnValue('Conferindo 1 ordem(ns) anterior(es) na Deriv antes de operar.');
    expect(t.ex.gate()).toMatch(/Conferindo 1/);
  });

  it('resultado achado pela conferência liquida a entrada uma vez só', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(70);
    const p = { id: 'p1', account: ACC_A, contractId: 70, openedAt: 0, req: REQ };
    expect(await t.ex.claim(p, 70, settled(-1))).toBe(true);
    expect(t.ex.claim(p, 70, settled(-1))).toBeNull();
    expect(t.sink.recordRealResult).toHaveBeenCalledTimes(1);
    expect(t.ex.claim({ ...p, id: 'outra' }, 71, settled(-1))).toBeNull();
  });

  it('a conferência não troca o contrato que a compra já informou', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.buyOk(555);
    expect(await t.ex.claim({ id: 'p1', account: ACC_A, contractId: null, openedAt: 0, req: REQ }, 444, settled(0.2))).toBe(false);
    expect(t.sink.recordRealResult).not.toHaveBeenCalled();
    t.watchers.get(555)!(settled(-1));
    expect(t.sink.recordRealResult).toHaveBeenCalledWith(expect.objectContaining({ contractId: 555, profit: -1 }));
  });

  it('falha ao gravar a liquidação: avisa a conferência e pede outra', async () => {
    const t = setup();
    t.journal.settle.mockRejectedValue(new Error('cota'));
    t.ex.fire(REQ);
    await t.buyOk(70);
    expect(await t.ex.claim({ id: 'p1', account: ACC_A, contractId: 70, openedAt: 0, req: REQ }, 70, settled(-1))).toBe(false);
    expect(t.recheck).toHaveBeenCalled();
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
    expect(t.journal.settle).toHaveBeenCalledWith('p1', ACC_A, REQ, 21, expect.objectContaining({ profit: 0.2 }));
    expect(t.unwatched).toEqual([21]);
    expect(t.sink.recordRealResult).not.toHaveBeenCalled();
    expect(t.sink.recordLateRealResult).not.toHaveBeenCalled();
    expect(t.sink.realAborted).not.toHaveBeenCalled();
  });

  it('compra que responde depois do dispose é ouvida e gravada', async () => {
    const t = setup();
    t.ex.fire(REQ);
    await t.placed();
    t.ex.dispose();
    await t.buyOk(22);
    t.watchers.get(22)!(settled(-1));
    expect(t.journal.settle).toHaveBeenCalledWith('p1', ACC_A, REQ, 22, expect.objectContaining({ profit: -1 }));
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
    expect(t.journal.settle).toHaveBeenCalledTimes(1);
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
    expect(t.journal.settle).not.toHaveBeenCalled();
  });
});

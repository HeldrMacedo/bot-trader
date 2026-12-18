import { stopLossRoom, type ExternalResult, type RealEntryRequest } from './decision';
import type { RealBridge } from './PatternLabEngine';
import { DERIV_CONTRACT_TYPE } from './contracts';
import type { RealJournal } from './realJournal';
import type { PendingReal } from './realTradeStore';

/**
 * Executor REAL próprio do laboratório (exec-plan 2026-12-10, módulo próprio, Tarefa 3.1).
 *
 * Implementa a `RealBridge` do `PatternLabEngine` e compra direto na Deriv (pela porta injetada); o bot
 * clássico não participa. O laboratório decide o quê e quando; aqui só se compra, se espera o resultado
 * e se devolve ao engine. Stake e gale vêm do pedido (`req.stake`, calculado com os parâmetros do
 * laboratório); stops são os do laboratório sobre o PnL REAL do dia.
 *
 * Regras:
 * - uma ordem por vez; contrato que passou do timeout bloqueia outra ordem até liquidar ou expirar;
 * - só o contrato comprado por este `fire` liquida esta entrada (casamento pelo `contract_id`);
 * - sem resultado em REAL_TIMEOUT_MS a entrada é abortada como tardia e o contrato segue sendo
 *   ouvido por até LATE_TTL_MS; se liquidar, vai como resultado tardio;
 * - a operação é gravada com a conta da COMPRA, não com a conta ativa na hora da liquidação.
 *
 * Sem React, sem `window`: camada pura.
 */

export const REAL_TIMEOUT_MS = 30_000;

/** Texto de um erro de compra: `Error`, o objeto `error` da Deriv (`{ code, message }`) ou outro valor. */
export function errorText(err: unknown): string {
  const msg = (err as { message?: unknown } | null)?.message ?? (err as { error?: { message?: unknown } } | null)?.error?.message;
  return typeof msg === 'string' && msg ? msg : 'Falha na Deriv ao comprar.';
}

export const LATE_TTL_MS = 10 * 60_000;

export interface SettledContract {
  profit: number;
  /** Preço pago (stake real); null = usar o stake pedido. */
  buyPrice: number | null;
  entryDigit: number | null;
  exitDigit: number | null;
  /** POC cru, para gravar a operação. */
  raw: unknown;
}

export interface LabTradingPort {
  /** Compra o contrato de dígito de 1 tick; resolve com o contract_id ou com o erro da Deriv. */
  buy(p: { sym: string; contractType: 'DIGITOVER' | 'DIGITUNDER' | 'DIGITDIFF'; barrier: number; stake: number }): Promise<{ contractId: number } | { error: string }>;
  /** Ouve o contrato e chama `onSettled` quando ele termina. Devolve o cancelamento. */
  watch(contractId: number, onSettled: (c: SettledContract) => void): () => void;
}

/** O que o executor devolve ao engine (as ações do hook do laboratório). */
export interface ExecutorSink {
  recordRealResult(res: Omit<ExternalResult, 'now'>): void;
  realAborted(opts?: { late?: boolean; reason?: string }): void;
  recordLateRealResult(res: Omit<ExternalResult, 'now'>): void;
}

export interface ExecutorDeps {
  port: LabTradingPort;
  sink: ExecutorSink;
  /** Registro durável: a ordem entra nele antes da compra e só sai liquidada ou desmentida pela Deriv. */
  journal: Pick<RealJournal, 'open' | 'bought' | 'failed' | 'settle' | 'block'>;
  /** Um contrato ficou sem resultado no prazo, ou a liquidação não foi gravada: fecha a porta até a Deriv ser consultada. */
  recheck(): void;
  /** Id estável (`acct`) da conta da tela, só se o canal de trading aberto for dela; senão null. */
  accountId(): string | null;
  /** Motivo de outro módulo estar operando REAL (trava entre módulos); null = livre. */
  lockedBy(): string | null;
  /** Posse exclusiva do REAL confirmada pelo navegador, conferida a cada ordem (R08). */
  leaseHeld(): boolean;
  /** Stops do laboratório e PnL REAL do dia; `pnlForWin` quando o stop win olha outro valor (lucro de linha antiga sem conta). */
  limits(): { stopWin: number; stopLoss: number; pnlToday: number; pnlForWin?: number } | null;
  /** Por que o engine não autoriza mais a ordem em andamento (padrão, conta); null = autorizada. */
  entryBlock(): string | null;
}

interface Entry {
  req: RealEntryRequest;
  /** Conta da compra. */
  account: string;
  /** Id no diário; null enquanto a ordem não foi registrada. */
  id: string | null;
  contractId: number | null;
  /** detached = página/laboratório fechado com o contrato vivo: só grava ao liquidar. */
  phase: 'open' | 'late' | 'detached' | 'done';
  unwatch: (() => void) | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export class LabRealExecutor implements RealBridge {
  private open: Entry | null = null;
  private late: Entry | null = null;
  private disposed = false;
  /** Último erro de compra devolvido pela Deriv (para a tela). */
  lastError: string | null = null;

  constructor(private deps: ExecutorDeps) {}

  available(): string | null {
    if (!this.deps.accountId()) return 'Conecte uma conta para operar no real.';
    return this.deps.lockedBy();
  }

  account(): string | null { return this.deps.accountId(); }

  gate(stake = 0): string | null {
    const why = this.available();
    if (why) return why;
    if (!this.deps.leaseHeld()) return 'Aguardando a trava exclusiva do REAL.';
    const waiting = this.deps.journal.block(this.deps.accountId()!);
    if (waiting) return waiting;
    const stop = this.stopBlock(stake);
    if (stop) return stop;
    if (this.open) return 'Operação em andamento.';
    if (this.late) return 'Aguardando o contrato anterior liquidar na Deriv.';
    return null;
  }

  private stopBlock(stake: number): string | null {
    const l = this.deps.limits();
    if (!l) return 'O laboratório ainda está carregando.';
    if (l.pnlToday <= -Math.abs(l.stopLoss)) return 'Stop Loss do REAL do laboratório atingido.';
    if ((l.pnlForWin ?? l.pnlToday) >= Math.abs(l.stopWin)) return 'Stop Win do REAL do laboratório atingido.';
    return stopLossRoom(l, stake);
  }

  fire(req: RealEntryRequest): boolean {
    const account = this.deps.accountId();
    if (this.disposed || this.open || this.late || account === null || !this.deps.leaseHeld()) return false;
    const e: Entry = { req, account, id: null, contractId: null, phase: 'open', unwatch: null, timer: null };
    this.open = e;
    this.lastError = null;
    e.timer = setTimeout(() => this.onTimeout(e), REAL_TIMEOUT_MS);
    void this.place(e).then((r) => this.onBought(e, r), (err: unknown) => this.onBought(e, { error: errorText(err) }));
    return true;
  }

  /** Registra e compra. Se a página fechou, o prazo passou ou a autorização caiu durante o registro, não compra. */
  private async place(e: Entry): Promise<{ contractId: number } | { error: string }> {
    e.id = await this.deps.journal.open(e.account, e.req);
    // o registro é assíncrono: conta, posse, padrão, payout e stops podem ter mudado desde a porta
    if (e.phase !== 'open' || this.deps.accountId() !== e.account || !this.deps.leaseHeld()) return { error: 'Ordem cancelada antes do envio.' };
    const barred = this.deps.entryBlock() ?? this.stopBlock(e.req.stake);
    if (barred) return { error: barred };
    return this.deps.port.buy({ sym: e.req.sym, contractType: DERIV_CONTRACT_TYPE[e.req.kind], barrier: e.req.barrier, stake: e.req.stake });
  }

  /** A conferência com a Deriv achou o resultado de uma ordem que ainda acompanhamos (POC perdido na queda). */
  claim(p: PendingReal, contractId: number, c: SettledContract): Promise<boolean> | null {
    const e = [this.open, this.late].find(x => x?.id === p.id);
    if (!e) return null;
    if (e.contractId !== null && e.contractId !== contractId) return Promise.resolve(false); // vale o contrato que a compra informou
    e.contractId = contractId;
    return this.onSettled(e, c);
  }

  /**
   * Página desmontada ou laboratório desligado. Não avisa mais o engine, mas o contrato vivo segue
   * ouvido por até LATE_TTL_MS só para ser gravado (regra 6: operação real liquidada sempre grava).
   */
  dispose(): void {
    this.disposed = true;
    for (const e of [this.open, this.late]) if (e) this.detach(e);
    this.open = null;
    this.late = null;
  }

  private detach(e: Entry): void {
    if (e.timer) clearTimeout(e.timer);
    e.phase = 'detached';
    e.timer = setTimeout(() => this.finish(e), LATE_TTL_MS);
  }

  private onBought(e: Entry, r: { contractId: number } | { error: string }): void {
    if (e.phase === 'done') return;
    if ('error' in r) {
      if (e.id) this.deps.journal.failed(e.id).catch(() => { /* a conferência descarta depois */ });
      if (e.phase === 'detached') { this.finish(e); return; }
      this.lastError = r.error;
      const wasOpen = e.phase === 'open';
      this.finish(e);
      if (wasOpen) { this.open = null; this.deps.sink.realAborted({ late: false, reason: r.error }); } else this.late = null;
      return;
    }
    e.contractId = r.contractId;
    this.deps.journal.bought(e.id!, r.contractId).catch(() => { /* a conferência acha pelo profit_table */ });
    const unwatch = this.deps.port.watch(r.contractId, (c) => { void this.onSettled(e, c); });
    // o resultado pode chegar dentro do próprio watch (POC já terminal): aí a escuta já não serve
    if ((e.phase as Entry['phase']) === 'done') unwatch(); else e.unwatch = unwatch;
  }

  private onTimeout(e: Entry): void {
    if (this.disposed || e.phase !== 'open') return;
    e.phase = 'late';
    this.open = null;
    this.late = e;
    e.timer = setTimeout(() => {
      if (e.phase !== 'late') return;
      this.finish(e);
      if (this.late === e) this.late = null;
      this.deps.recheck();
    }, LATE_TTL_MS);
    this.deps.sink.realAborted({ late: true });
  }

  /** Resolve true quando a liquidação está gravada. */
  private onSettled(e: Entry, c: SettledContract): Promise<boolean> {
    if (e.phase === 'done') return Promise.resolve(false);
    const phase = e.phase;
    this.finish(e);
    // falha ao gravar deixa a ordem no diário: a porta fecha e a próxima conferência grava
    const saved = this.deps.journal.settle(e.id!, e.account, e.req, e.contractId!, c).then(() => true, () => { this.deps.recheck(); return false; });
    if (phase === 'detached') return saved;
    const wasLate = phase === 'late';
    const stake = c.buyPrice !== null && c.buyPrice > 0 ? c.buyPrice : e.req.stake;
    const win = c.profit > 0;
    const res = {
      win, profit: c.profit, stake, account: e.account, contractId: e.contractId!,
      entryDigit: c.entryDigit, exitDigit: c.exitDigit,
    };
    if (wasLate) {
      if (this.late === e) this.late = null;
      this.deps.sink.recordLateRealResult(res);
    } else {
      if (this.open === e) this.open = null;
      this.deps.sink.recordRealResult(res);
    }
    return saved;
  }

  private finish(e: Entry): void {
    e.phase = 'done';
    if (e.timer) clearTimeout(e.timer);
    e.timer = null;
    e.unwatch?.();
    e.unwatch = null;
  }
}

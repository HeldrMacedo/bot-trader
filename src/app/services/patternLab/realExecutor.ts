import type { ExternalResult, RealEntryRequest } from './decision';
import type { RealBridge } from './PatternLabEngine';

/**
 * Executor REAL próprio do laboratório (exec-plan 2026-12-10, módulo próprio, Tarefa 3.1).
 *
 * Implementa a `RealBridge` que o `PatternLabEngine` já usa, mas compra direto na Deriv (pela porta
 * injetada) em vez de pedir ao engine do bot clássico. O laboratório decide o quê e quando; aqui só
 * se compra, se espera o resultado e se devolve ao engine. Stake e gale vêm do pedido (`req.stake`,
 * calculado com os parâmetros do laboratório); stops são os do laboratório sobre o PnL REAL do dia.
 *
 * Regras portadas da ponte com o clássico (`useLabExecution`):
 * - uma ordem por vez; contrato que passou do timeout bloqueia outra ordem até liquidar ou expirar;
 * - só o contrato comprado por este `fire` liquida esta entrada (casamento pelo `contract_id`);
 * - sem resultado em REAL_TIMEOUT_MS a entrada é abortada como tardia e o contrato segue sendo
 *   ouvido por até LATE_TTL_MS; se liquidar, vai como resultado tardio;
 * - a operação é gravada com a conta da COMPRA, não com a conta ativa na hora da liquidação.
 *
 * Sem React, sem `window`: camada pura.
 */

export const REAL_TIMEOUT_MS = 30_000;
export const LATE_TTL_MS = 10 * 60_000;

export interface SettledContract {
  profit: number;
  /** Preço pago (stake real); null = usar o stake pedido. */
  buyPrice: number | null;
  entryDigit: number | null;
  exitDigit: number;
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
  realAborted(opts?: { late?: boolean }): void;
  recordLateRealResult(res: Omit<ExternalResult, 'now'>): void;
}

export interface ExecutorDeps {
  port: LabTradingPort;
  sink: ExecutorSink;
  /** Grava a operação real liquidada (na página: `persistBotOperation`). Nunca deve lançar. */
  persist(raw: unknown, account: unknown): void;
  /** Conta ativa agora; null = sem conta. */
  account(): unknown | null;
  /** Motivo de outro módulo estar operando REAL (trava entre módulos); null = livre. */
  lockedBy(): string | null;
  /** Stops do laboratório e PnL REAL do dia. */
  limits(): { stopWin: number; stopLoss: number; pnlToday: number };
}

const CONTRACT_TYPE = { over: 'DIGITOVER', under: 'DIGITUNDER', differ: 'DIGITDIFF' } as const;

interface Entry {
  req: RealEntryRequest;
  account: unknown;
  contractId: number | null;
  phase: 'open' | 'late' | 'done';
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
    if (!this.deps.account()) return 'Conecte uma conta para operar no real.';
    return this.deps.lockedBy();
  }

  gate(): string | null {
    const why = this.available();
    if (why) return why;
    const l = this.deps.limits();
    if (l.pnlToday <= -Math.abs(l.stopLoss)) return 'Stop Loss do REAL do laboratório atingido.';
    if (l.pnlToday >= Math.abs(l.stopWin)) return 'Stop Win do REAL do laboratório atingido.';
    if (this.open) return 'Operação em andamento.';
    if (this.late) return 'Aguardando o contrato anterior liquidar na Deriv.';
    return null;
  }

  fire(req: RealEntryRequest): boolean {
    if (this.disposed || this.open || this.late) return false;
    const e: Entry = { req, account: this.deps.account(), contractId: null, phase: 'open', unwatch: null, timer: null };
    this.open = e;
    this.lastError = null;
    e.timer = setTimeout(() => this.onTimeout(e), REAL_TIMEOUT_MS);
    this.deps.port.buy({ sym: req.sym, contractType: CONTRACT_TYPE[req.kind], barrier: req.barrier, stake: req.stake })
      .then((r) => this.onBought(e, r), (err: unknown) => this.onBought(e, { error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  resetGale(): void { /* o gale é do próprio laboratório (operador do engine) */ }

  holdClassic(_reason: string | null): void { /* a trava entre módulos é feita pelo hook (tradingLock) */ }

  /** Para de ouvir e cancela os prazos (página desmontada). Não avisa o engine. */
  dispose(): void {
    this.disposed = true;
    for (const e of [this.open, this.late]) if (e) this.finish(e);
    this.open = null;
    this.late = null;
  }

  private onBought(e: Entry, r: { contractId: number } | { error: string }): void {
    if (this.disposed || e.phase === 'done') return;
    if ('error' in r) {
      this.lastError = r.error;
      const wasOpen = e.phase === 'open';
      this.finish(e);
      if (wasOpen) { this.open = null; this.deps.sink.realAborted({ late: false }); } else this.late = null;
      return;
    }
    e.contractId = r.contractId;
    const unwatch = this.deps.port.watch(r.contractId, (c) => this.onSettled(e, c));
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
    }, LATE_TTL_MS);
    this.deps.sink.realAborted({ late: true });
  }

  private onSettled(e: Entry, c: SettledContract): void {
    if (this.disposed || e.phase === 'done') return;
    const wasLate = e.phase === 'late';
    this.finish(e);
    this.deps.persist(c.raw, e.account);
    const stake = c.buyPrice !== null && c.buyPrice > 0 ? c.buyPrice : e.req.stake;
    const win = c.profit > 0;
    const res = {
      win, profit: c.profit, stake,
      payout: win && stake > 0 ? +(c.profit / stake).toFixed(4) : null,
      entryDigit: c.entryDigit, exitDigit: c.exitDigit,
    };
    if (wasLate) {
      if (this.late === e) this.late = null;
      this.deps.sink.recordLateRealResult(res);
    } else {
      if (this.open === e) this.open = null;
      this.deps.sink.recordRealResult(res);
    }
  }

  private finish(e: Entry): void {
    e.phase = 'done';
    if (e.timer) clearTimeout(e.timer);
    e.timer = null;
    e.unwatch?.();
    e.unwatch = null;
  }
}

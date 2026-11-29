import { outcomeOf, toDerivContract, validateContract } from './contracts';
import type { PaperLedger } from './ledger';
import { normalizePattern, validatePattern } from './patternMath';
import type { LabTradeMeta, LabTradeRecord } from './types';

/**
 * Operador de papel do laboratório (manual): uma operação por vez, saldo próprio (D4, D14).
 * Mantém o ciclo de gale pelas regras do cliente: o gale espera o padrão se formar de novo (D1)
 * e a nova ocorrência não pode se sobrepor ao tick da entrada anterior (D2).
 * Lógica pura: sem React, WebSocket nem relógio (tudo chega por `OperatorTickCtx`).
 */

export interface OperatorSelection { sym: string; key: string; pattern: string }

export interface OperatorParams {
  stake: number;
  galeMult: number;
  maxGales: number;
  stopWin: number;
  stopLoss: number;
}

export interface OperatorTickCtx {
  /** Lucro por $1 deste contrato agora; null = indisponível (não entra). */
  payout: number | null;
  params: OperatorParams;
  /** ISO do instante do tick. */
  now: string;
  /** Contador monotônico de ticks do sym. */
  seq: number;
  /** Metadados do item 18; chamado só quando uma entrada é liquidada. */
  metaFor(sel: OperatorSelection): LabTradeMeta;
}

export type OperatorPhase = 'idle' | 'waiting' | 'pending' | 'stopped';

interface Pending {
  stake: number;
  baseStake: number;
  galeLevel: number;
  payout: number;
  entryDigit: number;
  meta: LabTradeMeta;
}

const MIN_PATTERN = 4;
const MAX_PATTERN = 8;

export class PaperOperator {
  selection: OperatorSelection | null = null;
  galeLevel = 0;
  curStake = 0;
  busts = 0;
  skippedNoPayout = 0;
  stopReason: string | null = null;

  private pending: Pending | null = null;
  /** Últimos resultados (W/L) do contrato selecionado. */
  private results: boolean[] = [];
  /** Ticks depois do tick de liquidação da última entrada. */
  private sinceEntry = Infinity;
  /** Parâmetros congelados no início do ciclo: mudar a config no meio do gale não muda o ciclo. */
  private cycle: OperatorParams | null = null;
  private entrySeqs = new Map<string, number[]>();

  constructor(private ledger: PaperLedger) {}

  phase(): OperatorPhase {
    if (!this.selection) return 'idle';
    if (this.stopReason) return 'stopped';
    if (this.pending) return 'pending';
    return 'waiting';
  }

  /** Nunca trocar volatilidade, contrato ou padrão no meio de um gale ou com entrada aberta. */
  isLocked(): boolean {
    return this.pending !== null || this.galeLevel > 0;
  }

  select(sel: OperatorSelection, recentDigits: number[]): { ok: true } | { ok: false; reason: string } {
    if (this.isLocked()) return { ok: false, reason: 'Ciclo em andamento: termine o gale antes de trocar.' };
    const pattern = normalizePattern(sel.pattern);
    const bad = validatePattern(pattern, MIN_PATTERN, MAX_PATTERN);
    if (bad) return { ok: false, reason: bad };
    const { kind, barrier } = toDerivContract(sel.key);
    const badContract = validateContract({ kind, digit: barrier });
    if (badContract || !/^(over|under|differ):\d$/.test(sel.key)) return { ok: false, reason: badContract ?? 'Contrato inválido.' };
    this.selection = { sym: sel.sym, key: sel.key, pattern };
    this.results = recentDigits.slice(-MAX_PATTERN).map(d => outcomeOf(d, sel.key));
    this.sinceEntry = Infinity;
    this.stopReason = null;
    return { ok: true };
  }

  clear(): { ok: true } | { ok: false; reason: string } {
    if (this.isLocked()) return { ok: false, reason: 'Ciclo em andamento: termine o gale antes de limpar.' };
    this.selection = null;
    this.results = [];
    return { ok: true };
  }

  /** ZERAR PAPEL: descarta ciclo, pendência e stop; mantém a seleção. */
  resetCycle(): void {
    this.pending = null;
    this.galeLevel = 0;
    this.curStake = 0;
    this.cycle = null;
    this.stopReason = null;
    this.busts = 0;
    this.skippedNoPayout = 0;
    // entrySeqs fica: a taxa do controle não zera com ZERAR PAPEL (D30).
    this.sinceEntry = Infinity;
  }

  /** Entradas do par nos últimos `n` ticks do sym (D10: base da taxa do controle). */
  entriesInLast(sym: string, key: string, seq: number, n: number): number {
    const list = this.entrySeqs.get(`${sym}|${key}`);
    if (!list) return 0;
    return list.filter(s => s > seq - n).length;
  }

  /** Processa um tick do sym. Devolve o registro quando uma entrada é liquidada. */
  onTick(sym: string, digit: number, ctx: OperatorTickCtx): LabTradeRecord | null {
    const sel = this.selection;
    if (!sel || sel.sym !== sym) return null;
    const win = outcomeOf(digit, sel.key);
    this.results.push(win);
    if (this.results.length > MAX_PATTERN) this.results.shift();

    if (this.pending) return this.settle(sel, digit, win, ctx);

    if (this.sinceEntry !== Infinity) this.sinceEntry++;
    this.tryOpen(sel, digit, ctx);
    return null;
  }

  // ── interno ──

  private settle(sel: OperatorSelection, digit: number, win: boolean, ctx: OperatorTickCtx): LabTradeRecord {
    const p = this.pending!;
    this.pending = null;
    this.sinceEntry = 0; // este tick é o tick da entrada: a próxima ocorrência tem de começar depois dele
    const profit = win ? +(p.stake * p.payout).toFixed(2) : -p.stake;
    const rec = this.ledger.add({
      t: ctx.now, mode: 'PAPEL', sym: sel.sym, key: sel.key, pattern: sel.pattern,
      galeLevel: p.galeLevel, baseStake: p.baseStake, stake: p.stake, payout: p.payout,
      entryDigit: p.entryDigit, exitDigit: digit, result: win ? 'WIN' : 'LOSS', profit, meta: p.meta,
    });
    if (win) {
      this.galeLevel = 0;
    } else if (p.galeLevel >= (this.cycle ?? ctx.params).maxGales) {
      this.busts++;
      this.galeLevel = 0;
    } else {
      this.galeLevel = p.galeLevel + 1;
    }
    if (this.galeLevel === 0) this.cycle = null;
    this.curStake = this.stakeFor(this.cycle ?? ctx.params, this.galeLevel);
    this.checkStops(ctx.params);
    return rec;
  }

  private tryOpen(sel: OperatorSelection, digit: number, ctx: OperatorTickCtx): void {
    const L = sel.pattern.length;
    if (this.stopReason) return;
    if (this.results.length < L || this.sinceEntry < L) return;
    const tail = this.results.slice(-L);
    for (let k = 0; k < L; k++) if (tail[k] !== (sel.pattern[k] === 'W')) return;

    if (this.galeLevel === 0 || !this.cycle) this.cycle = { ...ctx.params };
    const cp = this.cycle;
    const stake = this.stakeFor(cp, this.galeLevel);
    this.curStake = stake;
    if (this.checkStops(ctx.params)) return;
    if (ctx.payout === null || !Number.isFinite(ctx.payout) || ctx.payout <= 0) {
      this.skippedNoPayout++;
      return;
    }
    if (stake > this.ledger.balance) {
      this.stopReason = 'Saldo de papel insuficiente para o próximo stake.';
      this.galeLevel = 0;
      this.cycle = null;
      return;
    }
    this.pending = {
      stake, baseStake: cp.stake, galeLevel: this.galeLevel, payout: ctx.payout,
      entryDigit: digit, meta: ctx.metaFor(sel),
    };
    const pair = `${sel.sym}|${sel.key}`;
    const list = this.entrySeqs.get(pair) ?? [];
    list.push(ctx.seq);
    if (list.length > 600) list.splice(0, list.length - 600);
    this.entrySeqs.set(pair, list);
  }

  private stakeFor(params: OperatorParams, level: number): number {
    return +(params.stake * Math.pow(params.galeMult, level)).toFixed(2);
  }

  /** Stop win/loss sobre o saldo de papel. Devolve true quando parou. */
  private checkStops(params: OperatorParams): boolean {
    const pnl = this.ledger.pnl();
    if (pnl <= -Math.abs(params.stopLoss)) {
      this.stopReason = 'Stop Loss do papel atingido.';
    } else if (pnl >= Math.abs(params.stopWin)) {
      this.stopReason = 'Stop Win do papel atingido.';
    } else {
      return false;
    }
    this.galeLevel = 0;
    this.cycle = null;
    return true;
  }
}

import { outcomeOf } from './contracts';
import { PatternBook, type BookCfg, type LabPattern } from './lifecycle';
import { breakEven } from './patternMath';
import type { LabConfig } from './types';

/**
 * Validação sombra (D14, spec 5.2): a cada tick, todo padrão em CANDIDATO, EM PROVA, APROVADO ou
 * EM QUEDA do sym é avaliado em paralelo, só com ticks DEPOIS do ponto de corte. Cada disparo é
 * uma entrada Bernoulli (D7) de stake virtual $1 com o gale configurado; sem saldo e sem limite de
 * uma operação por vez. Lógica pura: tudo externo chega por `ValidatorCtx`.
 */

export interface ValidatorCtx {
  book: PatternBook;
  cfg: BookCfg & Pick<LabConfig, 'maxGales' | 'galeMult'>;
  /** Lucro por $1 deste contrato agora; null = indisponível. */
  payoutFor(key: string): number | null;
  /** Contador monotônico de ticks do sym. */
  seq: number;
  now: number;
}

interface Pending {
  /** null = disparo descartado por falta de payout (D17). */
  payout: number | null;
  level: number;
}

interface Runtime {
  cutEpoch: number;
  /** Resultados (W/L) pós-corte, no máximo os últimos 8. */
  tail: boolean[];
  sinceEntry: number;
  level: number;
  /** Parâmetros congelados no início do ciclo (D29). */
  cycle: { galeMult: number; maxGales: number } | null;
  pending: Pending | null;
}

const MAX_TAIL = 8;
const MAX_SEQS = 600;

export class ShadowValidator {
  private rt = new Map<string, Runtime>();
  private entrySeqs = new Map<string, number[]>();

  /** Descarta o estado interno (ex.: ao desligar o laboratório). */
  reset(): void {
    this.rt.clear();
    this.entrySeqs.clear();
  }

  /** Disparos do par sym × contrato nos últimos `n` ticks (base da taxa do controle, D10/D35). */
  entriesInLast(sym: string, key: string, seq: number, n: number): number {
    const list = this.entrySeqs.get(`${sym}|${key}`);
    if (!list) return 0;
    let c = 0;
    for (const s of list) if (s > seq - n && s <= seq) c++;
    return c;
  }

  onTick(sym: string, epoch: number, digit: number, ctx: ValidatorCtx): void {
    for (const p of ctx.book.validating(sym)) {
      if (epoch <= p.cutEpoch) continue; // fora da amostra: só vale o que veio DEPOIS do corte
      this.step(p, epoch, digit, ctx);
    }
  }

  // ── interno ──

  private state(p: LabPattern): Runtime {
    let r = this.rt.get(p.id);
    if (!r || r.cutEpoch !== p.cutEpoch) {
      r = { cutEpoch: p.cutEpoch, tail: [], sinceEntry: Infinity, level: 0, cycle: null, pending: null };
      this.rt.set(p.id, r);
    }
    return r;
  }

  private step(p: LabPattern, epoch: number, digit: number, ctx: ValidatorCtx): void {
    const r = this.state(p);
    const win = outcomeOf(digit, p.key);
    r.tail.push(win);
    if (r.tail.length > MAX_TAIL) r.tail.shift();

    if (r.pending) {
      this.settle(p, r, win, epoch, ctx);
      return;
    }
    if (r.sinceEntry !== Infinity) r.sinceEntry++;
    this.tryOpen(p, r, ctx);
  }

  private tryOpen(p: LabPattern, r: Runtime, ctx: ValidatorCtx): void {
    const L = p.pattern.length;
    if (r.tail.length < L || r.sinceEntry < L) return;
    const t = r.tail.slice(-L);
    for (let k = 0; k < L; k++) if (t[k] !== (p.pattern[k] === 'W')) return;

    if (r.level === 0 || !r.cycle) r.cycle = { galeMult: ctx.cfg.galeMult, maxGales: ctx.cfg.maxGales };
    const payout = ctx.payoutFor(p.key);
    const valid = payout !== null && Number.isFinite(payout) && payout > 0;
    r.pending = { payout: valid ? payout : null, level: r.level };
    if (valid) this.noteEntry(p, ctx.seq);
  }

  private settle(p: LabPattern, r: Runtime, win: boolean, epoch: number, ctx: ValidatorCtx): void {
    const pend = r.pending!;
    r.pending = null;
    r.sinceEntry = 0; // este tick é o da entrada: a próxima ocorrência começa depois dele
    if (pend.payout === null) {
      ctx.book.discard(p.id);
      return;
    }
    const cycle = r.cycle ?? { galeMult: ctx.cfg.galeMult, maxGales: ctx.cfg.maxGales };
    const stake = Math.pow(cycle.galeMult, pend.level);
    const bust = !win && pend.level >= cycle.maxGales;
    const profit = win ? +(stake * pend.payout).toFixed(4) : -stake;
    if (win || bust) { r.level = 0; r.cycle = null; } else r.level = pend.level + 1;
    ctx.book.recordEntry(p.id, { win, p0: breakEven(pend.payout)!, profit, bust }, { seq: ctx.seq, now: ctx.now, epoch }, ctx.cfg);
  }

  private noteEntry(p: LabPattern, seq: number): void {
    const pair = `${p.sym}|${p.key}`;
    const list = this.entrySeqs.get(pair) ?? [];
    list.push(seq);
    if (list.length > MAX_SEQS) list.splice(0, list.length - MAX_SEQS);
    this.entrySeqs.set(pair, list);
  }
}

import { outcomeOf } from './contracts';
import { PatternBook, type BookCfg, type LabPattern } from './lifecycle';
import { breakEven } from './patternMath';
import { formsNow } from './patternKind';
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
  /** Contratos ativos: padrão de contrato desativado fica pausado (sem entrada e sem descarte no livro). Ausente = todos. */
  activeKeys?: Set<string>;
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
  /** Dígitos crus pós-corte, no máximo os últimos 8 (padrões de dígito). */
  digits: number[];
  sinceEntry: number;
  pending: Pending | null;
}

const MAX_TAIL = 8;
const MAX_SEQS = 600;

/**
 * Contrato desativado ou lacuna: a entrada aberta cai (liquidar na volta usaria um tick distante e o p0 antigo)
 * e o padrão tem de se formar de novo. O nível do gale fica no livro: sem ele o estouro não seria contado.
 */
function pauseRuntime(r: Runtime): void {
  r.tail = [];
  r.digits = [];
  r.sinceEntry = Infinity;
  r.pending = null;
}

export class ShadowValidator {
  private rt = new Map<string, Runtime>();
  private entrySeqs = new Map<string, number[]>();

  /** Descarta o estado interno (ex.: ao desligar o laboratório). */
  reset(): void {
    this.rt.clear();
    this.entrySeqs.clear();
  }

  /** Apaga o estado interno dos padrões que não estão mais no livro (evita vazamento lento). */
  prune(liveIds: Set<string>): void {
    for (const id of [...this.rt.keys()]) if (!liveIds.has(id)) this.rt.delete(id);
  }

  /** Faltaram ticks deste sym (queda): o que veio antes não emenda com o que vem depois. */
  interrupt(sym: string): void {
    for (const [id, r] of this.rt) if (id.startsWith(`${sym}|`)) pauseRuntime(r);
  }

  /** Disparos do par sym × contrato nos últimos `n` ticks (base da taxa do controle, D10/D35). */
  entriesInLast(sym: string, key: string, seq: number, n: number): number {
    const list = this.entrySeqs.get(`${sym}|${key}`);
    if (!list) return 0;
    let c = 0;
    for (const s of list) if (s > seq - n && s <= seq) c++;
    return c;
  }

  /**
   * `changes`: entradas (ou descartes) gravadas no livro neste tick.
   * `triggered`: ids dos padrões que dispararam AGORA com payout válido (a entrada é o próximo tick);
   * é o que o automático usa para escolher (D48).
   */
  onTick(sym: string, epoch: number, digit: number, ctx: ValidatorCtx): { changes: number; triggered: string[] } {
    let changes = 0;
    this.fired = [];
    // o W/L do dígito é o mesmo para todos os padrões do contrato: calcula uma vez por tick
    const wins = new Map<string, boolean>();
    for (const p of ctx.book.validating(sym)) {
      if (ctx.activeKeys && !ctx.activeKeys.has(p.key)) {
        const r = this.rt.get(p.id);
        if (r) pauseRuntime(r);
        continue;
      }
      if (epoch <= p.cutEpoch) continue; // fora da amostra: só vale o que veio DEPOIS do corte
      let win = wins.get(p.key);
      if (win === undefined) { win = outcomeOf(digit, p.key); wins.set(p.key, win); }
      if (this.step(p, epoch, digit, win, ctx)) changes++;
    }
    return { changes, triggered: this.fired };
  }

  // ── interno ──

  private fired: string[] = [];

  private state(p: LabPattern): Runtime {
    let r = this.rt.get(p.id);
    if (!r || r.cutEpoch !== p.cutEpoch) {
      r = { cutEpoch: p.cutEpoch, tail: [], digits: [], sinceEntry: Infinity, pending: null };
      this.rt.set(p.id, r);
    }
    return r;
  }

  private step(p: LabPattern, epoch: number, digit: number, win: boolean, ctx: ValidatorCtx): boolean {
    const r = this.state(p);
    r.tail.push(win);
    if (r.tail.length > MAX_TAIL) r.tail.shift();
    r.digits.push(digit);
    if (r.digits.length > MAX_TAIL) r.digits.shift();

    if (r.pending) {
      this.settle(p, r, win, epoch, ctx);
      return true;
    }
    if (r.sinceEntry !== Infinity) r.sinceEntry++;
    this.tryOpen(p, r, ctx);
    return false;
  }

  private tryOpen(p: LabPattern, r: Runtime, ctx: ValidatorCtx): void {
    if (r.sinceEntry < p.pattern.length || !formsNow(p.pattern, r.tail, r.digits)) return;

    if (!p.gale?.level) p.gale = { level: 0, galeMult: ctx.cfg.galeMult, maxGales: ctx.cfg.maxGales };
    const payout = ctx.payoutFor(p.key);
    const valid = payout !== null && Number.isFinite(payout) && payout > 0;
    r.pending = { payout: valid ? payout : null, level: p.gale.level };
    if (valid) { this.noteEntry(p, ctx.seq); this.fired.push(p.id); }
  }

  private settle(p: LabPattern, r: Runtime, win: boolean, epoch: number, ctx: ValidatorCtx): void {
    const pend = r.pending!;
    r.pending = null;
    r.sinceEntry = 0; // este tick é o da entrada: a próxima ocorrência começa depois dele
    if (pend.payout === null) {
      ctx.book.discard(p.id);
      return;
    }
    const cycle = p.gale ?? { galeMult: ctx.cfg.galeMult, maxGales: ctx.cfg.maxGales };
    const stake = Math.pow(cycle.galeMult, pend.level);
    const bust = !win && pend.level >= cycle.maxGales;
    const profit = win ? +(stake * pend.payout).toFixed(4) : -stake;
    p.gale = win || bust ? null : { galeMult: cycle.galeMult, maxGales: cycle.maxGales, level: pend.level + 1 };
    ctx.book.recordEntry(p.id, { win, p0: breakEven(pend.payout)!, profit, bust, maxGales: cycle.maxGales }, { seq: ctx.seq, now: ctx.now, epoch }, ctx.cfg);
  }

  private noteEntry(p: LabPattern, seq: number): void {
    const pair = `${p.sym}|${p.key}`;
    const list = this.entrySeqs.get(pair) ?? [];
    list.push(seq);
    if (list.length > MAX_SEQS) list.splice(0, list.length - MAX_SEQS);
    this.entrySeqs.set(pair, list);
  }
}

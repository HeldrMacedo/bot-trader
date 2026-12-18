import { outcomeOf, toDerivContract, validateContract } from './contracts';
import { PaperLedger } from './ledger';
import { normalizePattern, validatePattern } from './patternMath';
import { formsNow, isDigitPattern } from './patternKind';
import type { RealTrade } from './realTradeStore';
import type { LabMode, LabTradeMeta, LabTradeRecord } from './types';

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

/** Pedido de entrada REAL: quem compra é o `LabRealExecutor`. */
export interface RealEntryRequest {
  sym: string;
  key: string;
  pattern: string;
  galeLevel: number;
  kind: 'over' | 'under' | 'differ';
  barrier: number;
  payout: number;
  /** Stake do nível com os parâmetros do ciclo do laboratório. */
  stake: number;
  /** Stake base do ciclo e métricas do instante da entrada: congelados aqui para o log de qualquer desfecho. */
  baseStake: number;
  meta: LabTradeMeta;
}

/** Resultado de uma entrada REAL liquidada na Deriv. */
export interface ExternalResult {
  win: boolean;
  profit: number;
  stake: number;
  entryDigit: number | null;
  /** null = a Deriv não informou o tick de saída (só no REAL). */
  exitDigit: number | null;
  /** Conta e contrato da compra: chave que impede contar duas vezes. */
  account?: string;
  contractId?: number;
  now: string;
}

export interface OperatorTickCtx {
  /** Lucro por $1 deste contrato agora; null = indisponível (não entra). */
  payout: number | null;
  params: OperatorParams;
  /** ISO do instante do tick. */
  now: string;
  /** Contador monotônico de ticks do sym. */
  seq: number;
  /** Epoch (s) do tick. */
  epoch?: number;
  /** Metadados do item 18; chamado só quando uma entrada é liquidada. */
  metaFor(sel: OperatorSelection): LabTradeMeta;
  /** REAL: pede a entrada à ponte; false = recusada (nada fica pendente). */
  fireReal?(req: RealEntryRequest): boolean;
  /** REAL: motivo para NÃO entrar agora com este stake (conta, elegibilidade, posse, stop, ordem aberta); null = liberado. */
  realGate?(stake: number): string | null;
  /**
   * Porta do loss virtual (plano 2026-12-10): false = o padrão formou mas não pode abrir ciclo.
   * Só vale no nível 0; o gale nunca é bloqueado. Ausente = sempre aberta.
   */
  entryGate?(sel: OperatorSelection): boolean;
  /** Resultado (no tick seguinte) de uma formação barrada pela porta. */
  onVirtual?(sel: OperatorSelection, win: boolean): void;
  /** Uma entrada abriu (papel pendente ou ordem real aceita pela ponte). */
  onEntryOpened?(sel: OperatorSelection, galeLevel: number): void;
}

export interface OperatorState {
  selection: OperatorSelection | null;
  galeLevel: number;
  curStake: number;
  busts: number;
  skippedNoPayout: number;
  stopReason: string | null;
  cycle: OperatorParams | null;
  /** Epoch do tick da última liquidação: a próxima ocorrência só vale depois dele (D2), inclusive ao recarregar. */
  entryEpoch?: number | null;
  /** Último tick gasto da seleção (`spentUntil`): com o loss virtual ligado o ZERAR não o apaga, ao contrário do `entryEpoch`. */
  spentEpoch?: number | null;
}

export type OperatorPhase = 'idle' | 'waiting' | 'pending' | 'stopped';

interface Pending {
  /** REAL: liquidada pelo executor (`settleExternal`), não no próximo tick. */
  external: boolean;
  stake: number;
  baseStake: number;
  galeLevel: number;
  payout: number;
  entryDigit: number;
  meta: LabTradeMeta;
}

/** Motivo se perder este stake passaria do stop loss do dia; null = cabe (chegar exatamente ao stop pode). */
export function stopLossRoom(l: { stopLoss: number; pnlToday: number }, stake: number): string | null {
  return +(l.pnlToday - stake).toFixed(2) < -Math.abs(l.stopLoss) ? `Entrada de $${stake.toFixed(2)} passaria do Stop Loss do REAL do laboratório.` : null;
}

const targetId = (s: OperatorSelection): string => `${s.sym}|${s.key}|${s.pattern}`;

const MIN_PATTERN = 4;
const MAX_PATTERN = 8;

export class PaperOperator {
  selection: OperatorSelection | null = null;
  galeLevel = 0;
  curStake = 0;
  busts = 0;
  skippedNoPayout = 0;
  stopReason: string | null = null;
  mode: LabMode = 'PAPEL';
  /** Automático: a entrada vem de `adopt`; o operador não detecta o padrão sozinho. */
  auto = false;
  /** A última liquidação estourou o gale (pausa e loss virtual leem daqui). */
  lastBust = false;
  /** Último motivo da porta do REAL, para o status da tela. */
  gateReason: string | null = null;

  private pending: Pending | null = null;
  /**
   * Última entrada REAL abortada por timeout (o contrato pode liquidar depois), com os parâmetros do ciclo dela.
   * `follow`: o resultado tardio ainda pode seguir o ciclo. Encerrar ciclo, trocar de modo ou ZERAR
   * desligam (o resultado vai só ao registro do real): senão ele ressuscitaria um ciclo encerrado.
   */
  private aborted: { p: Pending; sel: OperatorSelection; cycle: OperatorParams | null; follow: boolean } | null = null;
  /** Últimos resultados (W/L) do contrato selecionado. */
  private results: boolean[] = [];
  /** Últimos dígitos crus do sym selecionado (padrões de dígito). */
  private digits: number[] = [];
  /** Ticks depois do tick de liquidação da última entrada. */
  private sinceEntry = Infinity;
  private entryEpoch: number | null = null;
  /** Epoch da última liquidação de cada alvo: trocar de seleção e voltar não libera os resultados de antes dela (D2). */
  private lastEntry = new Map<string, number>();
  /** Último tick recuperado por volatilidade: nada até ele conta para a formação, seja qual for o alvo. */
  private gapEnd = new Map<string, number>();
  private tickEpoch: number | null = null;
  /** Parâmetros congelados no início do ciclo: mudar a config no meio do gale não muda o ciclo. */
  private cycle: OperatorParams | null = null;
  private entrySeqs = new Map<string, number[]>();
  /** Formação barrada pela porta do loss virtual, liquidada (sem entrada) no próximo tick do sym. */
  private virtualPending = false;
  /**
   * Último tick gasto pela formação virtual (contada ou descartada) ou pela entrada de papel de cada alvo: vale para o
   * manual e o automático (D2). A liquidação REAL fica fora: chega depois da validação sombra e tiraria formação válida.
   */
  private spent = new Map<string, number>();

  constructor(private ledger: PaperLedger, private realLedger: PaperLedger = new PaperLedger(0, true)) {}

  get realRecords(): LabTradeRecord[] { return this.realLedger.records; }

  /** Troca PAPEL × REAL só fora de ciclo (nunca no meio de um gale ou com entrada aberta). */
  setMode(mode: LabMode): boolean {
    if (this.isLocked()) return false;
    if (mode !== this.mode) this.unfollowAborted();
    if (mode !== this.mode) this.dropVirtual();
    this.mode = mode;
    this.gateReason = null;
    this.stopReason = null; // o stop do papel não vale no REAL (que olha o resultado REAL do dia) e vice-versa
    return true;
  }

  setAuto(on: boolean): void {
    if (on !== this.auto) this.unfollowAborted(); // o ciclo era da outra execução: o resultado tardio só entra no log (R11)
    if (on !== this.auto) this.dropVirtual(); // a pendência é da seleção do manual; o automático troca de seleção sem passar por `select`
    this.auto = on;
  }

  /** Troca o resultado REAL em memória pelo da conta (linhas do registro durável, em qualquer ordem). */
  loadReal(trades: RealTrade[]): void {
    this.realLedger.reset(0);
    for (const t of [...trades].sort((a, b) => Date.parse(a.t) - Date.parse(b.t))) this.realLedger.add(t);
  }
  /** Resumos do REAL (separados do papel). */
  realSummaryToday(nowMs: number) { return this.realLedger.summaryToday(nowMs); }
  realByPattern() { return this.realLedger.byPattern(); }
  realPnl(): number { return this.realLedger.totals().pnl; }
  realTotals() { return this.realLedger.totals(); }
  realByContract(nowMs: number) { return this.realLedger.summaryByContract(nowMs); }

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

  private checkSel(sel: OperatorSelection): { ok: true; pattern: string } | { ok: false; reason: string } {
    const digits = isDigitPattern(sel.pattern);
    const pattern = digits ? sel.pattern : normalizePattern(sel.pattern);
    const bad = digits ? null : validatePattern(pattern, MIN_PATTERN, MAX_PATTERN);
    if (bad) return { ok: false, reason: bad };
    const { kind, barrier } = toDerivContract(sel.key);
    const badContract = validateContract({ kind, digit: barrier });
    if (badContract || !/^(over|under|differ):\d$/.test(sel.key)) return { ok: false, reason: badContract ?? 'Contrato inválido.' };
    return { ok: true, pattern };
  }

  select(sel: OperatorSelection, recentDigits: number[]): { ok: true } | { ok: false; reason: string } {
    if (this.isLocked()) return { ok: false, reason: 'Ciclo em andamento: termine o gale antes de trocar.' };
    const chk = this.checkSel(sel);
    if (!chk.ok) return chk;
    const pattern = chk.pattern;
    const cur = this.selection;
    const next = { sym: sel.sym, key: sel.key, pattern };
    this.dropVirtual(); // ainda com o alvo antigo: os ticks da formação descartada ficam gastos para ele
    if (!cur || targetId(cur) !== targetId(next)) {
      this.freshStart();
      this.entryEpoch = this.lastEntry.get(targetId(next)) ?? null; // vale quando o histórico chegar por `prime`
    }
    this.selection = next;
    this.results = recentDigits.slice(-MAX_PATTERN).map(d => outcomeOf(d, sel.key));
    this.digits = recentDigits.slice(-MAX_PATTERN);
    this.stopReason = null;
    return { ok: true };
  }

  clear(): { ok: true } | { ok: false; reason: string } {
    if (this.isLocked()) return { ok: false, reason: 'Ciclo em andamento: termine o gale antes de limpar.' };
    this.dropVirtual();
    this.selection = null;
    this.results = [];
    this.digits = [];
    return { ok: true };
  }

  /**
   * Descarta a formação virtual que esperava o tick seguinte. Os ticks dela não formam o padrão de novo
   * (D2): sem isso, um padrão repetitivo (LLLL) voltaria a ficar pendente no tick seguinte.
   */
  dropVirtual(sym?: string): void {
    if (!this.virtualPending || (sym && this.selection?.sym !== sym)) return;
    this.virtualPending = false;
    this.spendFormation();
  }

  private spendFormation(): void {
    this.markEntry();
    if (this.selection && this.tickEpoch !== null) this.spent.set(targetId(this.selection), this.tickEpoch);
  }

  /** Formação virtual do sym esperando o tick seguinte. */
  hasVirtual(sym: string): boolean { return this.virtualPending && this.selection?.sym === sym; }

  /** Formação contada (ou descartada) fora do operador, no automático: os ticks até `epoch` não formam de novo no manual (D2). */
  spendTicks(id: string, epoch: number): void {
    if (!Number.isFinite(epoch)) return; // LIMPAR já apagou os ticks
    this.spent.set(id, epoch);
    this.lastEntry.set(id, epoch);
    if (this.selection && targetId(this.selection) === id) this.entryEpoch = epoch; // o `sinceEntry` sai no `prime`, na volta ao manual
  }

  /** Último tick gasto pelo alvo, no manual ou no automático; null = nenhum. */
  spentUntil(id: string): number | null { return this.spent.get(id) ?? null; }

  /** Stake do próximo nível do ciclo de gale em andamento; null fora de ciclo. */
  nextGaleStake(): number | null { return this.galeLevel > 0 && this.cycle ? this.stakeFor(this.cycle, this.galeLevel) : null; }

  /** Há entrada aberta (papel aguardando o tick, ou real aguardando a Deriv). */
  hasPending(): boolean { return this.pending !== null; }

  /**
   * Encerra o ciclo de gale sem entrada aberta (o usuário desistiu, o padrão saiu da validação ou a
   * porta do real fechou no meio do gale). Não grava nada. Devolve false com entrada aberta.
   */
  endCycle(): boolean {
    if (this.pending) return false;
    this.unfollowAborted();
    this.dropVirtual();
    this.galeLevel = 0;
    this.curStake = 0;
    this.cycle = null;
    this.gateReason = null;
    this.lastBust = false;
    return true;
  }

  /**
   * Estado do papel para gravar (#18). Entrada aberta não é gravada (o gale volta ao último nível
   * liquidado). Em REAL só a seleção vale: o modo volta a PAPEL ao recarregar e o
   * ciclo real não continua.
   */
  snapshotState(): OperatorState {
    const paper = this.mode === 'PAPEL';
    return {
      selection: this.selection,
      galeLevel: paper ? this.galeLevel : 0,
      curStake: paper ? this.curStake : 0,
      busts: this.busts,
      skippedNoPayout: this.skippedNoPayout,
      stopReason: paper ? this.stopReason : null,
      cycle: paper ? this.cycle : null,
      entryEpoch: this.entryEpoch,
      spentEpoch: this.selection ? this.spentUntil(targetId(this.selection)) : null,
    };
  }

  /** Restaura o estado gravado; entrada inválida é ignorada. Nunca lança. */
  restoreState(snap: unknown): void {
    const s = snap as Partial<OperatorState> | null | undefined;
    if (!s || typeof s !== 'object') return;
    const sel = s.selection as Partial<OperatorSelection> | null | undefined;
    if (!sel || typeof sel !== 'object' || typeof sel.sym !== 'string' || typeof sel.key !== 'string' || typeof sel.pattern !== 'string') return;
    const chk = this.checkSel({ sym: sel.sym, key: sel.key, pattern: sel.pattern });
    if (!chk.ok) return;
    const nat = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null);
    const gale = s.galeLevel === undefined ? 0 : nat(s.galeLevel);
    if (gale === null) return;
    const cyc = s.cycle as Partial<OperatorParams> | null | undefined;
    const cycleOk = !!cyc && [cyc.stake, cyc.galeMult, cyc.maxGales, cyc.stopWin, cyc.stopLoss].every(v => typeof v === 'number' && Number.isFinite(v));
    this.pending = null;
    this.virtualPending = false;
    this.mode = 'PAPEL';
    this.selection = { sym: sel.sym, key: sel.key, pattern: chk.pattern };
    this.results = [];
    this.digits = [];
    this.freshStart();
    this.entryEpoch = typeof s.entryEpoch === 'number' && Number.isFinite(s.entryEpoch) ? s.entryEpoch : null;
    if (this.entryEpoch !== null) this.lastEntry.set(targetId(this.selection), this.entryEpoch);
    if (typeof s.spentEpoch === 'number' && Number.isFinite(s.spentEpoch)) this.spent.set(targetId(this.selection), s.spentEpoch);
    this.galeLevel = gale;
    this.cycle = gale > 0 && cycleOk ? { ...(cyc as OperatorParams) } : null;
    // sem os parâmetros do ciclo o gale não pode continuar com o stake certo: recomeça no nível 0
    if (gale > 0 && !this.cycle) this.galeLevel = 0;
    const cur = typeof s.curStake === 'number' && Number.isFinite(s.curStake) && s.curStake >= 0 ? s.curStake : 0;
    this.curStake = this.galeLevel > 0 ? cur : 0;
    this.busts = nat(s.busts) ?? 0;
    this.skippedNoPayout = nat(s.skippedNoPayout) ?? 0;
    this.stopReason = typeof s.stopReason === 'string' ? s.stopReason : null;
  }

  /** Seleção restaurada que a config atual não aceita: some com o ciclo dela (sem entrada aberta). */
  dropRestored(): void {
    if (this.pending) return;
    this.selection = null;
    this.virtualPending = false;
    this.results = [];
    this.digits = [];
    this.galeLevel = 0;
    this.curStake = 0;
    this.cycle = null;
  }

  /** Histórico do sym trocado (carga ou lacuna preenchida): os buffers da seleção seguem os últimos ticks dele. */
  prime(sym: string, ticks: { epoch: number; digit: number }[]): void {
    const sel = this.selection;
    if (!sel || sel.sym !== sym) return;
    const recent = ticks.slice(-MAX_PATTERN);
    this.digits = recent.map(t => t.digit);
    this.results = this.digits.map(d => outcomeOf(d, sel.key));
    this.tickEpoch = recent.length ? recent[recent.length - 1].epoch : null;
    const from = Math.max(this.entryEpoch ?? -Infinity, this.gapEnd.get(sym) ?? -Infinity);
    this.sinceEntry = from === -Infinity ? Infinity : recent.filter(t => t.epoch > from).length;
  }

  /** Lacuna preenchida: tick recuperado não conta para a formação; o padrão se forma de novo com os ao vivo. */
  restartFormation(sym: string, epoch: number): void {
    this.gapEnd.set(sym, epoch);
    if (this.selection?.sym === sym) this.sinceEntry = 0;
  }

  /** A entrada de papel perdeu o tick seguinte (lacuna): sai sem resultado, e o gale continua no nível dela. */
  dropPending(): void {
    if (!this.pending || this.pending.external) return;
    this.pending = null;
    this.markEntry();
  }

  /** ZERAR PAPEL: descarta ciclo, pendência e stop; mantém a seleção e, com `keepSpent` (loss virtual ligado), os ticks já gastos. */
  resetCycle(keepSpent = false): void {
    this.unfollowAborted();
    this.pending = null;
    this.galeLevel = 0;
    this.curStake = 0;
    this.cycle = null;
    this.stopReason = null;
    this.lastBust = false;
    this.gateReason = null;
    this.busts = 0;
    this.skippedNoPayout = 0;
    // entrySeqs fica: a taxa do controle não zera com ZERAR PAPEL (D30).
    if (this.virtualPending) { this.dropVirtual(); return; }
    this.freshStart();
    if (keepSpent && this.selection) this.entryEpoch = this.spentUntil(targetId(this.selection)); // quem chama refaz com `prime`
  }

  /** Entradas de papel do par nos últimos `n` ticks do sym (D10: base da taxa do controle). */
  entriesInLast(sym: string, key: string, seq: number, n: number): number {
    const list = this.entrySeqs.get(`${sym}|${key}`);
    if (!list) return 0;
    return list.filter(s => s > seq - n).length;
  }

  /** Processa um tick do sym. Devolve o registro quando uma entrada é liquidada. */
  onTick(sym: string, digit: number, ctx: OperatorTickCtx): LabTradeRecord | null {
    const sel = this.selection;
    if (!sel || sel.sym !== sym) return null;
    this.tickEpoch = ctx.epoch ?? null;
    const win = outcomeOf(digit, sel.key);
    this.results.push(win);
    if (this.results.length > MAX_PATTERN) this.results.shift();
    this.digits.push(digit);
    if (this.digits.length > MAX_PATTERN) this.digits.shift();

    if (this.pending) {
      if (this.pending.external) return null; // o executor liquida
      return this.settle(sel, digit, win, ctx);
    }
    if (this.virtualPending) {
      // formação barrada pela porta: este tick é o resultado virtual, como o tick de liquidação (D2)
      this.virtualPending = false;
      this.spendFormation();
      ctx.onVirtual?.(sel, win);
      return null;
    }

    if (this.sinceEntry !== Infinity) this.sinceEntry++;
    if (!this.auto) this.tryOpen(sel, digit, ctx);
    return null;
  }

  /**
   * Automático: abre já a entrada de um padrão que acabou de disparar (o disparo foi verificado pela
   * validação sombra, D48). Com ciclo em andamento só aceita o alvo travado (D1).
   */
  adopt(sel: OperatorSelection, digit: number, ctx: OperatorTickCtx): { ok: true } | { ok: false; reason: string } {
    if (this.pending) return { ok: false, reason: 'Entrada em andamento.' };
    const chk = this.checkSel(sel);
    if (!chk.ok) return chk;
    const cur = this.selection;
    const curEpochs = [this.entryEpoch, this.tickEpoch] as const;
    if (this.galeLevel > 0) {
      if (!cur || cur.sym !== sel.sym || cur.key !== sel.key || cur.pattern !== chk.pattern) {
        return { ok: false, reason: 'Ciclo em andamento: o alvo fica travado até o fim do gale.' };
      }
    } else {
      this.selection = { sym: sel.sym, key: sel.key, pattern: chk.pattern };
      const id = targetId(this.selection);
      if (!cur || targetId(cur) !== id) this.entryEpoch = this.lastEntry.get(id) ?? null; // o limite gravado é o do alvo novo
      this.stopReason = null;
    }
    this.tickEpoch = ctx.epoch ?? null; // o `onTick` deste tick ainda viu a seleção anterior
    if (this.openEntry(this.selection!, digit, ctx)) return { ok: true };
    if (this.aborted?.follow) { this.selection = cur; [this.entryEpoch, this.tickEpoch] = curEpochs; } // recusada: o ciclo ainda é da ordem em timeout
    return { ok: false, reason: this.gateReason ?? 'Entrada não aberta.' };
  }

  /** REAL: a Deriv liquidou a entrada pendente. */
  settleExternal(res: ExternalResult, ctx: OperatorTickCtx): LabTradeRecord | null {
    const p = this.pending;
    const sel = this.selection;
    if (!p || !p.external || !sel) return null;
    this.pending = null;
    this.markEntry();
    const rec = this.realLedger.add({
      t: res.now, mode: 'REAL', sym: sel.sym, key: sel.key, pattern: sel.pattern,
      galeLevel: p.galeLevel, baseStake: p.baseStake, stake: res.stake, payout: p.payout,
      entryDigit: res.entryDigit, exitDigit: res.exitDigit, result: res.win ? 'WIN' : 'LOSS', profit: res.profit, meta: p.meta, contractId: res.contractId,
    });
    this.advance(p, res.win, ctx);
    return rec;
  }

  /** REAL: a compra falhou ou foi cancelada (sem entrada): libera sem contar gale nem estouro. */
  abortExternal(maybeSettlesLater = false, reason?: string): void {
    if (!this.pending?.external) return;
    if (reason) this.gateReason = `Compra recusada pela Deriv: ${reason}`;
    // timeout: o contrato pode liquidar depois (`restoreAborted`); erro de compra não deixa nada a esperar
    this.aborted = null;
    if (maybeSettlesLater && this.selection) this.aborted = { p: this.pending, sel: this.selection, cycle: this.cycle, follow: true };
    this.pending = null;
    this.markEntry();
  }

  /**
   * O contrato abortado por timeout liquidou: recoloca a entrada como pendente para o resultado
   * seguir o fluxo normal (`settleExternal`). Só vale uma vez e sem outra entrada aberta.
   */
  restoreAborted(): boolean {
    const a = this.aborted;
    if (!a || !a.follow || this.pending || this.mode !== 'REAL' || this.galeLevel !== a.p.galeLevel) return false;
    if (this.selection && (this.selection.sym !== a.sel.sym || this.selection.key !== a.sel.key || this.selection.pattern !== a.sel.pattern)) return false;
    this.aborted = null;
    this.virtualPending = false; // a formação veio com o contrato ainda aberto: não é do nível 0
    if (!this.selection) this.selection = a.sel;
    this.pending = a.p;
    this.cycle = a.cycle; // uma entrada recusada nesse meio-tempo pode ter posto a config de agora
    return true;
  }

  /** Resultado tardio que não pode seguir o ciclo (há outra entrada aberta): só entra no log do real. */
  logLate(res: ExternalResult, _ctx: OperatorTickCtx): LabTradeRecord | null {
    const a = this.aborted;
    if (!a) return null;
    this.aborted = null;
    return this.realLedger.add({
      t: res.now, mode: 'REAL', sym: a.sel.sym, key: a.sel.key, pattern: a.sel.pattern,
      galeLevel: a.p.galeLevel, baseStake: a.p.baseStake, stake: res.stake, payout: a.p.payout,
      entryDigit: res.entryDigit, exitDigit: res.exitDigit, result: res.win ? 'WIN' : 'LOSS', profit: res.profit, meta: a.p.meta, contractId: res.contractId,
    });
  }

  /** O resultado tardio da ordem em timeout (todas, ou só a seleção que casa) não segue mais o ciclo. */
  unfollowAborted(match?: (sel: OperatorSelection) => boolean): void {
    if (this.aborted && (!match || match(this.aborted.sel))) this.aborted.follow = false;
  }

  // ── interno ──

  /** O tick atual fecha uma entrada: a próxima ocorrência começa depois dele (D2). */
  private markEntry(): void {
    this.sinceEntry = 0;
    this.entryEpoch = this.tickEpoch;
    if (!this.selection || this.tickEpoch === null) return;
    // resultado REAL tardio: o automático pode ter contado formações depois do último tick visto pelo operador
    this.entryEpoch = Math.max(this.tickEpoch, this.lastEntry.get(targetId(this.selection)) ?? -Infinity);
    this.lastEntry.set(targetId(this.selection), this.entryEpoch);
  }

  /** Nenhuma entrada anterior a respeitar. */
  private freshStart(): void {
    this.sinceEntry = Infinity;
    this.entryEpoch = null;
  }

  private settle(sel: OperatorSelection, digit: number, win: boolean, ctx: OperatorTickCtx): LabTradeRecord {
    const p = this.pending!;
    this.pending = null;
    this.spendFormation(); // este tick é o tick da entrada: a próxima ocorrência tem de começar depois dele
    const profit = win ? +(p.stake * p.payout).toFixed(2) : -p.stake;
    const rec = this.ledger.add({
      t: ctx.now, mode: 'PAPEL', sym: sel.sym, key: sel.key, pattern: sel.pattern,
      galeLevel: p.galeLevel, baseStake: p.baseStake, stake: p.stake, payout: p.payout,
      entryDigit: p.entryDigit, exitDigit: digit, result: win ? 'WIN' : 'LOSS', profit, meta: p.meta,
    });
    this.advance(p, win, ctx);
    this.checkStops(ctx.params);
    return rec;
  }

  /** Avança o ciclo de gale depois de uma liquidação (papel ou real). */
  private advance(p: Pending, win: boolean, ctx: OperatorTickCtx): void {
    this.lastBust = false;
    if (win) {
      this.galeLevel = 0;
    } else if (p.galeLevel >= (this.cycle ?? ctx.params).maxGales) {
      this.busts++;
      this.lastBust = true;
      this.galeLevel = 0;
    } else {
      this.galeLevel = p.galeLevel + 1;
    }
    if (this.galeLevel === 0) this.cycle = null;
    this.curStake = this.mode === 'REAL' ? 0 : this.stakeFor(this.cycle ?? ctx.params, this.galeLevel);
  }

  private tryOpen(sel: OperatorSelection, digit: number, ctx: OperatorTickCtx): void {
    if (this.sinceEntry < sel.pattern.length || !formsNow(sel.pattern, this.results, this.digits)) return;
    // loss virtual: no nível 0 a porta fechada vira formação virtual (conta mesmo com stop, LV6)
    if (this.galeLevel === 0 && ctx.entryGate && !ctx.entryGate(sel)) {
      this.virtualPending = true;
      return;
    }
    if (this.stopReason) return;
    this.openEntry(sel, digit, ctx);
  }

  /** Abre a entrada (papel: pendente até o próximo tick; real: pede à ponte). Devolve se abriu. */
  private openEntry(sel: OperatorSelection, digit: number, ctx: OperatorTickCtx): boolean {
    if (this.stopReason) return false;
    const real = this.mode === 'REAL';
    if (this.galeLevel === 0 || !this.cycle) this.cycle = { ...ctx.params };
    const cp = this.cycle;
    const stake = this.stakeFor(cp, this.galeLevel);
    this.curStake = real ? 0 : stake;

    if (real) {
      const gate = ctx.realGate?.(stake) ?? null;
      this.gateReason = gate;
      if (gate) return false;
    } else if (this.checkStops(ctx.params)) {
      return false;
    }
    if (ctx.payout === null || !Number.isFinite(ctx.payout) || ctx.payout <= 0) {
      this.skippedNoPayout++;
      return false;
    }
    if (!real && stake > this.ledger.balance) {
      this.stopReason = 'Saldo de papel insuficiente para o próximo stake.';
      this.galeLevel = 0;
      this.cycle = null;
      return false;
    }
    // meta antes da ordem: se lançar, nenhuma ordem real sai sem pendência para recebê-la
    const meta = ctx.metaFor(sel);
    if (real) {
      const { kind, barrier } = toDerivContract(sel.key);
      const ok = ctx.fireReal?.({ sym: sel.sym, key: sel.key, pattern: sel.pattern, galeLevel: this.galeLevel, kind, barrier, payout: ctx.payout, stake, baseStake: cp.stake, meta }) ?? false;
      if (!ok) {
        // o executor recusou entre a porta e o envio: sem motivo o ciclo ficaria mudo
        this.gateReason = 'A ordem real foi recusada pela execução (ordem anterior aberta, conta ou trava mudou): se persistir, use Encerrar ciclo.';
        this.markEntry();
        return false;
      }
    }
    this.pending = {
      external: real, stake, baseStake: cp.stake, galeLevel: this.galeLevel, payout: ctx.payout,
      entryDigit: digit, meta,
    };
    if (!real) { // só o papel: é o lado comparado com o controle (D41)
      const pair = `${sel.sym}|${sel.key}`;
      const list = this.entrySeqs.get(pair) ?? [];
      list.push(ctx.seq);
      if (list.length > 600) list.splice(0, list.length - 600);
      this.entrySeqs.set(pair, list);
    }
    ctx.onEntryOpened?.(sel, this.galeLevel);
    return true;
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

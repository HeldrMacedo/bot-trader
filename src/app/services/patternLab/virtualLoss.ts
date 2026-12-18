/**
 * Loss virtual por padrão do laboratório (plano 2026-12-10). Mesmas regras do Loss Virtual do
 * clássico (`BearBot2Engine.vlOnDigitM`): consecutivo (loss soma, win zera) ou acumulado (losses nos
 * últimos `vlWindow` eventos desde o reset); a porta abre com `count >= vlQty`.
 *
 * O evento é uma formação do padrão sem entrada (porta fechada) liquidada no tick seguinte.
 * A chave é `patternId(sym, key, pattern)`: cada volatilidade tem os próprios contadores.
 * Puro: sem React, WebSocket nem relógio.
 */

export type VlMode = 'consec' | 'accum';
export type VlAfter = 'analyze' | 'recover';

export interface VirtualLossConfig {
  vlOn: boolean;
  vlMode: VlMode;
  vlQty: number;
  vlWindow: number;
  /** analyze: abrir o ciclo zera (exige N de novo). recover: porta segue aberta até um estouro. */
  vlAfter: VlAfter;
}

/** Só os campos do loss virtual (a config do laboratório tem todos). */
export function vlConfigOf(cfg: VirtualLossConfig): VirtualLossConfig {
  return { vlOn: cfg.vlOn, vlMode: cfg.vlMode, vlQty: cfg.vlQty, vlWindow: cfg.vlWindow, vlAfter: cfg.vlAfter };
}

export interface VirtualLossProgress {
  count: number;
  need: number;
  /** Eventos olhados pela janela (acumulado); 0 no consecutivo. */
  seen: number;
  open: boolean;
}

interface Entry {
  streak: number;
  /** true = loss. Só os últimos `vlWindow` eventos (acumulado). */
  hist: boolean[];
  /** recover: a porta ficou aberta depois de atingir N, até um estouro. */
  latched: boolean;
}

export class VirtualLossTracker {
  private cfg: VirtualLossConfig;
  private map = new Map<string, Entry>();

  constructor(cfg: VirtualLossConfig) {
    this.cfg = { ...cfg };
  }

  /** Nova config. Mudar a regra de contagem zera tudo (como no clássico) e devolve true; mudar só `vlAfter` não. */
  configure(cfg: VirtualLossConfig): boolean {
    const p = this.cfg;
    const ruleChanged = p.vlOn !== cfg.vlOn || p.vlMode !== cfg.vlMode || p.vlQty !== cfg.vlQty || p.vlWindow !== cfg.vlWindow;
    this.cfg = { ...cfg };
    if (ruleChanged) this.map.clear();
    return ruleChanged;
  }

  /** Janela efetiva: nunca menor que a quantidade (senão a porta nunca abriria). */
  private effectiveWindow(): number {
    return Math.max(this.cfg.vlWindow, this.cfg.vlQty);
  }

  private count(e: Entry | undefined): number {
    if (!e) return 0;
    return this.cfg.vlMode === 'consec' ? e.streak : e.hist.filter(Boolean).length;
  }

  isOpen(id: string): boolean {
    if (!this.cfg.vlOn) return true;
    const e = this.map.get(id);
    return !!e && (e.latched || this.count(e) >= this.cfg.vlQty);
  }

  progress(id: string): VirtualLossProgress {
    const e = this.map.get(id);
    return {
      count: this.count(e),
      need: this.cfg.vlQty,
      seen: this.cfg.vlMode === 'accum' ? e?.hist.length ?? 0 : 0,
      open: this.isOpen(id),
    };
  }

  /** Formação sem entrada liquidada: `win` = o tick seguinte deu WIN no contrato. */
  recordVirtual(id: string, win: boolean): void {
    if (!this.cfg.vlOn) return;
    let e = this.map.get(id);
    if (!e) this.map.set(id, (e = { streak: 0, hist: [], latched: false }));
    e.streak = win ? 0 : e.streak + 1;
    e.hist.push(!win);
    const w = this.effectiveWindow();
    if (e.hist.length > w) e.hist.splice(0, e.hist.length - w);
  }

  /** Zera a contagem do padrão sem mexer na porta que o `recover` deixou aberta. */
  clearCount(id: string): void {
    const e = this.map.get(id);
    if (!e) return;
    e.streak = 0;
    e.hist = [];
  }

  /** O ciclo abriu (entrada de nível 0). */
  onCycleOpen(id: string): void {
    if (!this.cfg.vlOn) return;
    const e = this.map.get(id);
    if (!e) return;
    this.clearCount(id);
    e.latched = this.cfg.vlAfter === 'recover';
  }

  /** O ciclo terminou; no `recover`, o estouro fecha a porta e a análise recomeça. */
  onCycleEnd(id: string, bust: boolean): void {
    if (!bust) return;
    const e = this.map.get(id);
    if (!e) return;
    e.latched = false;
    this.clearCount(id);
  }

  /** Padrões com algum evento, na ordem em que apareceram. */
  list(): Array<{ id: string } & VirtualLossProgress> {
    return [...this.map.keys()].map(id => ({ id, ...this.progress(id) }));
  }

  /** O padrão saiu do livro: sem isto o mapa só cresceria. */
  forget(id: string): void { this.map.delete(id); }

  resetSym(sym: string): void {
    const prefix = `${sym}|`;
    for (const id of [...this.map.keys()]) if (id.startsWith(prefix)) this.map.delete(id);
  }

  resetAll(): void {
    this.map.clear();
  }
}

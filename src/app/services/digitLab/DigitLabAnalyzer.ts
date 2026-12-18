import { activeContractKeys } from '../patternLab/contracts';
import type { LabConfig } from '../patternLab/types';
import { analyzeDigitPeriods } from './periods';
import type { DigitRankRow } from './types';

/** Dados que o analisador lê do laboratório (injetados: sem React, WebSocket nem `window`). */
export interface DigitLabDeps {
  /** Dígitos crus do histórico do laboratório, em ordem de tempo. */
  getDigits(sym: string): number[];
  /** Contador monotônico de ticks do sym (decide quando recalcular). */
  getTickSeq(sym: string): number;
  /** Tamanho do histórico do sym: muda sem tick ao vivo na carga do histórico e no LIMPAR. */
  getHistorySize(sym: string): number;
  /** Payout real (lucro por $1) do contrato; null = indisponível. */
  getPayout(sym: string, key: string): number | null;
  /** A coleta já respondeu por todos os contratos? Até lá a mudança de payout espera. Ausente = sim. */
  payoutsKnown?(sym: string): boolean;
}

export interface DigitLabSettings {
  keys: string[];
  minCycles: number;
  recalcEvery: number;
  /** null = payout real de cada contrato; número = payout fixo para todos (DG5). */
  payout: number | null;
  /** Gale do laboratório (spec dígitos D2). */
  galeMult: number;
  maxGales: number;
  z: number;
}

export interface DigitLabView {
  sym: string;
  ticks: number;
  /** Ranking completo pela Seleção. */
  rows: DigitRankRow[];
  periodTicks: [number, number, number];
  payouts: Record<string, number | null>;
  payoutSource: 'real' | 'fixo';
  galeMult: number;
  maxGales: number;
  /** Ticks de histórico para `minCycles` ciclos por sequência (aviso de histórico curto). */
  neededTicks: number;
  /** Motivo de não haver ranking; null = normal. */
  reason: string | null;
}

/** Parâmetros da análise por dígitos tirados da config do laboratório (contratos ativos e campos `digit*`). */
export function digitSettingsOf(cfg: LabConfig): DigitLabSettings {
  return {
    keys: activeContractKeys(cfg), minCycles: cfg.digitMinCycles, recalcEvery: cfg.digitRecalcEvery,
    payout: cfg.digitPayout, galeMult: cfg.galeMult, maxGales: cfg.maxGales, z: cfg.z,
  };
}


/**
 * Ticks por ciclo de gale de uma sequência: uma formação a cada ~1.000 ticks e ~1,3 formação por ciclo.
 * shortcut: média fixa para o aviso; varia com o contrato e o maxGales — medir no histórico se o aviso enganar.
 */
export const TICKS_PER_CYCLE = 1300;
export const neededTicksFor = (minCycles: number): number => Math.ceil(minCycles * TICKS_PER_CYCLE);

/** Tudo que o cálculo precisa, serializável: vai para o worker (dívida 46). */
export interface DigitComputeInput {
  sym: string;
  digits: number[];
  keys: string[];
  /** Payout usado por contrato (o real ou o fixo). */
  payouts: Record<string, number | null>;
  /** Payout fixo da config (true) ou real de cada contrato (false). */
  fixed: boolean;
  galeMult: number;
  maxGales: number;
  z: number;
  minCycles: number;
}

/** Cálculo puro do ranking de uma volatilidade; roda no worker ou na thread principal. */
export function computeDigitView(input: DigitComputeInput): DigitLabView {
  const { sym, digits, keys, payouts } = input;
  const a = analyzeDigitPeriods(digits, keys, { payoutFor: (k) => payouts[k] ?? null, galeMult: input.galeMult, maxGales: input.maxGales, z: input.z, minCycles: input.minCycles });
  const noPayout = keys.length > 0 && keys.every(k => payouts[k] === null);
  return {
    sym, ticks: digits.length, rows: a.rows, periodTicks: a.periodTicks, payouts,
    payoutSource: input.fixed ? 'fixo' : 'real', galeMult: input.galeMult, maxGales: input.maxGales,
    neededTicks: neededTicksFor(input.minCycles),
    reason: noPayout ? 'Sem payout dos contratos: conecte a conta ou fixe um payout para calcular o lucro.'
      : keys.length === 0 ? 'Nenhum contrato ativo.' : null,
  };
}

/** Recálculo pedido e ainda não gravado: `commit` com o resultado ou `abort`. */
export interface DigitJob {
  sym: string;
  input: DigitComputeInput;
  seq: number;
  size: number;
  version: number;
}

/** Análise por dígitos de uma volatilidade, com cache por número de ticks (plano 2026-12-10). */
export class DigitLabAnalyzer {
  private settings: DigitLabSettings;
  private version = 0;
  private cache = new Map<string, { seq: number; size: number; version: number; view: DigitLabView }>();
  /** Um job por volatilidade de cada vez (o worker devolve depois). */
  private pending = new Map<string, DigitJob>();
  /** "Analisar agora" pedido com job em andamento: recalcula quando ele voltar. */
  private rerun = new Set<string>();

  constructor(private deps: DigitLabDeps, settings: DigitLabSettings) {
    this.settings = { ...settings };
  }

  /** Parâmetros novos; devolve se mudaram. Iguais aos atuais não descartam o cache. */
  configure(settings: DigitLabSettings): boolean {
    const p = this.settings;
    const same = p.keys.join(',') === settings.keys.join(',') && p.minCycles === settings.minCycles
      && p.recalcEvery === settings.recalcEvery && p.payout === settings.payout
      && p.galeMult === settings.galeMult && p.maxGales === settings.maxGales && p.z === settings.z;
    this.settings = { ...settings };
    if (!same) this.version++;
    return !same;
  }

  /** LIMPAR: esquece o resultado da volatilidade (ou de todas) e descarta o job em andamento. */
  forget(sym?: string): void {
    if (sym === undefined) { this.cache.clear(); this.pending.clear(); this.rerun.clear(); return; }
    this.cache.delete(sym); this.pending.delete(sym); this.rerun.delete(sym);
  }

  /** Síncrono: recalcula na hora quando é preciso (testes e ambiente sem worker). */
  view(sym: string, force = false): DigitLabView {
    const job = this.due(sym, force);
    if (!job) return this.cache.get(sym)!.view;
    const view = computeDigitView(job.input);
    this.store(job, view);
    return view;
  }

  /** Assíncrono: o job do recálculo, ou null se o cache vale ou já há job desta volatilidade. */
  request(sym: string, force = false): DigitJob | null {
    if (this.pending.has(sym)) {
      if (force) this.rerun.add(sym);
      return null;
    }
    const job = this.due(sym, force);
    if (job) this.pending.set(sym, job);
    return job;
  }

  /** Grava o resultado do job; false = a config mudou no meio (resultado descartado). */
  commit(job: DigitJob, view: DigitLabView): boolean {
    if (this.pending.get(job.sym) !== job) return false; // LIMPAR no meio: o resultado é de dados apagados
    this.pending.delete(job.sym);
    if (job.version !== this.version) return false;
    this.store(job, view);
    return true;
  }

  abort(job: DigitJob): void {
    if (this.pending.get(job.sym) === job) this.pending.delete(job.sym);
  }

  /** true (uma vez) se houve um recálculo forçado enquanto o job do sym estava em andamento. */
  takeRerun(sym: string): boolean {
    return this.rerun.delete(sym);
  }

  private store(job: DigitJob, view: DigitLabView): void {
    this.cache.set(job.sym, { seq: job.seq, size: job.size, version: job.version, view });
  }

  private due(sym: string, force: boolean): DigitJob | null {
    const seq = this.deps.getTickSeq(sym);
    const size = this.deps.getHistorySize(sym);
    const c = this.cache.get(sym);
    // ticks ao vivo mudam o tamanho no máximo uma vez cada; mudança maior = carga do histórico ou LIMPAR
    const reloaded = c !== undefined && Math.abs(size - c.size) > seq - c.seq;
    // payout real que apareceu ou sumiu (conta conectada/desconectada) muda o ranking inteiro; a
    // oscilação normal da cotação espera o próximo recálculo
    const payoutMoved = c !== undefined && this.settings.payout === null && (this.deps.payoutsKnown?.(sym) ?? true)
      && this.settings.keys.some(k => (this.deps.getPayout(sym, k) === null) !== ((c.view.payouts[k] ?? null) === null));
    if (!force && c && !reloaded && !payoutMoved && c.version === this.version && seq - c.seq < this.settings.recalcEvery) return null;
    const s = this.settings;
    const payouts: Record<string, number | null> = {};
    for (const k of s.keys) payouts[k] = s.payout ?? this.deps.getPayout(sym, k);
    return {
      sym, seq, size, version: this.version,
      input: {
        sym, digits: this.deps.getDigits(sym), keys: s.keys.slice(), payouts, fixed: s.payout !== null,
        galeMult: s.galeMult, maxGales: s.maxGales, z: s.z, minCycles: s.minCycles,
      },
    };
  }
}

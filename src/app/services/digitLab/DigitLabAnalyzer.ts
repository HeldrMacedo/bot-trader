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
  /** Até 4 primeiros com Validação > 0 (DG7). */
  interesting: DigitRankRow[];
  /** Até 10 seguintes com Seleção > 0. */
  others: DigitRankRow[];
  periodTicks: [number, number, number];
  payouts: Record<string, number | null>;
  payoutSource: 'real' | 'fixo';
  galeMult: number;
  maxGales: number;
  /** Ticks de histórico para `minCycles` ciclos por sequência (aviso de histórico curto). */
  neededTicks: number;
  /** Ciclos esperados por sequência no histórico (cerca de ticks ÷ 1.000). */
  expectedCyclesPerSeq: number;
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

const INTERESTING = 4;
const OTHERS = 10;

/**
 * Ticks por ciclo de gale de uma sequência: uma formação a cada ~1.000 ticks e ~1,3 formação por ciclo.
 * shortcut: média fixa para o aviso; varia com o contrato e o maxGales — medir no histórico se o aviso enganar.
 */
export const TICKS_PER_CYCLE = 1300;

/** Análise por dígitos de uma volatilidade, com cache por número de ticks (plano 2026-12-10). */
export class DigitLabAnalyzer {
  private settings: DigitLabSettings;
  private version = 0;
  private cache = new Map<string, { seq: number; size: number; version: number; view: DigitLabView }>();

  constructor(private deps: DigitLabDeps, settings: DigitLabSettings) {
    this.settings = { ...settings };
  }

  /** Parâmetros novos; iguais aos atuais não descartam o cache (o hook chama a cada leitura). */
  configure(settings: DigitLabSettings): void {
    const p = this.settings;
    const same = p.keys.join(',') === settings.keys.join(',') && p.minCycles === settings.minCycles
      && p.recalcEvery === settings.recalcEvery && p.payout === settings.payout
      && p.galeMult === settings.galeMult && p.maxGales === settings.maxGales && p.z === settings.z;
    this.settings = { ...settings };
    if (!same) this.version++;
  }

  view(sym: string, force = false): DigitLabView {
    const seq = this.deps.getTickSeq(sym);
    const size = this.deps.getHistorySize(sym);
    const c = this.cache.get(sym);
    // ticks ao vivo mudam o tamanho no máximo uma vez cada; mudança maior = carga do histórico ou LIMPAR
    const reloaded = c !== undefined && Math.abs(size - c.size) > seq - c.seq;
    // payout real que apareceu ou sumiu (conta conectada/desconectada) muda o ranking inteiro; a
    // oscilação normal da cotação espera o próximo recálculo
    const payoutMoved = c !== undefined && this.settings.payout === null
      && this.settings.keys.some(k => (this.deps.getPayout(sym, k) === null) !== ((c.view.payouts[k] ?? null) === null));
    if (!force && c && !reloaded && !payoutMoved && c.version === this.version && seq - c.seq < this.settings.recalcEvery) return c.view;
    const view = this.compute(sym);
    this.cache.set(sym, { seq, size, version: this.version, view });
    return view;
  }

  private compute(sym: string): DigitLabView {
    const s = this.settings;
    const digits = this.deps.getDigits(sym);
    const payouts: Record<string, number | null> = {};
    for (const k of s.keys) payouts[k] = s.payout ?? this.deps.getPayout(sym, k);
    const a = analyzeDigitPeriods(digits, s.keys, { payoutFor: (k) => payouts[k] ?? null, galeMult: s.galeMult, maxGales: s.maxGales, z: s.z, minCycles: s.minCycles });
    const interesting = a.rows.filter(r => (r.validation?.profit ?? 0) > 0).slice(0, INTERESTING);
    const shown = new Set(interesting);
    const others = a.rows.filter(r => !shown.has(r) && (r.selection?.profit ?? 0) > 0).slice(0, OTHERS);
    const noPayout = s.keys.length > 0 && s.keys.every(k => payouts[k] === null);
    return {
      sym, ticks: digits.length, rows: a.rows, interesting, others, periodTicks: a.periodTicks, payouts,
      payoutSource: s.payout === null ? 'real' : 'fixo', galeMult: s.galeMult, maxGales: s.maxGales,
      neededTicks: Math.ceil(s.minCycles * TICKS_PER_CYCLE),
      expectedCyclesPerSeq: Math.round(digits.length / 1000),
      reason: noPayout ? 'Sem payout dos contratos: conecte a conta ou fixe um payout para calcular o lucro.'
        : s.keys.length === 0 ? 'Nenhum contrato ativo.' : null,
    };
  }
}

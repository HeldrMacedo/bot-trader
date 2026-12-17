/** Tipos do Laboratório de Padrões W/L. Módulo isolado: não toca PatternState/patReps/Combo. */

export type LabKind = 'over' | 'under' | 'differ';
export type PatternOrigin = 'janela' | 'gerado' | 'manual' | 'digitos';
export type LabStatus = 'candidato' | 'em_prova' | 'aprovado' | 'em_queda' | 'suspenso' | 'reprovado';

export interface ContractSpec { id: string; kind: LabKind; digit: number; enabled: boolean }

export interface PatternStats {
  occurrences: number; wins: number; losses: number; rawAccuracy: number;
  maxLossStreak: number; minLossStreak: number; avgLossStreak: number; galeBusts: number;
}

export interface ScoredStats extends PatternStats {
  wilson: number; naturalRate: number; advantagePts: number;
  breakEven: number | null; margin: number | null;
  expectationPer1: number | null; requiredEntries: number | null;
}

/** Tick cru com epoch (segundos). `digit` é sempre o dígito cru; W/L é derivado por contrato. */
export interface LabTick { sym: string; epoch: number; digit: number }

export interface ManualPattern { id: string; pattern: string; contractKey: string | 'all'; validate: boolean }

export interface LabConfig {
  labOn: boolean;
  contracts: ContractSpec[];
  differAll: boolean;
  minLen: 4 | 5;
  maxLen: number;
  windowSize: number;
  /** Ocorrências mínimas na janela para um padrão entrar no ranking exploratório. */
  rankMinOcc: number;
  z: number;
  maxGales: number;
  /** Stake base do papel operacional e multiplicador do gale. */
  stake: number;
  galeMult: number;
  /** Stop win/loss do papel, sobre o saldo de papel (D4). */
  stopWin: number;
  stopLoss: number;
  historyMax: number;
  discoveryOn: boolean;
  discoverEvery: number;
  bhQ: number;
  bhMinOcc: number;
  maxActivePatterns: number;
  sprtDelta: number;
  sprtAlpha: number;
  sprtBeta: number;
  sprtMinEntries: number;
  sprtMaxEntries: number;
  approveMaxBusts: number;
  rollingWindow: number;
  fallingToSuspend: number;
  /** Reavaliação da janela móvel a cada N entradas fora da amostra (D34). */
  reevalEvery: number;
  suspendMinEntries: number;
  suspendDropPts: number;
  paperBalanceStart: number;
  pauseOn: boolean;
  pauseTrigger: 'bust' | 'losses';
  pauseLosses: number;
  pauseMinutes: number;
  exec: 'auto' | 'manual';
  autoTop: 1 | 3;
  autoMinAdvantagePts: number;
  autoMaxBusts: number;
  autoMaxLossStreak: number;
  autoOnlyContract: string | null;
  preferLowestCost: boolean;
  onlyLowestCostN: number | null;
  manualPatterns: ManualPattern[];
  topN: 5 | 10;
  /** Loss virtual por padrão (plano 2026-12-10): mesmas regras do clássico, contador por volatilidade. */
  vlOn: boolean;
  vlMode: 'consec' | 'accum';
  vlQty: number;
  /** Janela do acumulado, em formações do padrão (LV2); nunca menor que `vlQty`. */
  vlWindow: number;
  vlAfter: 'analyze' | 'recover';
  /** Tela do laboratório: modo W/L ou modo por dígitos (plano 2026-12-10). A coleta segue nos dois. */
  analysisMode: 'wl' | 'digits';
  /** Ciclos mínimos no histórico para uma sequência de dígitos entrar no ranking. */
  digitMinCycles: number;
  /** Recalcular a análise por dígitos a cada N ticks ao vivo do sym. */
  digitRecalcEvery: number;
  /** Payout fixo da simulação por dígitos; null = payout real de cada contrato (DG5). */
  digitPayout: number | null;
  /** Máximo de padrões de dígito ativos no livro (CANDIDATO, EM PROVA, APROVADO, EM QUEDA). */
  digitMaxActive: number;
}

export const DEFAULT_LAB_CONFIG: LabConfig = {
  labOn: false,
  contracts: [
    { id: 'c1', kind: 'over', digit: 1, enabled: true },
    { id: 'c2', kind: 'under', digit: 7, enabled: true },
    { id: 'c3', kind: 'differ', digit: 5, enabled: false },
  ],
  differAll: false,
  minLen: 4,
  maxLen: 8,
  windowSize: 300,
  rankMinOcc: 5,
  z: 1.96,
  maxGales: 2,
  stake: 1,
  galeMult: 2.1,
  stopWin: 20,
  stopLoss: 20,
  historyMax: 5000,
  discoveryOn: false,
  discoverEvery: 50,
  bhQ: 0.05,
  bhMinOcc: 30,
  maxActivePatterns: 200,
  sprtDelta: 0.03,
  sprtAlpha: 0.05,
  sprtBeta: 0.2,
  sprtMinEntries: 100,
  sprtMaxEntries: 1000,
  approveMaxBusts: 2,
  rollingWindow: 300,
  fallingToSuspend: 3,
  reevalEvery: 30,
  suspendMinEntries: 30,
  suspendDropPts: 15,
  paperBalanceStart: 100,
  pauseOn: false,
  pauseTrigger: 'bust',
  pauseLosses: 3,
  pauseMinutes: 10,
  exec: 'manual',
  autoTop: 1,
  autoMinAdvantagePts: 0,
  autoMaxBusts: 0,
  autoMaxLossStreak: 8,
  autoOnlyContract: null,
  preferLowestCost: false,
  onlyLowestCostN: null,
  manualPatterns: [],
  topN: 5,
  vlOn: false,
  vlMode: 'consec',
  vlQty: 3,
  vlWindow: 10,
  vlAfter: 'analyze',
  analysisMode: 'wl',
  digitMinCycles: 10,
  digitRecalcEvery: 200,
  digitPayout: null,
  digitMaxActive: 40,
};

/** Buffer mínimo da janela por volatilidade: janela máxima (500) + padrão máximo (8). */
/** Segundos entre dois ticks acima dos quais faltou tick: os 7 mercados mandam um a cada 2 s exatos (medido em 2026-12-17). */
export const MAX_TICK_GAP_S = 3;

export const WINDOW_BUFFER = 508;

// ── Operações do laboratório (item 18 da spec) ──

export type LabMode = 'PAPEL' | 'REAL';

/** Metadados gravados em cada entrada (log local e CSV). */
export interface LabTradeMeta {
  /** Entrada de padrão ou do grupo de controle (sombra). */
  kind: 'padrao' | 'controle';
  origins: PatternOrigin[];
  status: LabStatus | null;
  /** Posição no ranking da volatilidade no momento da entrada. */
  rank: number | null;
  patternLen: number;
  wilson: number | null;
  margin: number | null;
  marginKind: 'estimada' | 'validada';
  expectationPer1: number | null;
  windowSize: number;
  validationEntries: number | null;
  llr: number | null;
  costPer1: number | null;
  /** Posição do contrato no ranking de menor custo. */
  costRank: number | null;
  /** Losses virtuais do padrão quando a entrada abriu; ausente/null = loss virtual desligado. */
  vlCount?: number | null;
}

export interface LabTradeRecord {
  id: number;
  /** ISO. */
  t: string;
  mode: LabMode;
  sym: string;
  key: string;
  pattern: string;
  galeLevel: number;
  /** Stake base do ciclo (sem gale) e stake desta entrada. */
  baseStake: number;
  stake: number;
  payout: number | null;
  entryDigit: number | null;
  /** null = a Deriv não informou o tick de saída (só no REAL). */
  exitDigit: number | null;
  result: 'WIN' | 'LOSS';
  profit: number;
  /** Saldo de papel depois da entrada; null no controle (sem saldo). */
  balance: number | null;
  meta: LabTradeMeta;
  /** REAL: contrato da Deriv. */
  contractId?: number;
}
